import { loadStars, saveStars } from "@/lib/stars";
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
  project,
  unproject,
  TILT_ZOOM,
  type Mode,
  type MowerSample,
  RING_RADII,
} from "@mowfield/sim";
import { Actors } from "./actors";
import { sound } from "./audio";
import { Input } from "./input";
import { Lawn } from "./lawn";
import { LAYERS, ReseedFx, layerOf } from "./reseed-fx";
import type { LocalTransport, Transport } from "./transport";

/** Lawn canvas pixel budget: 2 Mpx held 60 fps with headroom, 5.2 Mpx did not. */
const LAWN_PX_BUDGET = 2.6e6;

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
  board: { id: number; name: string; mass: number; tier: number; me: boolean; bot: boolean; stars: number }[];
  burstLocked: boolean;
  mowedBy: string | null;
  evolvedTo: number | null;
  stars: number;
  /** For a few seconds after a Re-Seed: the new layer's name and my star count. */
  reseeded: { stars: number; layer: string } | null;
  rtt: number;
  /** Seconds of simulation since this field started (the Stripes round clock). */
  simTime: number;
}

export interface GameHooks {
  hud: (h: Hud) => void;
  stick: (s: { bx: number; by: number; kx: number; ky: number } | null) => void;
  emoteMenu: (open: boolean, x?: number, y?: number) => void;
  lockedBurst: () => void;
  fatal: (why: string) => void;
  /** A server notice such as "full" (the field had no room when I joined). */
  notice?: (n: string) => void;
  /** I evolved to a new tier during play. */
  evolved?: (tier: number) => void;
  /** I reached Planet barber and re-seeded. */
  reseeded?: (stars: number) => void;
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
 * Zoom (world units per px) and camera y that fit a bounded lawn, seen
 * through the tilted camera, centred in the screen rect (l, t, r, btm).
 */
function fitBounded(b: { w: number; h: number }, W: number, H: number, l: number, t: number, r: number, btm: number): [number, number] {
  let wpp = Math.max(b.w / (r - l), b.h / (btm - t));
  let cy = 0;
  // Fur and the soft contact shadow reach a little past the bounds.
  const hw = b.w / 2 + 1.2;
  const hh = b.h / 2 + 1.2;
  for (let i = 0; i < 8; i++) {
    const cam = { cx: 0, cy, wpp, width: W, height: H };
    const [, y0] = project(cam, 0, -hh);
    const [x1, y1] = project(cam, hw, hh);
    const sw = (x1 - W / 2) * 2;
    const sh = y1 - y0;
    wpp *= Math.max(sw / (r - l), sh / (btm - t));
    // Centre it vertically in the rect.
    cy += ((y0 + y1) / 2 - (t + btm) / 2) * wpp;
  }
  return [wpp, cy];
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
  private lastCam = { cx: 0, cy: 0, wpp: 0.05, width: 1, height: 1 };
  private pred: { x: number; y: number; h: number; w: number; tier: number; init: boolean } = { x: 0, y: 0, h: 0, w: 0, tier: 1, init: false };
  private broken = new Map<number, number>();
  private hudAt = 0;
  /** Online keep-alive. A timer, not the frame loop, so a background tab (no frames) still pings. */
  private pinger: ReturnType<typeof setInterval> | null = null;
  private mowedBy: string | null = null;
  private mowedAt = -10;
  private evolvedTo: number | null = null;
  private evolvedAt = -10;
  private fx: ReseedFx;
  private reseededAt = -1e9;
  private reseedStars = 0;
  /** After a Re-Seed the camera holds far out until this time, then springs in. */
  private camHoldUntil = 0;
  private camJump = false;
  private lastMe: MowerSample | null = null;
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
    readonly hooks: GameHooks,
    public prefs: Prefs,
  ) {
    this.input = new Input(root, (b) => this.transport?.send(b), {
      burstUnlocked: () => this.myTier() >= 4,
      onLockedBurst: () => hooks.lockedBurst(),
      onEmoteMenu: (o, x, y) => hooks.emoteMenu(o, x, y),
      onStick: (s) => hooks.stick(s),
      ground: (sx, sy) => unproject(this.lastCam, sx, sy),
    });
    document.addEventListener("visibilitychange", this.onVis);
    this.fx = new ReseedFx(actorCanvas);
  }

  private onVis = () => {
    this.visible = document.visibilityState === "visible";
    if (this.visible) sound.resume();
    else sound.suspend();
  };

  /** Device pixel ratio for the sprite canvas, and the lawn's own cap (see lawnDpr). */
  private dpr = 1;
  /** Shrinks when frames stay slow; never grows again, so it can't oscillate. */
  private lawnScale = 1;
  private frameEma = 16.7;
  private slowSince = 0;

  /**
   * The lawn shader is fill-bound: at 1440x900 and DPR 2 (5.2 Mpx) it ran at
   * ~40 fps on an M-series GPU while 2 Mpx held 60. So the lawn canvas gets a
   * pixel budget (blades keep their CSS size; the browser upscales the soft
   * grass, which hides it) and the sprites keep full DPR.
   */
  private lawnDpr() {
    const fit = Math.sqrt(LAWN_PX_BUDGET / (this.width * this.height));
    return Math.max(0.6, Math.min(this.dpr, fit) * this.lawnScale);
  }

  async start(gl: boolean) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.dpr = dpr;
    if (gl) {
      try {
        this.lawn = new Lawn(this.lawnCanvas, 0, this.mirror.tiles);
        this.lawn.lines = this.mirror.lines;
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
    if (this.lawn) this.lawn.dpr = this.lawnDpr();
  }

  get aspect() {
    return this.width / this.height;
  }

  myTier() {
    const me = this.mirror.me();
    return me?.samples[me.samples.length - 1]?.tier ?? 1;
  }

  /** Point the game at a transport and join with the given name and mode. */
  connect(t: Transport, phase: "start" | "play", name: string, mode: Mode, token = "", near = 0, resume: Uint8Array | null = null) {
    this.transport?.close();
    this.resumeKey = null;
    this.transport = t;
    this.phase = phase;
    this.mirror = new ClientMirror();
    this.mirror.onTile = (k, tx, ty) => this.lawn?.onTile(k, tx, ty);
    this.mirror.onChunk = (k, cx, cy) => this.lawn?.onChunk(k, cx, cy);
    this.pred.init = false;
    this.broken.clear();
    let welcomed = false;
    if (!token && phase === "play") token = loadStars(t.kind);
    t.onmessage = (b) => {
      this.mirror.onMessage(b);
      if (this.mirror.resume) {
        this.resumeKey = this.mirror.resume;
        this.mirror.resume = null;
      }
      if (this.mirror.token) {
        saveStars(t.kind, this.mirror.token);
        this.mirror.token = null;
      }
      if (this.mirror.notice) {
        const n = this.mirror.notice;
        this.mirror.notice = null;
        this.hooks.notice?.(n);
      }
      if (!welcomed && this.mirror.welcomed) {
        welcomed = true;
        this.lawn?.reset(this.mirror.seed, this.mirror.tiles);
        if (this.lawn) this.lawn.lines = this.mirror.lines;
        this.cam.v = 0;
      }
    };
    t.onclose = (why) => {
      this.stopPing();
      this.hooks.fatal(why);
    };
    this.stopPing();
    if (t.kind === "online") this.pinger = setInterval(() => t.send(encodePing(performance.now())), 2000);
    t.send(encodeJoin(name, MODE_IDS.indexOf(mode), this.aspect, token, near, t.kind === "online" ? resume : null));
    this.input.enabled = phase === "play";
  }

  /** The server's key for taking this mower back after a dropped socket. */
  resumeKey: Uint8Array | null = null;

  private stopPing() {
    if (this.pinger) clearInterval(this.pinger);
    this.pinger = null;
  }

  leave() {
    this.stopPing();
    this.resumeKey = null;
    this.transport?.send(encodeLeave());
    this.transport?.close();
    this.transport = null;
  }

  get online() {
    return this.transport?.kind === "online";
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
    if (b) {
      // A bounded lawn floats whole on the page: on the start screen in the
      // space between the top bar and the start card, in Stripes mode between
      // the top bar and the mower card.
      const W = this.width;
      const H = this.height;
      const top = W < 640 ? 68 : 84;
      // Phones keep the lawn whole above the start card; wider screens let the
      // card overlap the lawn's near edge, as the lawn is the page.
      const bottom = this.phase !== "start" ? H - (W < 640 ? 150 : 130) : W < 640 ? this.panelTop() - 14 : H * 0.8 - 24;
      const side = W < 640 ? 14 : W * 0.08;
      [wpp, ty] = fitBounded(b, W, H, side, top, W - side, Math.max(top + 80, bottom));
      tx = 0;
    } else if (me) {
      // Zoomed in a touch so the tilted view sees the same ground area as a flat one.
      wpp = (viewWidth(me.mass, me.tier) / long) * TILT_ZOOM;
      tx = me.x;
      ty = me.y;
    } else wpp = 30 / long;
    const target = Math.log(wpp);
    if (this.camJump) {
      this.camJump = false;
      C.lw = target;
      C.v = 0;
    }
    if (performance.now() < this.camHoldUntil) {
      // Re-Seed: held far out over the new lawn while the old world shrinks away.
      C.lw = target + Math.log(14);
      C.v = 0;
    } else if (this.prefs.reduced) {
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

  private panelAt = -1e9;
  private panelY = 0;
  /** Top of the start card in px from the top of the game, measured at most twice a second. */
  private panelTop() {
    const now = performance.now();
    if (now - this.panelAt > 500) {
      this.panelAt = now;
      const el = document.querySelector("[data-start-panel]");
      const r0 = this.root.getBoundingClientRect();
      this.panelY = el ? el.getBoundingClientRect().top - r0.top : this.height * 0.8;
    }
    return this.panelY;
  }

  /** Step the lawn's resolution down by 15% after 1.5 s of frames slower than ~54 fps. */
  private adaptResolution(now: number, gap: number) {
    if (!this.lawn || gap > 100) return;
    this.frameEma += (gap - this.frameEma) * 0.05;
    if (this.frameEma < 18.5) {
      this.slowSince = 0;
      return;
    }
    if (!this.slowSince) this.slowSince = now;
    if (now - this.slowSince > 1500 && this.lawnDpr() > 0.6) {
      this.lawnScale *= 0.85;
      this.lawn.dpr = this.lawnDpr();
      this.slowSince = 0;
      this.frameEma = 16.7;
    }
  }

  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop);
    if (!this.visible) return;
    const gap = now - this.last;
    const dt = Math.min(0.1, gap / 1000);
    this.last = now;
    this.adaptResolution(now, gap);
    const t0 = performance.now();
    const prevAngle = this.input.intent.angle;
    this.input.update(now);
    if (this.phase === "play" && Math.abs(wrapAngle(this.input.intent.angle - prevAngle)) > 0.05 && !this.pendingTurn) this.pendingTurn = { at: Math.min(now, this.input.lastSteerAt || now), angle: this.input.intent.angle };

    // Events first: a Re-Seed needs the old world's last frame before the
    // teleport lands in this frame's drawing.
    const evs = this.mirror.drainEvents();
    if (this.phase === "play" && this.lastMe && evs.some((e) => e.t === "reseed" && e.id === this.mirror.myId)) {
      // The mirror already holds the new star count; the old world wears the old layer.
      this.draw(this.lastCam, this.lastMe, now / 1000, 0, layerOf(Math.max(0, (this.mirror.me()?.stars ?? 1) - 1)));
      this.fx.start([this.lawnCanvas, this.actorCanvas], this.width, this.height, this.dpr, this.prefs.reduced, now);
      if (this.prefs.reduced) this.camJump = true;
      else this.camHoldUntil = now + ReseedFx.HOLD * 1000;
      this.pred.init = false;
    }

    const prevH = this.pred.h;
    const me = this.predict(dt);
    if (this.pendingTurn && me && Math.abs(wrapAngle(me.h - prevH)) > 1e-4) {
      this.turnLatency.push(now - this.pendingTurn.at);
      if (this.turnLatency.length > 200) this.turnLatency.shift();
      this.pendingTurn = null;
    }
    const cam = this.camera(me, dt);
    this.lastCam = cam;
    if (me) {
      const [ax, ay] = project(cam, me.x, me.y);
      this.input.anchor.x = ax;
      this.input.anchor.y = ay;
    }
    this.events(me, evs);
    this.lastMe = me;

    const time = now / 1000;
    this.draw(cam, me, time, dt);
    this.fx.draw(now, cam, this.dpr);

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

    if (now - this.hudAt > 100) {
      this.hudAt = now;
      this.pushHud(me);
    }
    this.lastFrameMs = performance.now() - t0;
    this.frames.push(dt * 1000);
    if (this.frames.length > 600) this.frames.shift();
  };

  private draw(cam: { cx: number; cy: number; wpp: number; width: number; height: number }, me: MowerSample | null, time: number, dt: number, layer = layerOf(this.mirror.me()?.stars ?? 0)) {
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
      // The start-screen demo keeps its stripes longer; a Stripes round never regrows (8 x clover's 30 s > its 180 s).
      regrow: this.phase === "start" ? 6 : this.mirror.mode === "stripes" ? 8 : 1,
      layer,
      orbit: this.mirror.bounds ? 0 : Math.min(1, Math.max(0, (Math.hypot(cam.cx, cam.cy) - RING_RADII[5]) / 2500)),
    });
    this.actors.frame({ mirror: this.mirror, t: this.mirror.renderTime(0.1), me, cam, time, dt, reduced: this.prefs.reduced, dark: this.prefs.dark, showNames: this.phase === "play", broken: this.broken });
  }

  private events(me: MowerSample | null, evs: ReturnType<ClientMirror["drainEvents"]>) {
    const M = this.mirror;
    const reseeding = evs.some((e) => e.t === "reseed" && e.id === M.myId);
    for (const e of evs) {
      const mine = e.id === M.myId;
      const m = M.mowers.get(e.id);
      const s = m ? (mine && me ? me : M.sample(m, M.renderTime(0.1))) : null;
      switch (e.t) {
        case "evolve":
          if (s) this.actors.puff(s.x, s.y, Math.max(bodyWidth(s.mass), deckWidth(e.tier)) * 1.2, 16, 0xf3efe0, this.prefs.reduced);
          if (mine && this.phase === "play" && !reseeding) {
            sound.chime();
            this.hooks.evolved?.(e.tier);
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
        case "reseed":
          if (mine && this.phase === "play") {
            sound.reseed();
            this.reseededAt = performance.now();
            this.reseedStars = e.stars;
            this.hooks.reseeded?.(e.stars);
          }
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
      return { id: r.id, name: m?.name || "Mower", mass: r.mass, tier: r.tier, me: r.id === M.myId, bot: !!m?.bot, stars: m?.stars ?? 0 };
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
      // The banner and the mower card read the same tier: a banner for a tier you no longer hold goes away.
      evolvedTo: nowMs - this.evolvedAt < 2600 && this.evolvedTo === tier ? this.evolvedTo : null,
      stars: mine?.stars ?? 0,
      reseeded: nowMs - this.reseededAt < 5500 ? { stars: this.reseedStars, layer: LAYERS[layerOf(this.reseedStars)] } : null,
      rtt: M.rtt,
      simTime: M.serverNow,
    });
  }

  dispose() {
    this.stopPing();
    cancelAnimationFrame(this.raf);
    this.fx.dispose();
    document.removeEventListener("visibilitychange", this.onVis);
    this.input.dispose();
    this.transport?.close();
    this.actors.dispose();
    this.lawn?.dispose();
  }
}
