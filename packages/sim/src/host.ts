import { footprint, TILT_ZOOM } from "./view";
import { Field, type Mower, type Stroke, type FieldEvent, viewWidth, eraOf, reachRadius } from "./field";
import { Bots } from "./bots";
import { C2S, S2C, W, R, MF, BTN_BURST, BTN_EJECT, ANGLE_Q, rle } from "./protocol";
import { CHUNK, ringAt, RING_COUNT } from "./world";
import { T } from "./tuning";
import { type Mode } from "./tables";
import { cleanName } from "./names";
import { chunkKey } from "./tiles";

export const MODE_IDS: Mode[] = ["classic", "zen", "stripes"];

export interface Session {
  cid: number;
  mowerId: number;
  aspect: number;
  known: Set<number>;
  chunks: Set<number>;
  lastInputAt: number;
  inputWindowStart: number;
  inputCount: number;
  joinedAt: number;
  /** Secret 8-byte key, sent only to this client, that lets it take this mower back after a drop. */
  key: string;
}

export interface HostCounters {
  packetsReceived: number;
  rejected: number;
  applied: number;
  bytesOut: number;
  snapshots: number;
  tickMs: number[];
}

export interface HostOptions {
  seed: number;
  mode: Mode;
  bounds?: { w: number; h: number } | null;
  botMin?: number;
  maxBotTier?: number;
  startMass?: number;
  send: (cid: number, data: Uint8Array) => void;
  /** Verify a Re-Seed star token; returns the star count or 0. */
  verifyToken?: (token: string) => number;
  /** Sign a Re-Seed star token for a client. */
  signToken?: (stars: number) => string | null;
  onEvent?: (e: FieldEvent, f: Field) => void;
  /** A rejoining client took its mower back from `oldCid`; the transport should close that one. */
  onTakeover?: (oldCid: number, cid: number) => void;
}

const MARGIN = 1.2;
const KEEP = 1.6;
const MAX_CHUNKS_PER_SNAPSHOT = 8;
/** Blank (all tall) chunks cost a 14-byte header, so more of them go per snapshot. */
const MAX_BLANK_CHUNKS_PER_SNAPSHOT = 160;
/**
 * Chunks per ring a view may span. The mower's own ring (and coarser) must be
 * mirrored however wide the view (Orbit spans ~2,300 ring-5 chunks), or its
 * own stripes would not show; finer rings past 400 are below a pixel a tile
 * and are skipped.
 */
const MAX_VIEW_CHUNKS_FINE = 400;
const MAX_VIEW_CHUNKS_HOME = 4000;
const INPUT_RATE_MAX = 40;

export class Host {
  field: Field;
  bots: Bots;
  sessions = new Map<number, Session>();
  counters: HostCounters = { packetsReceived: 0, rejected: 0, applied: 0, bytesOut: 0, snapshots: 0, tickMs: [] };
  private pendingStrokes: Stroke[] = [];
  private pendingEvents: FieldEvent[] = [];
  private snapAcc = 0;
  private lastBoard = -10;
  botMin: number;
  maxBotTier: number;

  constructor(public o: HostOptions) {
    this.field = new Field({ seed: o.seed, mode: o.mode, bounds: o.bounds ?? null, startMass: o.startMass });
    this.bots = new Bots(this.field, o.seed ^ 0xb0b);
    this.botMin = o.botMin ?? (o.mode === "stripes" ? 0 : (T.BOT_MIN_FIELD as number));
    this.maxBotTier = o.maxBotTier ?? 8;
    this.bots.balance(0, this.botMin, this.maxBotTier);
  }

  get players() {
    return this.sessions.size;
  }

  private sendTo(cid: number, b: Uint8Array) {
    this.counters.bytesOut += b.length;
    this.o.send(cid, b);
  }

  /** Every message from a client goes through here. Anything malformed is rejected and counted. */
  onMessage(cid: number, data: ArrayBuffer | Uint8Array) {
    this.counters.packetsReceived++;
    const b = data instanceof Uint8Array ? data : new Uint8Array(data);
    if (b.length < 1) return this.reject();
    const type = b[0];
    const s = this.sessions.get(cid);
    try {
      if (type === C2S.Join) return this.join(cid, b);
      if (!s) return this.reject();
      if (type === C2S.Input) {
        if (b.length !== 6) return this.reject();
        const now = this.field.now;
        if (now - s.inputWindowStart >= 1) {
          s.inputWindowStart = now;
          s.inputCount = 0;
        }
        if (++s.inputCount > INPUT_RATE_MAX) return this.reject();
        const r = new R(b);
        r.u8r();
        const angle = r.u16() / ANGLE_Q;
        const throttle = r.u8r() / 255;
        const btn = r.u8r();
        const emote = r.u8r();
        if (btn & ~3 || emote > 3) return this.reject();
        const m = this.field.mowers.get(s.mowerId);
        if (!m) return this.reject();
        m.input.angle = angle > Math.PI ? angle - Math.PI * 2 : angle;
        m.input.throttle = throttle;
        if (btn & BTN_BURST) m.input.burst = true;
        if (btn & BTN_EJECT) m.input.eject = true;
        if (emote) m.input.emote = emote;
        s.lastInputAt = now;
        this.counters.applied++;
        return;
      }
      if (type === C2S.Ping) {
        if (b.length !== 9) return this.reject();
        const r = new R(b);
        r.u8r();
        const t = r.f64();
        this.counters.applied++;
        return this.sendTo(cid, new W(16).u8w(S2C.Pong).f64(t).u32(this.field.tick).done());
      }
      if (type === C2S.Leave) {
        this.counters.applied++;
        return this.leave(cid);
      }
    } catch {
      return this.reject();
    }
    return this.reject();
  }

  private reject() {
    this.counters.rejected++;
  }

  private join(cid: number, b: Uint8Array) {
    if (this.sessions.has(cid)) return this.reject();
    const r = new R(b);
    r.u8r();
    const mode = r.u8r();
    const aspect = Math.max(0.4, Math.min(2.6, r.u16() / 1000 || 1.6));
    const rawName = r.str();
    const token = r.left > 0 ? r.str() : "";
    const nearId = r.left >= 2 ? r.u16() : 0;
    const resume = r.left >= 8 ? hex(r.bytes(8)) : "";
    if (MODE_IDS[mode] !== this.field.mode) return this.reject();
    const old = resume ? [...this.sessions.values()].find((x) => x.key === resume) : undefined;
    if (old && old.cid !== cid && this.field.mowers.has(old.mowerId)) {
      // Take the mower back: the old socket died without a close, so its session is still here.
      this.sessions.delete(old.cid);
      const s: Session = { ...old, cid, aspect, known: new Set(), chunks: new Set(), lastInputAt: this.field.now };
      this.sessions.set(cid, s);
      this.counters.applied++;
      this.o.onTakeover?.(old.cid, cid);
      this.welcome(s, mode);
      return;
    }
    if (this.sessions.size >= T.MAX_PLAYERS) {
      this.sendTo(cid, new W(32).u8w(S2C.Notice).str("full").done());
      return this.reject();
    }
    const stars = token && this.o.verifyToken ? this.o.verifyToken(token) : 0;
    const m = this.field.spawn(cleanName(rawName, cid + this.field.tick), { stars }, nearId);
    const key = new Uint8Array(8);
    crypto.getRandomValues(key);
    const s: Session = { cid, mowerId: m.id, aspect, known: new Set(), chunks: new Set(), lastInputAt: this.field.now, inputWindowStart: 0, inputCount: 0, joinedAt: this.field.now, key: hex(key) };
    this.sessions.set(cid, s);
    this.counters.applied++;
    this.bots.balance(this.sessions.size, this.botMin, this.maxBotTier);
    this.welcome(s, mode);
  }

  private welcome(s: Session, mode: number) {
    const w = new W(32).u8w(S2C.Welcome).u16(s.mowerId).u32(this.field.seed).u8w(mode).u32(this.field.tick).f32(T.TICK_HZ);
    const bd = this.field.bounds;
    w.u16(bd ? bd.w : 0).u16(bd ? bd.h : 0);
    this.sendTo(s.cid, w.done());
    this.sendTo(s.cid, new W(16).u8w(S2C.Resume).bytes(unhex(s.key)).done());
    this.snapshotFor(s, true);
  }

  leave(cid: number) {
    const s = this.sessions.get(cid);
    if (!s) return;
    this.sessions.delete(cid);
    this.field.remove(s.mowerId);
    this.bots.balance(this.sessions.size, this.botMin, this.maxBotTier);
  }

  /** Advance one sim tick; send snapshots at SNAPSHOT_HZ. */
  tick() {
    const t0 = performance.now();
    this.bots.step();
    this.field.step();
    for (const st of this.field.strokes) this.pendingStrokes.push(st);
    for (const e of this.field.events) {
      this.pendingEvents.push(e);
      this.o.onEvent?.(e, this.field);
      if (e.t === "reseed" && this.o.signToken) {
        const s = [...this.sessions.values()].find((x) => x.mowerId === e.id);
        const tok = this.o.signToken(e.stars);
        if (s && tok) this.sendTo(s.cid, new W(128).u8w(S2C.Token).str(tok).done());
      }
    }
    // Integer accumulator: exactly SNAPSHOT_HZ snapshots per TICK_HZ ticks, no float drift.
    this.snapAcc += T.SNAPSHOT_HZ;
    if (this.snapAcc >= T.TICK_HZ) {
      this.snapAcc -= T.TICK_HZ;
      for (const s of this.sessions.values()) this.snapshotFor(s, false);
      this.pendingStrokes.length = 0;
      this.pendingEvents.length = 0;
      if (this.field.now - this.lastBoard >= 1) {
        this.lastBoard = this.field.now;
        this.board();
      }
    }
    const ms = performance.now() - t0;
    const tm = this.counters.tickMs;
    tm.push(ms);
    if (tm.length > 600) tm.splice(0, tm.length - 600);
  }

  private info(s: Session, m: Mower, w: W) {
    w.u8w(S2C.Info).u16(m.id).u8w(m.color).u8w(m.stars).u8w(m.bot ? 1 : 0).str(m.name);
    s.known.add(m.id);
  }

  private board() {
    const top = this.field.top(10);
    const all = [...this.field.mowers.values()].sort((a, b) => b.mass - a.mass);
    for (const s of this.sessions.values()) {
      const w = new W(256);
      // Forget mowers that left, so a recycled id gets its new name.
      for (const id of s.known) if (!this.field.mowers.has(id)) s.known.delete(id);
      for (const m of top) if (!s.known.has(m.id)) this.info(s, m, w);
      w.u8w(S2C.Board).u8w(top.length);
      for (const m of top) w.u16(m.id).f32(m.mass).u8w(m.tier);
      const rank = all.findIndex((m) => m.id === s.mowerId);
      w.u16(rank + 1).u16(all.length);
      this.sendTo(s.cid, w.done());
    }
  }

  viewRect(m: Mower, aspect: number, scale: number) {
    // The view width applies to the longer screen side, so phones in portrait see as far as landscape screens.
    // The camera is tilted (view.ts), so the ground in view is a trapezoid that
    // reaches further up the screen than down it; send its bounding box.
    const v = viewWidth(m.mass, m.tier) * scale * TILT_ZOOM;
    const vw = aspect >= 1 ? v : v * aspect;
    const vh = aspect >= 1 ? v / aspect : v;
    const fp = footprint(vw / 2, vh / 2);
    const r = { x0: m.x - fp.hx, y0: m.y - fp.up, x1: m.x + fp.hx, y1: m.y + fp.down };
    // A bounded lawn (Stripes mode, the start screen) is shown whole.
    const b = this.field.bounds;
    if (b) {
      r.x0 = Math.min(r.x0, -b.w / 2 - 2);
      r.y0 = Math.min(r.y0, -b.h / 2 - 2);
      r.x1 = Math.max(r.x1, b.w / 2 + 2);
      r.y1 = Math.max(r.y1, b.h / 2 + 2);
    }
    return r;
  }

  private snapshotFor(s: Session, first: boolean) {
    const f = this.field;
    const me = f.mowers.get(s.mowerId);
    if (!me) return;
    const w = new W(4096);
    const rv = this.viewRect(me, s.aspect, MARGIN);
    const rk = this.viewRect(me, s.aspect, KEEP);

    // Chunks entering view (LOD: rings whose tiles are at least 1/4 of the mower's era tile).
    const era = eraOf(me.tier);
    const want = new Set<number>();
    let sent = 0;
    let sentBlank = 0;
    const kMin = Math.max(0, era - 2);
    // Chunks not yet held, nearest the mower first (so its own ground arrives
    // before it cuts it, when a wide view has hundreds to send).
    const todo: { key: number; k: number; cx: number; cy: number; d: number }[] = [];
    for (let k = kMin; k < RING_COUNT; k++) {
      const span = CHUNK << k;
      const cx0 = Math.floor(rv.x0 / span);
      const cx1 = Math.floor(rv.x1 / span);
      const cy0 = Math.floor(rv.y0 / span);
      const cy1 = Math.floor(rv.y1 / span);
      if ((cx1 - cx0 + 1) * (cy1 - cy0 + 1) > (k >= era ? MAX_VIEW_CHUNKS_HOME : MAX_VIEW_CHUNKS_FINE)) continue;
      for (let cy = cy0; cy <= cy1; cy++)
        for (let cx = cx0; cx <= cx1; cx++) {
          if (ringAt((cx + 0.5) * span, (cy + 0.5) * span) !== k) continue;
          const key = chunkKey(k, cx, cy);
          want.add(key);
          if (!s.chunks.has(key)) todo.push({ key, k, cx, cy, d: Math.hypot((cx + 0.5) * span - me.x, (cy + 0.5) * span - me.y) });
        }
    }
    if (todo.length > MAX_CHUNKS_PER_SNAPSHOT) todo.sort((a, b) => a.d - b.d);
    for (const { key, k, cx, cy } of todo) {
      if (sent >= MAX_CHUNKS_PER_SNAPSHOT && sentBlank >= MAX_BLANK_CHUNKS_PER_SNAPSHOT) break;
      const c = f.tiles.chunk(k, cx, cy, f.now);
      const blank = !c || c.blank;
      if (blank ? sentBlank >= MAX_BLANK_CHUNKS_PER_SNAPSHOT : sent >= MAX_CHUNKS_PER_SNAPSHOT) continue;
      w.u8w(S2C.Chunk).u8w(k).i16(cx).i16(cy).u32(f.tick);
      if (!blank) {
        const z = rle(c.data);
        w.u32(z.length).bytes(z);
        sent++;
      } else {
        w.u32(0);
        sentBlank++;
      }
      s.chunks.add(key);
    }
    for (const key of s.chunks) {
      if (want.has(key)) continue;
      // Keep chunks a little past the view so a wobble doesn't resend them.
      const k = Math.floor(key / 4294967296);
      const rest = key - k * 4294967296;
      const cx = Math.floor(rest / 65536) - 32768;
      const cy = (rest % 65536) - 32768;
      const span = CHUNK << k;
      const inKeep = (cx + 1) * span > rk.x0 && cx * span < rk.x1 && (cy + 1) * span > rk.y0 && cy * span < rk.y1 && k >= kMin;
      if (inKeep) continue;
      s.chunks.delete(key);
      w.u8w(S2C.Drop).u8w(k).i16(cx).i16(cy);
    }
    // Strokes go to every chunk the client holds, which can reach past the view.
    const hb = { x0: rk.x0, y0: rk.y0, x1: rk.x1, y1: rk.y1 };
    for (const key of s.chunks) {
      const k = Math.floor(key / 4294967296);
      const rest = key - k * 4294967296;
      const cx = Math.floor(rest / 65536) - 32768;
      const cy = (rest % 65536) - 32768;
      const span = CHUNK << k;
      hb.x0 = Math.min(hb.x0, cx * span);
      hb.y0 = Math.min(hb.y0, cy * span);
      hb.x1 = Math.max(hb.x1, (cx + 1) * span);
      hb.y1 = Math.max(hb.y1, (cy + 1) * span);
    }

    // Mowers in view.
    const vis: Mower[] = [];
    for (const m of f.mowers.values()) {
      const r = reachRadius(m.mass, m.tier) * 2;
      if (m.x + r < rk.x0 || m.x - r > rk.x1 || m.y + r < rk.y0 || m.y - r > rk.y1) continue;
      vis.push(m);
    }
    for (const m of vis) if (!s.known.has(m.id)) this.info(s, m, w);

    w.u8w(S2C.Snapshot).u32(f.tick).u16(me.id).f32(me.stripeMult).u8w(me.bestTier).u32(me.tilesCut).u8w(first ? 1 : 0);
    w.u16(vis.length);
    for (const m of vis) {
      let flags = 0;
      if (f.now < m.shieldUntil) flags |= MF.Shield;
      if (f.now < m.burstUntil) flags |= MF.Burst;
      if (m.bot) flags |= MF.Bot;
      if (f.now < m.evolveUntil) flags |= MF.Evolving;
      if (f.now < m.tailwindUntil) flags |= MF.Tailwind;
      if (m.crawling) flags |= MF.Crawl;
      if (f.now - m.emoteAt < 3) flags |= MF.Emote;
      w.u16(m.id).i32(Math.round(m.x * 16)).i32(Math.round(m.y * 16)).u16(Math.round(((m.heading + Math.PI * 2) % (Math.PI * 2)) * ANGLE_Q) & 0xffff);
      w.f32(m.mass).u8w(m.tier).u8w(flags).u8w(m.emote).u8w(m.evolveFrom);
      w.u8w(m.cars.length);
      for (const c of m.cars) w.i32(Math.round(c.x * 16)).i32(Math.round(c.y * 16)).u16(Math.round(((c.heading + Math.PI * 2) % (Math.PI * 2)) * ANGLE_Q) & 0xffff);
    }

    // Strokes touching the kept area.
    let ns = 0;
    const sw = new W(1024);
    for (const st of this.pendingStrokes) {
      const r = st.kind === 0 ? st.w / 2 : st.y1;
      const minX = Math.min(st.x0, st.kind === 0 ? st.x1 : st.x0) - r;
      const maxX = Math.max(st.x0, st.kind === 0 ? st.x1 : st.x0) + r;
      const minY = Math.min(st.y0, st.kind === 0 ? st.y1 : st.y0) - r;
      const maxY = Math.max(st.y0, st.kind === 0 ? st.y1 : st.y0) + r;
      if (maxX < hb.x0 || minX > hb.x1 || maxY < hb.y0 || minY > hb.y1) continue;
      ns++;
      sw.u16(st.id).u8w(st.kind).u8w(st.dir).u8w(st.tier ?? 1).u32(st.tick);
      sw.f32(st.x0).f32(st.y0).f32(st.x1).f32(st.y1).f32(st.w);
    }
    w.u16(ns).bytes(sw.done());

    // Clippings piles.
    let np = 0;
    const pw = new W(256);
    for (const p of f.piles) {
      if (p.x < rk.x0 || p.x > rk.x1 || p.y < rk.y0 || p.y > rk.y1) continue;
      if (np >= 400) break;
      np++;
      pw.u32(p.id).f32(p.x).f32(p.y).f32(p.mass);
    }
    w.u16(np).bytes(pw.done());

    // Events about visible mowers (or me).
    const visIds = new Set(vis.map((m) => m.id));
    const ev = this.pendingEvents.filter((e) => visIds.has(e.id) || ("by" in e && e.by === me.id));
    w.u8w(Math.min(255, ev.length));
    for (const e of ev.slice(0, 255)) {
      switch (e.t) {
        case "evolve":
          w.u8w(1).u16(e.id).u8w(e.tier).u8w(e.from);
          break;
        case "mowed":
          w.u8w(2).u16(e.id).u16(e.by).f32(e.mass).f32(e.x).f32(e.y);
          break;
        case "obstacle":
          w.u8w(3).u16(e.id).u32(e.obstacle).f32(e.lost);
          break;
        case "rockBreak":
          w.u8w(4).u16(e.id).u32(e.obstacle);
          break;
        case "bed":
          w.u8w(5).u16(e.id).f32(e.lost);
          break;
        case "burst":
          w.u8w(6).u16(e.id);
          break;
        case "eject":
          w.u8w(7).u16(e.id);
          break;
        case "slam":
          w.u8w(8).u16(e.id);
          break;
        case "emote":
          w.u8w(9).u16(e.id).u8w(e.emote);
          break;
        case "reseed":
          w.u8w(10).u16(e.id).u8w(e.stars);
          break;
        case "spawn":
          w.u8w(11).u16(e.id);
          break;
      }
    }
    this.counters.snapshots++;
    this.sendTo(s.cid, w.done());
  }

  health() {
    const tm = [...this.counters.tickMs].sort((a, b) => a - b);
    const q = (p: number) => (tm.length ? tm[Math.min(tm.length - 1, Math.floor(tm.length * p))] : 0);
    let bots = 0;
    for (const m of this.field.mowers.values()) if (m.bot) bots++;
    return {
      mode: this.field.mode,
      tick: this.field.tick,
      players: this.sessions.size,
      bots,
      mowers: this.field.mowers.size,
      chunks: this.field.tiles.chunks.size,
      tickMsP50: +q(0.5).toFixed(3),
      tickMsP99: +q(0.99).toFixed(3),
      packetsReceived: this.counters.packetsReceived,
      rejected: this.counters.rejected,
      applied: this.counters.applied,
      bytesOut: this.counters.bytesOut,
      snapshots: this.counters.snapshots,
    };
  }
}

function hex(b: Uint8Array) {
  let s = "";
  for (const x of b) s += x.toString(16).padStart(2, "0");
  return s;
}

function unhex(s: string) {
  const b = new Uint8Array(s.length / 2);
  for (let i = 0; i < b.length; i++) b[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return b;
}
