import { CHUNK, ringAt } from "./world";
import { MAX_REGROW } from "./tables";

/**
 * Per-tile mow state, 3 bytes per tile as the PRD specifies:
 *   bytes 0-1: when it was last mowed, uint16 in 0.1 s units (wraps every ~109 min)
 *   byte 2:    bit 7 = mowed, bits 0-6 = mow direction (128 steps)
 * Grass type comes from seeded noise and is never stored. Regrowth is computed
 * from the age when needed; nothing ticks per tile. A chunk with no writes for
 * longer than the longest regrow time is entirely tall, so it is cleared on its
 * next access; chunks that stay busy are swept every SWEEP seconds, so a stored
 * time can never wrap into looking fresh.
 */
const TILES = CHUNK * CHUNK;
const WRAP = 65536;
const SWEEP = 600;
const REGROWN_TICKS = MAX_REGROW * 10;

export interface Chunk {
  k: number;
  cx: number;
  cy: number;
  data: Uint8Array;
  lastWrite: number;
  lastSweep: number;
  /** Bumped on every write, for renderers that cache per chunk. */
  version: number;
  blank: boolean;
}

export function chunkKey(k: number, cx: number, cy: number) {
  return k * 4294967296 + (cx + 32768) * 65536 + (cy + 32768);
}

export function quantTime(now: number) {
  return Math.round(now * 10) & 0xffff;
}

export function quantDir(angle: number) {
  const a = angle / (Math.PI * 2);
  return Math.round((a - Math.floor(a)) * 128) & 127;
}

export function dirAngle(q: number) {
  return (q / 128) * Math.PI * 2;
}

export class TileStore {
  chunks = new Map<number, Chunk>();
  /** Called whenever a chunk changes (renderer hook). */
  onWrite: ((c: Chunk, tx: number, ty: number) => void) | null = null;

  private memoKey = -1;
  private memoNow = NaN;
  private memo: Chunk | undefined;

  /** Remove a chunk (callers must use this, not chunks.delete, so the lookup memo stays valid). */
  drop(key: number) {
    this.chunks.delete(key);
    this.memoKey = -1;
    this.memo = undefined;
  }

  private get(k: number, cx: number, cy: number, now: number, create: boolean): Chunk | undefined {
    const key = chunkKey(k, cx, cy);
    // A big deck touches the same chunk thousands of times at one instant; its checks below already ran.
    if (key === this.memoKey && now === this.memoNow && this.memo) return this.memo;
    let c = this.chunks.get(key);
    if (c) {
      if (!c.blank && now - c.lastWrite > MAX_REGROW) {
        c.data.fill(0);
        c.blank = true;
        c.lastSweep = now;
        c.version++;
      } else if (now - c.lastSweep > SWEEP) this.sweep(c, now);
      this.memoKey = key;
      this.memoNow = now;
      this.memo = c;
      return c;
    }
    if (!create) return undefined;
    c = { k, cx, cy, data: new Uint8Array(TILES * 3), lastWrite: now, lastSweep: now, version: 0, blank: true };
    this.chunks.set(key, c);
    return c;
  }

  sweep(c: Chunk, now: number) {
    const t = quantTime(now);
    const d = c.data;
    for (let i = 0; i < TILES; i++) {
      const o = i * 3;
      if (d[o + 2] & 0x80) {
        const age = (t - (d[o] | (d[o + 1] << 8)) + WRAP) % WRAP;
        if (age > REGROWN_TICKS) d[o + 2] = 0;
      }
    }
    c.lastSweep = now;
    c.version++;
  }

  /** Seconds since the tile was mowed, or Infinity if it is fully grown. */
  age(k: number, tx: number, ty: number, now: number): number {
    const cx = Math.floor(tx / CHUNK);
    const cy = Math.floor(ty / CHUNK);
    const c = this.get(k, cx, cy, now, false);
    if (!c) return Infinity;
    const i = ((ty - cy * CHUNK) * CHUNK + (tx - cx * CHUNK)) * 3;
    const d = c.data;
    if (!(d[i + 2] & 0x80)) return Infinity;
    const age = (quantTime(now) - (d[i] | (d[i + 1] << 8)) + WRAP) % WRAP;
    return age > REGROWN_TICKS ? Infinity : age / 10;
  }

  dir(k: number, tx: number, ty: number): number {
    const cx = Math.floor(tx / CHUNK);
    const cy = Math.floor(ty / CHUNK);
    const c = this.chunks.get(chunkKey(k, cx, cy));
    if (!c) return 0;
    return c.data[((ty - cy * CHUNK) * CHUNK + (tx - cx * CHUNK)) * 3 + 2] & 127;
  }

  /** Mark a tile mowed at `now` heading `dir` (0-127). Returns its age before the cut. */
  mow(k: number, tx: number, ty: number, now: number, dir: number): number {
    const cx = Math.floor(tx / CHUNK);
    const cy = Math.floor(ty / CHUNK);
    const c = this.get(k, cx, cy, now, true)!;
    const i = ((ty - cy * CHUNK) * CHUNK + (tx - cx * CHUNK)) * 3;
    const d = c.data;
    const t = quantTime(now);
    let prev = Infinity;
    if (d[i + 2] & 0x80) {
      const age = (t - (d[i] | (d[i + 1] << 8)) + WRAP) % WRAP;
      if (age <= REGROWN_TICKS) prev = age / 10;
    }
    d[i] = t & 0xff;
    d[i + 1] = t >> 8;
    d[i + 2] = 0x80 | (dir & 127);
    c.lastWrite = now;
    c.blank = false;
    c.version++;
    this.onWrite?.(c, tx, ty);
    return prev;
  }

  chunk(k: number, cx: number, cy: number, now: number) {
    return this.get(k, cx, cy, now, false);
  }

  /** Install a chunk snapshot (client side). */
  put(k: number, cx: number, cy: number, data: Uint8Array, now: number) {
    const key = chunkKey(k, cx, cy);
    const c: Chunk = { k, cx, cy, data, lastWrite: now, lastSweep: now, version: 1, blank: false };
    const old = this.chunks.get(key);
    if (old) c.version = old.version + 1;
    this.chunks.set(key, c);
    return c;
  }

  /** Drop chunks with no writes for longer than the longest regrowth (they are all tall). */
  evict(now: number) {
    for (const [key, c] of this.chunks) if (now - c.lastWrite > MAX_REGROW + 5) this.drop(key);
  }

  ageAt(x: number, y: number, now: number) {
    const k = ringAt(x, y);
    const s = 1 << k;
    return this.age(k, Math.floor(x / s), Math.floor(y / s), now);
  }
}

/**
 * Stripe shade from mow direction, 0 (dark) to 1 (light). Blades bent toward the
 * viewer's light read lighter. The light axis is diagonal (from the upper left),
 * so back-and-forth passes along either screen axis give two clear tones. The
 * lawn shader implements the same curve (apps/web/src/render/lawn.frag).
 */
export const STRIPE_LIGHT = (-3 * Math.PI) / 4;
export function stripeTone(angle: number) {
  return 0.5 + 0.5 * Math.tanh(3 * Math.cos(angle - STRIPE_LIGHT));
}
