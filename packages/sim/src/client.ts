import { S2C, R, unrle, ANGLE_Q, MF } from "./protocol";
import { TileStore, dirAngle, quantTime } from "./tiles";
import { rasterRing, rasterStroke } from "./raster";
import { ClassCache, isGrass, CHUNK } from "./world";
import { canCut, stageFactor } from "./field";
import { GRASSES, type Mode } from "./tables";
import { T } from "./tuning";
import { MODE_IDS } from "./host";

/**
 * The client's copy of the field, built only from server messages. Used by the
 * browser and by the headless load-test clients. It decodes snapshots, keeps a
 * mirror of the tile store for the chunks in view, re-rasterizes the server's
 * strokes exactly, and keeps a short history of each mower for interpolation.
 */

export interface MowerSample {
  t: number;
  x: number;
  y: number;
  h: number;
  mass: number;
  tier: number;
  flags: number;
  emote: number;
  evolveFrom: number;
  cars: { x: number; y: number; h: number }[];
}

export interface MowerView {
  id: number;
  name: string;
  color: number;
  stars: number;
  bot: boolean;
  samples: MowerSample[];
  lastSeen: number;
}

export type ClientEvent =
  | { t: "evolve"; id: number; tier: number; from: number }
  | { t: "mowed"; id: number; by: number; mass: number; x: number; y: number }
  | { t: "obstacle"; id: number; obstacle: number; lost: number }
  | { t: "rockBreak"; id: number; obstacle: number }
  | { t: "bed"; id: number; lost: number }
  | { t: "burst"; id: number }
  | { t: "eject"; id: number }
  | { t: "slam"; id: number }
  | { t: "emote"; id: number; emote: number }
  | { t: "reseed"; id: number; stars: number }
  | { t: "spawn"; id: number };

export interface BoardRow {
  id: number;
  mass: number;
  tier: number;
}

export interface CutTally {
  /** Tiles cut this snapshot, per grass class. */
  byGrass: number[];
  /** Ring the last cut happened in. */
  ring: number;
}

export class ClientMirror {
  seed = 0;
  mode: Mode = "classic";
  bounds: { w: number; h: number } | null = null;
  myId = -1;
  tickHz: number = T.TICK_HZ;
  dt = 1 / T.TICK_HZ;
  tick = 0;
  tiles = new TileStore();
  mowers = new Map<number, MowerView>();
  /** Names and colours from Info messages. The server sends each once, so they outlive a mower leaving view. */
  infos = new Map<number, { name: string; color: number; stars: number; bot: boolean }>();
  piles: { id: number; x: number; y: number; mass: number }[] = [];
  board: BoardRow[] = [];
  rank = 0;
  total = 0;
  stripeMult = 1;
  bestTier = 1;
  tilesCut = 0;
  welcomed = false;
  notice: string | null = null;
  token: string | null = null;
  /** Key to take this mower back if the socket drops (see encodeJoin). */
  resume: Uint8Array | null = null;
  rtt = 0;
  /** Wall-clock ms when the last snapshot arrived, and the server time it carried. */
  lastSnapAt = 0;
  lastSnapTime = 0;
  events: ClientEvent[] = [];
  cuts: CutTally = { byGrass: new Array(8).fill(0), ring: 0 };
  /** Tile writes this frame, for the renderer's state texture. */
  onTile: ((k: number, tx: number, ty: number) => void) | null = null;
  onChunk: ((k: number, cx: number, cy: number) => void) | null = null;
  bytesIn = 0;
  snapshots = 0;
  /** Server time each mirrored chunk was captured at; older strokes are already in it. */
  private chunkAt = new Map<number, number>();
  /**
   * Client-only, for the renderer: the exact line of the stroke that last cut
   * each tile (4 bytes: offset, half-width, mow time u16; the angle is the
   * tile's own mow direction), so cut edges can follow the mower's real path instead of the tile grid. A record
   * counts only while its time still equals the tile's mow time.
   */
  lines = new Map<number, Uint8Array>();
  private lineKey = -1;
  private lineLast: Uint8Array | undefined;
  private classes: ClassCache | null = null;

  constructor(private clock: () => number = () => performance.now()) {}

  get serverNow() {
    return this.tick * this.dt;
  }

  /** The server time to render at, `delay` seconds behind the newest snapshot, advanced by the wall clock. */
  renderTime(delay: number) {
    const ahead = Math.min(0.25, (this.clock() - this.lastSnapAt) / 1000);
    return this.lastSnapTime + ahead - delay;
  }

  onMessage(data: ArrayBuffer | Uint8Array) {
    const b = data instanceof Uint8Array ? data : new Uint8Array(data);
    this.bytesIn += b.length;
    const r = new R(b);
    while (r.left > 0) {
      const type = r.u8r();
      switch (type) {
        case S2C.Welcome: {
          this.myId = r.u16();
          this.seed = r.u32();
          this.mode = MODE_IDS[r.u8r()] ?? "classic";
          this.tick = r.u32();
          const hz = r.f32();
          this.tickHz = hz;
          this.dt = 1 / hz;
          const w = r.u16();
          const h = r.u16();
          this.bounds = w && h ? { w, h } : null;
          this.welcomed = true;
          this.tiles = new TileStore();
          this.chunkAt.clear();
          this.lines.clear();
          this.mowers.clear();
          this.infos.clear();
          break;
        }
        case S2C.Info: {
          const id = r.u16();
          const color = r.u8r();
          const stars = r.u8r();
          const bot = r.u8r() === 1;
          const name = r.str();
          this.infos.set(id, { name, color, stars, bot });
          const m = this.mowers.get(id);
          if (m) Object.assign(m, { name, color, stars, bot });
          break;
        }
        case S2C.Chunk: {
          const k = r.u8r();
          const cx = r.i16();
          const cy = r.i16();
          const tick = r.u32();
          const n = r.u32();
          const now = tick * this.dt;
          // A blank chunk is all tall grass: hold no tiles for it (they appear when first cut).
          if (n === 0) this.tiles.drop(k * 4294967296 + (cx + 32768) * 65536 + (cy + 32768));
          else this.tiles.put(k, cx, cy, unrle(r.bytes(n), CHUNK * CHUNK * 3), now);
          this.chunkAt.set(k * 4294967296 + (cx + 32768) * 65536 + (cy + 32768), now);
          this.onChunk?.(k, cx, cy);
          break;
        }
        case S2C.Drop: {
          const k = r.u8r();
          const cx = r.i16();
          const cy = r.i16();
          const key = k * 4294967296 + (cx + 32768) * 65536 + (cy + 32768);
          this.tiles.drop(key);
          this.chunkAt.delete(key);
          break;
        }
        case S2C.Snapshot:
          this.snapshot(r);
          return;
        case S2C.Board: {
          const n = r.u8r();
          this.board = [];
          for (let i = 0; i < n; i++) this.board.push({ id: r.u16(), mass: r.f32(), tier: r.u8r() });
          this.rank = r.u16();
          this.total = r.u16();
          break;
        }
        case S2C.Pong: {
          const t = r.f64();
          r.u32();
          this.rtt = this.clock() - t;
          break;
        }
        case S2C.Notice:
          this.notice = r.str();
          break;
        case S2C.Token:
          this.token = r.str();
          break;
        case S2C.Resume:
          this.resume = r.bytes(8).slice();
          break;
        default:
          return;
      }
    }
  }

  private snapshot(r: R) {
    const tick = r.u32();
    this.tick = tick;
    const t = tick * this.dt;
    this.myId = r.u16();
    this.stripeMult = r.f32();
    this.bestTier = r.u8r();
    this.tilesCut = r.u32();
    r.u8r();
    const n = r.u16();
    for (let i = 0; i < n; i++) {
      const id = r.u16();
      const x = r.i32() / 16;
      const y = r.i32() / 16;
      const h = r.u16() / ANGLE_Q;
      const mass = r.f32();
      const tier = r.u8r();
      const flags = r.u8r();
      const emote = r.u8r();
      const evolveFrom = r.u8r();
      const nc = r.u8r();
      const cars = [];
      for (let c = 0; c < nc; c++) cars.push({ x: r.i32() / 16, y: r.i32() / 16, h: r.u16() / ANGLE_Q });
      let m = this.mowers.get(id);
      if (!m) {
        const inf = this.infos.get(id);
        m = { id, name: inf?.name ?? "", color: inf?.color ?? 0, stars: inf?.stars ?? 0, bot: inf?.bot ?? !!(flags & MF.Bot), samples: [], lastSeen: 0 };
        this.mowers.set(id, m);
      }
      const prev = m.samples[m.samples.length - 1];
      // A jump of many body lengths in one snapshot is a respawn: don't interpolate across it.
      if (prev && Math.hypot(prev.x - x, prev.y - y) > 40 * Math.max(1, Math.sqrt(mass) * 0.2) + 20) m.samples.length = 0;
      m.samples.push({ t, x, y, h, mass, tier, flags, emote, evolveFrom, cars });
      if (m.samples.length > 12) m.samples.shift();
      m.lastSeen = t;
    }
    for (const [id, m] of this.mowers) if (t - m.lastSeen > 1.5 && id !== this.myId) this.mowers.delete(id);

    const ns = r.u16();
    this.cuts.byGrass.fill(0);
    for (let i = 0; i < ns; i++) {
      const id = r.u16();
      const kind = r.u8r();
      const dir = r.u8r();
      const tier = r.u8r();
      const stick = r.u32();
      const x0 = r.f32();
      const y0 = r.f32();
      const x1 = r.f32();
      const y1 = r.f32();
      const w = r.f32();
      this.applyStroke(id, kind, dir, tier, stick * this.dt, x0, y0, x1, y1, w);
    }
    const np = r.u16();
    this.piles = [];
    for (let i = 0; i < np; i++) this.piles.push({ id: r.u32(), x: r.f32(), y: r.f32(), mass: r.f32() });
    const ne = r.u8r();
    for (let i = 0; i < ne; i++) {
      const type = r.u8r();
      const id = r.u16();
      switch (type) {
        case 1:
          this.events.push({ t: "evolve", id, tier: r.u8r(), from: r.u8r() });
          break;
        case 2:
          this.events.push({ t: "mowed", id, by: r.u16(), mass: r.f32(), x: r.f32(), y: r.f32() });
          break;
        case 3:
          this.events.push({ t: "obstacle", id, obstacle: r.u32(), lost: r.f32() });
          break;
        case 4:
          this.events.push({ t: "rockBreak", id, obstacle: r.u32() });
          break;
        case 5:
          this.events.push({ t: "bed", id, lost: r.f32() });
          break;
        case 6:
          this.events.push({ t: "burst", id });
          break;
        case 7:
          this.events.push({ t: "eject", id });
          break;
        case 8:
          this.events.push({ t: "slam", id });
          break;
        case 9:
          this.events.push({ t: "emote", id, emote: r.u8r() });
          break;
        case 10: {
          const stars = r.u8r();
          const inf = this.infos.get(id);
          if (inf) inf.stars = stars;
          const m = this.mowers.get(id);
          if (m) m.stars = stars;
          this.events.push({ t: "reseed", id, stars });
          break;
        }
        case 11:
          this.events.push({ t: "spawn", id });
          break;
        default:
          return;
      }
    }
    if (this.events.length > 200) this.events.splice(0, this.events.length - 200);
    this.lastSnapAt = this.clock();
    this.lastSnapTime = t;
    this.snapshots++;
  }

  /** The same rasterization and cut rule as Field.applyStroke, so the mirror matches the server tile for tile. */
  private applyStroke(id: number, kind: number, dir: number, tier: number, now: number, x0: number, y0: number, x1: number, y1: number, w: number) {
    if (this.classes?.seed !== this.seed) this.classes = new ClassCache(this.seed, 512);
    const classes = this.classes;
    const bounds = this.bounds;
    const mine = id === this.myId;
    const tally = this.cuts;
    const a = dirAngle(dir);
    const sin = Math.sin(a);
    const cos = Math.cos(a);
    let lastKey = -1;
    let lastAt: number | undefined;
    const visit = (k: number, tx: number, ty: number) => {
      const s = 1 << k;
      if (bounds && (Math.abs((tx + 0.5) * s) > bounds.w / 2 || Math.abs((ty + 0.5) * s) > bounds.h / 2)) return;
      // Only rings we hold chunks for are mirrored; finer rings are below render resolution.
      const cx = Math.floor(tx / CHUNK);
      const cy = Math.floor(ty / CHUNK);
      const key = k * 4294967296 + (cx + 32768) * 65536 + (cy + 32768);
      if (key !== lastKey) {
        lastKey = key;
        lastAt = this.chunkAt.get(key);
      }
      if (lastAt === undefined || now <= lastAt) return;
      const cls = classes.at(k, tx, ty);
      if (!isGrass(cls) || !canCut(cls, tier)) return;
      const prev = this.tiles.mow(k, tx, ty, now, dir);
      if (kind === 0) this.recordLine(key, k, tx, ty, cx, cy, now, sin, cos, x0, y0, w);
      if (mine && stageFactor(prev, GRASSES[cls].regrow) > 0) {
        tally.byGrass[cls]++;
        tally.ring = k;
      }
      this.onTile?.(k, tx, ty);
    };
    if (kind === 0) rasterStroke(x0, y0, x1, y1, w, visit);
    else rasterRing(x0, y0, x1, y1, visit);
  }

  private recordLine(key: number, k: number, tx: number, ty: number, cx: number, cy: number, now: number, sin: number, cos: number, x0: number, y0: number, w: number) {
    let L = key === this.lineKey ? this.lineLast : this.lines.get(key);
    if (!L) {
      // Keep records for chunks that scroll out of view, within a cap.
      if (this.lines.size >= 256) this.lines.delete(this.lines.keys().next().value!);
      L = new Uint8Array(CHUNK * CHUNK * 4);
      this.lines.set(key, L);
    }
    this.lineKey = key;
    this.lineLast = L;
    const s = 1 << k;
    // Signed distance of the stroke's centre line from the tile centre, in tiles.
    const off = ((x0 - (tx + 0.5) * s) * -sin + (y0 - (ty + 0.5) * s) * cos) / s;
    const r = w / 2 / s;
    const o = ((ty - cy * CHUNK) * CHUNK + (tx - cx * CHUNK)) * 4;
    const t = quantTime(now);
    L[o] = Math.round(Math.max(-1, Math.min(1, off / r)) * 127) + 128;
    L[o + 1] = Math.min(255, Math.max(1, Math.round(r * 16)));
    L[o + 2] = t & 0xff;
    L[o + 3] = t >> 8;
  }

  /** Interpolated state of a mower at server time t. */
  sample(m: MowerView, t: number): MowerSample | null {
    const s = m.samples;
    if (!s.length) return null;
    if (t <= s[0].t) return s[0];
    for (let i = s.length - 1; i >= 1; i--) {
      const a = s[i - 1];
      const b = s[i];
      if (t >= a.t && t <= b.t) {
        const u = (t - a.t) / (b.t - a.t || 1);
        let dh = b.h - a.h;
        if (dh > Math.PI) dh -= Math.PI * 2;
        if (dh < -Math.PI) dh += Math.PI * 2;
        return {
          ...b,
          t,
          x: a.x + (b.x - a.x) * u,
          y: a.y + (b.y - a.y) * u,
          h: a.h + dh * u,
          mass: a.mass + (b.mass - a.mass) * u,
          cars: b.cars.map((c, j) => {
            const ac = a.cars[j];
            if (!ac) return c;
            return { x: ac.x + (c.x - ac.x) * u, y: ac.y + (c.y - ac.y) * u, h: c.h };
          }),
        };
      }
    }
    // Past the newest sample: extrapolate a little, then hold.
    const b = s[s.length - 1];
    const a = s[s.length - 2];
    if (!a) return b;
    const ex = Math.min(t - b.t, 0.1);
    const k = ex / (b.t - a.t || 1);
    return { ...b, t, x: b.x + (b.x - a.x) * k, y: b.y + (b.y - a.y) * k };
  }

  me() {
    return this.mowers.get(this.myId) ?? null;
  }

  drainEvents() {
    const e = this.events;
    this.events = [];
    return e;
  }
}
