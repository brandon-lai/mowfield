import {
  ClientMirror,
  MODE_IDS,
  bodyWidth,
  deckWidth,
  encodeJoin,
  encodeLeave,
  encodePing,
  maxSpeed,
  ringAt,
  tierProgress,
  turnRate,
  turnTau,
  viewWidth,
  wrapAngle,
  type Mode,
  type MowerSample,
} from "@mowfield/sim";
import { Actors } from "./actors";
import { sound } from "./audio";
import { Input } from "./input";
import { Lawn } from "./lawn";
import type { LocalTransport, Transport } from "./transport";

export interface Hud {
  phase: "start" | "play";
  mode: Mode;
  online: boolean;
  name: string;
  mass: number;
  tier: number;
  bestTier: number;
  progress: number;
  stripe: number;
  rank: number;
  total: number;
  ring: number;
  x: number;
  y: number;
  board: { id: number; name: string; mass: number; tier: number; me: boolean; bot: boolean }[];
  burstLocked: boolean;
  mowedBy: string | null;
  evolvedTo: number | null;
  stars: number;
  rtt: number;
}

export interface GameHooks {
  hud: (h: Hud) => void;
  stick: (s: { bx: number; by: number; kx: number; ky: number } | null) => void;
  emoteMenu: (open: boolean, x?: number, y?: number) => void;
  lockedBurst: () => void;
  fatal: (why: string) => void;
}

export interface Prefs {
  reduced: boolean;
  dark: boolean;
  page: [number, number, number];
}

/** Critically damped spring on a scalar. */
function spring(x: number, v: number, target: number, omega: number, dt: number) {
  const f = 1 + 2 * dt * omega;
  const oo = omega * omega;
  const hoo = dt * oo;
  const hhoo = dt * hoo;
  const det = 1 / (f + hhoo);
  const nx = (f * x + dt * v + hhoo * target) * det;
  const nv = (v + hoo * (target - x)) * det;
  return [nx, nv];
}

/**
 * One game: a transport (Web Worker or WebSocket), the client mirror, the lawn
 * and actor renderers, input, audio and the camera. The start screen is the
 * same thing pointed at a small self-mowing demo lawn.
 */
export class Game {
  mirror = new ClientMirror();
  lawn: Lawn | null = null;
  actors = new Actors();
  input: Input;
  phase: "start" | "play" = "start";
  private transport: Transport | null = null;
  private raf = 0;
  private last = 0;
  private cam = { cx: 0, cy: 0, lw: Math.log(0.05), v: 0, vx: 0, vy: 0 };
  private pred: { x: number; y: number; h: number; w: number; tier: number; init: boolean } = { x: 0, y: 0, h: 0, w: 0, tier: 1, init: false };
  private broken = new Map<number, number>();
  private hudAt = 0;
  private pingAt = 0;
  private mowedBy: string | null = null;
  private mowedAt = -10;
  private evolvedTo: number | null = null;
  private evolvedAt = -10;
  private width = 1;
  private height = 1;
  private visible = true;
  frames: number[] = [];
  lastFrameMs = 0;
  /** Time from a steering change to the first frame that draws it, ms. */
  turnLatency: number[] = [];
  private pendingTurn: { at: number; angle: number } | null = null;

  constructor(
    private lawnCanvas: HTMLCanvasElement,
    private actorCanvas: HTMLCanvasElement,
    private root: HTMLElement,
    private hooks: GameHooks,
    public prefs: Prefs,
  ) {
    this.input = new Input(root, (b) => this.transport?.send(b), {
      burstUnlocked: () => this.myTier() >= 4,
      onLockedBurst: () => hooks.lockedBurst(),
      onEmoteMenu: (o, x, y) => hooks.emoteMenu(o, x, y),
      onStick: (s) => hooks.stick(s),
    });
    document.addEventListener("visibilitychange", this.onVis);
  }

  private onVis = () => {
    this.visible = document.visibilityState === "visible";
    if (this.visible) sound.resume();
    else sound.suspend();
  };

  async start(gl: boolean) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (gl) {
      try {
        this.lawn = new Lawn(this.lawnCanvas, 0, this.mirror.tiles);
        this.lawn.dpr = dpr;
      } catch (e) {
        this.hooks.fatal(String(e));
        return;
      }
      await this.actors.init(this.actorCanvas, dpr);
    }
    this.mirror.onTile = (k, tx, ty) => this.lawn?.onTile(k, tx, ty);
    this.mirror.onChunk = (k, cx, cy) => this.lawn?.onChunk(k, cx, cy);
    this.resize();
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.loop);
  }

  resize() {
    const r = this.root.getBoundingClientRect();
    this.width = Math.max(1, r.width);
    this.height = Math.max(1, r.height);
    this.actors.resize(this.width, this.height);
  }

  get aspect() {
    return this.width / this.height;
  }

  myTier() {
    const me = this.mirror.me();
    return me?.samples[me.samples.length - 1]?.tier ?? 1;
  }

  /** Point the game at a transport and join with the given name and mode. */
  connect(t: Transport, phase: "start" | "play", name: string, mode: Mode, token = "") {
    this.transport?.close();
    this.transport = t;
    this.phase = phase;
    this.mirror = new ClientMirror();
    this.mirror.onTile = (k, tx, ty) => this.lawn?.onTile(k, tx, ty);
    this.mirror.onChunk = (k, cx, cy) => this.lawn?.onChunk(k, cx, cy);
    this.pred.init = false;
    this.broken.clear();
    let welcomed = false;
    t.onmessage = (b) => {
      this.mirror.onMessage(b);
      if (!welcomed && this.mirror.welcomed) {
        welcomed = true;
        this.lawn?.reset(this.mirror.seed, this.mirror.tiles);
        this.cam.v = 0;
      }
    };
    t.onclose = (why) => this.hooks.fatal(why);
    t.send(encodeJoin(name, MODE_IDS.indexOf(mode), this.aspect, token));
    this.input.enabled = phase === "play";
  }

  leave() {
    this.transport?.send(encodeLeave());
    this.transport?.close();
    this.transport = null;
  }

  get local() {
    return this.transport?.kind === "local" ? (this.transport as LocalTransport) : null;
  }

  /** My mower as drawn this frame: heading predicted from my own input, position blended to the server. */
  private predict(dt: number): MowerSample | null {
    const me = this.mirror.me();
    if (!me || !me.samples.length) return null;
    const srv = this.mirror.sample(me, this.mirror.renderTime(0));
    if (!srv) return null;
    const P = this.pred;
    if (!P.init || Math.hypot(srv.x - P.x, srv.y - P.y) > bodyWidth(srv.mass) * 6) {
      P.x = srv.x;
      P.y = srv.y;
      P.h = srv.h;
      P.w = 0;
      P.init = true;
    }
    if (this.phase === "play" && this.input.enabled) {
      let target = this.input.intent.angle;
      if (srv.tier === 8 && this.input.intent.throttle < 0.05) target = P.h;
      const diff = wrapAngle(target - P.h);
      const wmax = turnRate(srv.tier);
      const want = Math.max(-wmax, Math.min(wmax, diff / 0.12));
      P.w += (want - P.w) * Math.min(1, dt / turnTau(srv.tier));
      P.h = wrapAngle(P.h + P.w * dt);
      // Reconcile slowly so the server stays the authority without visible snaps.
      P.h = wrapAngle(P.h + wrapAngle(srv.h - P.h) * Math.min(1, dt / 0.35));
    } else {
      P.h = srv.h;
    }
    const s = me.samples;
    const a = s[s.length - 2];
    const b = s[s.length - 1];
    let speed = a ? Math.hypot(b.x - a.x, b.y - a.y) / Math.max(1e-3, b.t - a.t) : 0;
    speed = Math.min(speed, maxSpeed(srv.mass, srv.tier) * 2);
    P.x += Math.cos(P.h) * speed * dt;
    P.y += Math.sin(P.h) * speed * dt;
    const k = Math.min(1, dt / 0.12);
    P.x += (srv.x - P.x) * k;
    P.y += (srv.y - P.y) * k;
    P.tier = srv.tier;
    return { ...srv, x: P.x, y: P.y, h: P.h };
  }

  private camera(me: MowerSample | null, dt: number) {
    const C = this.cam;
    const b = this.mirror.bounds;
    let tx = C.cx;
    let ty = C.cy;
    let wpp: number;
    const long = Math.max(this.width, this.height);
    if (b && this.phase === "start") {
      // The demo lawn floats whole on the page, with room around it.
      const fit = Math.max(b.w / (this.width * 0.8), b.h / (this.height * 0.72));
      wpp = fit;
      tx = 0;
      ty = b.h * 0.05;
    } else if (b) {
      wpp = Math.max(b.w / (this.width * 0.9), b.h / (this.height * 0.82));
      tx = 0;
      ty = 0;
    } else if (me) {
      wpp = viewWidth(me.mass, me.tier) / long;
      tx = me.x;
      ty = me.y;
    } else wpp = 30 / long;
    const target = Math.log(wpp);
    if (this.prefs.reduced) {
      C.lw += (target - C.lw) * Math.min(1, dt / 1.2);
    } else {
      [C.lw, C.v] = spring(C.lw, C.v, target, 2.2, dt);
    }
    if (Math.abs(target - C.lw) > 3) C.lw = target;
    // Follow tightly so the mower stays put on screen; the zoom is what eases.
    const follow = b ? 0.25 : 0.06;
    const k = Math.min(1, dt / follow);
    if (Math.hypot(tx - C.cx, ty - C.cy) > Math.exp(C.lw) * long * 2) {
      C.cx = tx;
      C.cy = ty;
    }
    C.cx += (tx - C.cx) * k;
    C.cy += (ty - C.cy) * k;
    return { cx: C.cx, cy: C.cy, wpp: Math.exp(C.lw), width: this.width, height: this.height };
  }

  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop);
    if (!this.visible) return;
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const t0 = performance.now();
    const prevAngle = this.input.intent.angle;
    this.input.update(now);
    if (this.phase === "play" && Math.abs(wrapAngle(this.input.intent.angle - prevAngle)) > 0.05 && !this.pendingTurn) this.pendingTurn = { at: Math.min(now, this.input.lastSteerAt || now), angle: this.input.intent.angle };

    const prevH = this.pred.h;
    const me = this.predict(dt);
    if (this.pendingTurn && me && Math.abs(wrapAngle(me.h - prevH)) > 1e-4) {
      this.turnLatency.push(now - this.pendingTurn.at);
      if (this.turnLatency.length > 200) this.turnLatency.shift();
      this.pendingTurn = null;
    }
    const cam = this.camera(me, dt);
    if (me) {
      this.input.anchor.x = (me.x - cam.cx) / cam.wpp + this.width / 2;
      this.input.anchor.y = (me.y - cam.cy) / cam.wpp + this.height / 2;
    }
    this.events(me);

    const time = now / 1000;
    this.lawn?.render({
      cx: cam.cx,
      cy: cam.cy,
      wpp: cam.wpp,
      width: this.width,
      height: this.height,
      now: this.mirror.renderTime(0),
      time,
      dark: this.prefs.dark ? 1 : 0,
      reduced: this.prefs.reduced,
      bounds: this.mirror.bounds,
      page: this.prefs.page,
      regrow: this.phase === "start" ? 6 : 1,
    });
    this.actors.frame({ mirror: this.mirror, t: this.mirror.renderTime(0.1), me, cam, time, dt, reduced: this.prefs.reduced, dark: this.prefs.dark, showNames: this.phase === "play", broken: this.broken });

    // Sound: the crunch for every tile I cut this snapshot, and the engine.
    if (this.phase === "play" && me) {
      let n = 0;
      for (const c of this.mirror.cuts.byGrass) n += c;
      if (n) {
        sound.cut(this.mirror.cuts.byGrass);
        if (!this.prefs.reduced) this.actors.clippings(me.x, me.y, me.h, Math.max(bodyWidth(me.mass), deckWidth(me.tier)), Math.min(3, n));
        this.mirror.cuts.byGrass.fill(0);
      }
      sound.engine(me.tier, Math.min(1, this.input.intent.throttle), true);
    } else sound.engine(1, 0, false);
    sound.pump();

    if (this.transport?.kind === "online" && now - this.pingAt > 2000) {
      this.pingAt = now;
      this.transport.send(encodePing(performance.now()));
    }
    if (now - this.hudAt > 100) {
      this.hudAt = now;
      this.pushHud(me);
    }
    this.lastFrameMs = performance.now() - t0;
    this.frames.push(dt * 1000);
    if (this.frames.length > 600) this.frames.shift();
  };

  private events(me: MowerSample | null) {
    const M = this.mirror;
    for (const e of M.drainEvents()) {
      const mine = e.id === M.myId;
      const m = M.mowers.get(e.id);
      const s = m ? (mine && me ? me : M.sample(m, M.renderTime(0.1))) : null;
      switch (e.t) {
        case "evolve":
          if (s) this.actors.puff(s.x, s.y, Math.max(bodyWidth(s.mass), deckWidth(e.tier)) * 1.2, 16, 0xf3efe0, this.prefs.reduced);
          if (mine && this.phase === "play") {
            sound.chime();
            this.evolvedTo = e.tier;
            this.evolvedAt = performance.now();
          }
          break;
        case "mowed":
          this.actors.puff(e.x, e.y, bodyWidth(e.mass) * 1.4, 12, 0xbcd58a, this.prefs.reduced);
          if (mine && this.phase === "play") {
            sound.fwump();
            this.mowedBy = M.infos.get(e.by)?.name || "a bigger mower";
            this.mowedAt = performance.now();
          } else if (e.by === M.myId) sound.tick(900, 0.05);
          break;
        case "rockBreak":
          this.broken.set(e.obstacle, M.serverNow + 30);
          if (s) this.actors.puff(s.x, s.y, bodyWidth(s.mass), 8, 0xc9c2b2, this.prefs.reduced);
          break;
        case "slam":
          if (s) this.actors.puff(s.x, s.y, bodyWidth(s.mass) * 4, 24, 0xe8dfc4, this.prefs.reduced);
          break;
        case "obstacle":
        case "bed":
          if (mine && this.phase === "play") sound.tick(320, 0.08);
          break;
        case "burst":
          if (mine && this.phase === "play") sound.whoosh();
          break;
        case "eject":
          if (mine && this.phase === "play") sound.tick(700, 0.05);
          break;
      }
    }
  }

  private pushHud(me: MowerSample | null) {
    const M = this.mirror;
    const mine = M.me();
    const nowMs = performance.now();
    const board = M.board.map((r) => {
      const m = M.infos.get(r.id);
      return { id: r.id, name: m?.name || "Mower", mass: r.mass, tier: r.tier, me: r.id === M.myId, bot: !!m?.bot };
    });
    const mass = me?.mass ?? 0;
    const tier = me?.tier ?? 1;
    this.hooks.hud({
      phase: this.phase,
      mode: M.mode,
      online: this.transport?.kind === "online",
      name: mine?.name ?? "",
      mass,
      tier,
      bestTier: Math.max(M.bestTier, tier),
      progress: tierProgress(mass, tier),
      stripe: M.stripeMult,
      rank: M.rank,
      total: M.total,
      ring: me ? ringAt(me.x, me.y) : 0,
      x: me?.x ?? 0,
      y: me?.y ?? 0,
      board,
      burstLocked: tier < 4,
      mowedBy: nowMs - this.mowedAt < 3500 ? this.mowedBy : null,
      evolvedTo: nowMs - this.evolvedAt < 2600 ? this.evolvedTo : null,
      stars: mine?.stars ?? 0,
      rtt: M.rtt,
    });
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    document.removeEventListener("visibilitychange", this.onVis);
    this.input.dispose();
    this.transport?.close();
    this.actors.dispose();
    this.lawn?.dispose();
  }
}
