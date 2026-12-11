import { Feature, Grass, GRASSES } from "./tables";
import { fbm, hash2, hash3, u01, vnoise } from "./rng";

/**
 * World geometry. One world unit is one Backyard tile. Ring k uses tiles of 2^k
 * units (PRD: "tile size doubles in each outer ring"), grouped in chunks of
 * 64x64 tiles. A level-k chunk belongs to ring >= k when its centre is at least
 * RING_RADII[k] from spawn; because chunks nest on a power-of-two grid and each
 * ring gap is wider than a chunk diagonal, every chunk is uniformly one ring.
 */
export const CHUNK = 64;
export const RING_COUNT = 6;
export const RING_RADII = [0, 520, 1900, 5200, 13000, 30000] as const;

export type Vec = { x: number; y: number };

export function chunkSpan(k: number) {
  return CHUNK << k;
}

export function ringAt(x: number, y: number): number {
  for (let k = RING_COUNT - 1; k >= 1; k--) {
    const span = CHUNK << k;
    const cx = (Math.floor(x / span) + 0.5) * span;
    const cy = (Math.floor(y / span) + 0.5) * span;
    if (cx * cx + cy * cy >= RING_RADII[k] * RING_RADII[k]) return k;
  }
  return 0;
}

export function tileSizeAt(x: number, y: number) {
  return 1 << ringAt(x, y);
}

export const SOLID = new Set<number>([Feature.Hedge, Feature.Pond, Feature.Fence, Feature.River, Feature.Mesa]);

export function isGrass(c: number) {
  return c < 8;
}

export interface FeatureShape {
  kind: Feature;
  blob: boolean;
  cx: number;
  cy: number;
  /** blob: half axes; line: end point. */
  a: number;
  b: number;
  rot: number;
  x1: number;
  y1: number;
  w: number;
}

export interface RingLook {
  grasses: [Grass, Grass, number];
  blobs: [Feature, number][];
  lines: [Feature, number, number][];
  points: [ObstacleKind, number, number][];
}

export enum ObstacleKind {
  Sprinkler = 0,
  Gnome = 1,
  Rock = 2,
  HayBale = 3,
  Boulder = 4,
}

// [kind, probability per feature cell] / lines: [kind, p, width in tiles] / points: [kind, mean count, radius in tiles]
export const RING_LOOK: RingLook[] = [
  { grasses: [Grass.Lawn, Grass.Clover, 0.6], blobs: [[Feature.FlowerBed, 0.32]], lines: [[Feature.Path, 0.08, 2.4]], points: [[ObstacleKind.Sprinkler, 0.9, 0.32], [ObstacleKind.Gnome, 0.35, 0.42]] },
  { grasses: [Grass.Lawn, Grass.Tall, 0.52], blobs: [[Feature.FlowerBed, 0.1]], lines: [[Feature.Hedge, 0.28, 2.2], [Feature.Path, 0.2, 4]], points: [[ObstacleKind.Rock, 0.9, 1.1]] },
  { grasses: [Grass.Tall, Grass.Wildflowers, 0.56], blobs: [[Feature.Sand, 0.24], [Feature.Pond, 0.22]], lines: [], points: [[ObstacleKind.Rock, 0.55, 1.4]] },
  { grasses: [Grass.Wildflowers, Grass.Wheat, 0.42], blobs: [], lines: [[Feature.Fence, 0.35, 1.2]], points: [[ObstacleKind.HayBale, 1.1, 2.2]] },
  { grasses: [Grass.Wheat, Grass.Giant, 0.36], blobs: [[Feature.Mesa, 0.26]], lines: [], points: [[ObstacleKind.Boulder, 0.6, 2.0]] },
  { grasses: [Grass.Giant, Grass.MoonMoss, 0.3], blobs: [[Feature.Sand, 0.34]], lines: [], points: [[ObstacleKind.Boulder, 0.4, 2.2]] },
];

/**
 * Frontier rivers are not per-cell features: one long river runs along each
 * band of a slowly warped coordinate, so rivers wind across the whole ring
 * instead of stopping at a cell edge. Every value is in Frontier tiles. Fords
 * (dry gaps) let land mowers cross; the renderer ports this function exactly.
 */
export const RIVER = { ring: 4, spacing: 190, width: 8, amp: 40, wave: 62, ford: 0.24 } as const;

function sstep(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function riverV(seed: number, X: number, Y: number) {
  return Y + RIVER.amp * (2 * fbm(seed + 501, X / RIVER.wave, Y / (RIVER.wave * 1.6), 2) - 1);
}

/** Signed distance (world units, < 0 in the water) to the Frontier river nearest (x, y). */
export function riverDist(seed: number, x: number, y: number): number {
  const s = 1 << RIVER.ring;
  const X = x / s;
  const Y = y / s;
  const v = riverV(seed, X, Y);
  const gx = riverV(seed, X + 1, Y) - v;
  const gy = riverV(seed, X, Y + 1) - v;
  const S = RIVER.spacing;
  const band = Math.floor(v / S);
  const d = Math.abs(v - band * S - S / 2) / Math.max(0.2, Math.hypot(gx, gy));
  const ford = vnoise(seed + 505, X / (RIVER.wave * 1.3), band * 5.3);
  const hw = (RIVER.width / 2) * sstep(RIVER.ford, RIVER.ford + 0.1, ford);
  const rag = (vnoise(seed + 77, x / (1.7 * s), y / (1.7 * s)) - 0.5) * 0.9 * s + (vnoise(seed + 78, x / (6 * s), y / (6 * s)) - 0.5) * 2.2 * s;
  return (d - hw) * s + rag * 0.35;
}

/** Feature cells are 40 tiles of the ring they sit in, times the ring's feature scale. */
export const FEATURE_CELL = 40;
/**
 * The camera widens faster than tiles grow (a Frontier mower sees ~700 ring
 * tiles across, a Neighborhood one ~100), so outer rings' features and line
 * widths are drawn larger in tiles, or a mesa would be a speck at the tiers
 * that live there.
 */
export const FEATURE_SCALE = [1, 1, 1.5, 2, 3, 4] as const;
export const featureCellSize = (k: number) => FEATURE_CELL * (1 << k) * FEATURE_SCALE[k];
export const SPAWN_CLEAR = 36;

/**
 * Bounded lawns (Stripes mode, the start screen) are plain grass with nothing on
 * them, so stripe drawings read cleanly. The flag rides in the seed, so the
 * server and every client mirror agree without another protocol field.
 */
export const PLAIN_SEED = 0x40000000;
export const isPlain = (seed: number) => (seed & PLAIN_SEED) !== 0;

export function featureCell(seed: number, k: number, cx: number, cy: number): FeatureShape | null {
  if (isPlain(seed)) return null;
  const s = 1 << k;
  const fs = FEATURE_SCALE[k];
  const F = featureCellSize(k);
  const ox = cx * F;
  const oy = cy * F;
  const look = RING_LOOK[k];
  const h = hash3(seed, cx, cy, k * 7 + 1);
  let r = u01(h);
  const pick = u01(hash3(seed, cx, cy, k * 7 + 2));
  const centreX = ox + F * (0.3 + 0.4 * u01(hash3(seed, cx, cy, k * 7 + 3)));
  const centreY = oy + F * (0.3 + 0.4 * u01(hash3(seed, cx, cy, k * 7 + 4)));
  if (Math.hypot(centreX, centreY) < SPAWN_CLEAR + F * 0.5) return null;
  // Room to the nearest cell edge: a feature is only ever tested in its own
  // cell, so it is kept inside it (with room for its ragged edge and the
  // renderer's shadow) rather than cut off square at the border.
  const room = Math.min(centreX - ox, ox + F - centreX, centreY - oy, oy + F - centreY);
  for (const [kind, p] of look.blobs) {
    if (r < p) {
      const a = Math.min(F * (0.12 + 0.14 * pick), room - 3 * s);
      const b = a * (0.55 + 0.45 * u01(hash3(seed, cx, cy, k * 7 + 5)));
      return { kind, blob: true, cx: centreX, cy: centreY, a, b, rot: u01(hash3(seed, cx, cy, k * 7 + 6)) * Math.PI, x1: 0, y1: 0, w: 0 };
    }
    r -= p;
  }
  for (const [kind, p, wt] of look.lines) {
    if (r < p) {
      const ang = pick * Math.PI;
      const fit = room - (wt * fs + 2.5) * s;
      const ca = Math.abs(Math.cos(ang));
      const sa = Math.abs(Math.sin(ang));
      const half = Math.min(F * (0.32 + 0.12 * u01(hash3(seed, cx, cy, k * 7 + 5))), fit / Math.max(ca, sa));
      const dx = Math.cos(ang) * half;
      const dy = Math.sin(ang) * half;
      return { kind, blob: false, cx: centreX - dx, cy: centreY - dy, a: 0, b: 0, rot: ang, x1: centreX + dx, y1: centreY + dy, w: wt * fs * s };
    }
    r -= p;
  }
  return null;
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy || 1;
  let t = ((px - ax) * dx + (py - ay) * dy) / l2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - ax - dx * t, py - ay - dy * t);
}

/** Signed distance-ish value: < 0 inside the feature. Edges are ragged by noise. */
export function featureDist(seed: number, f: FeatureShape, x: number, y: number, s: number): number {
  const rag = (vnoise(seed + 77, x / (1.7 * s), y / (1.7 * s)) - 0.5) * 0.9 * s + (vnoise(seed + 78, x / (6 * s), y / (6 * s)) - 0.5) * 2.2 * s;
  if (f.blob) {
    const c = Math.cos(f.rot);
    const sn = Math.sin(f.rot);
    const lx = (x - f.cx) * c + (y - f.cy) * sn;
    const ly = -(x - f.cx) * sn + (y - f.cy) * c;
    const q = Math.hypot(lx / f.a, ly / f.b);
    return (q - 1) * Math.min(f.a, f.b) + rag;
  }
  return segDist(x, y, f.cx, f.cy, f.x1, f.y1) - f.w / 2 + rag * 0.35;
}

/** Cell class at a world point inside ring k: a Grass (0..7) or a Feature (8..15). */
export function classAtPoint(seed: number, k: number, x: number, y: number): number {
  if (isPlain(seed)) return Grass.Lawn;
  const s = 1 << k;
  const F = featureCellSize(k);
  const fcx = Math.floor(x / F);
  const fcy = Math.floor(y / F);
  const f = featureCell(seed, k, fcx, fcy);
  if (f && featureDist(seed, f, x, y, s) < 0) return f.kind;
  if (k === RIVER.ring && riverDist(seed, x, y) < 0) return Feature.River;
  const [a, b, th] = RING_LOOK[k].grasses;
  const n = fbm(seed + 31 * k + 5, x / (14 * s), y / (14 * s), 3);
  return n > th ? b : a;
}

export function classAtTile(seed: number, k: number, tx: number, ty: number) {
  const s = 1 << k;
  return classAtPoint(seed, k, (tx + 0.5) * s, (ty + 0.5) * s);
}

/**
 * Grass class per tile, memoised per chunk. The class comes from seeded noise and
 * never changes, but computing it is the costliest step of mowing a big deck, so
 * the mirror and the field look each chunk's classes up once. 255 = not computed.
 */
export class ClassCache {
  private chunks = new Map<number, Uint8Array>();
  private lastKey = -1;
  private last: Uint8Array | null = null;
  constructor(public seed: number, private cap = 1024) {}

  at(k: number, tx: number, ty: number): number {
    const cx = Math.floor(tx / CHUNK);
    const cy = Math.floor(ty / CHUNK);
    const key = k * 4294967296 + (cx + 32768) * 65536 + (cy + 32768);
    let c = key === this.lastKey ? this.last : this.chunks.get(key);
    if (!c) {
      if (this.chunks.size >= this.cap) this.chunks.delete(this.chunks.keys().next().value!);
      c = new Uint8Array(CHUNK * CHUNK).fill(255);
      this.chunks.set(key, c);
    }
    this.lastKey = key;
    this.last = c;
    const i = (ty - cy * CHUNK) * CHUNK + (tx - cx * CHUNK);
    let v = c[i];
    if (v === 255) v = c[i] = classAtTile(this.seed, k, tx, ty);
    return v;
  }
}

export function classAt(seed: number, x: number, y: number) {
  const k = ringAt(x, y);
  const s = 1 << k;
  return classAtTile(seed, k, Math.floor(x / s), Math.floor(y / s));
}

export function grassDef(c: number) {
  return c < GRASSES.length ? GRASSES[c] : null;
}

export interface Obstacle {
  id: number;
  kind: ObstacleKind;
  x: number;
  y: number;
  r: number;
  ring: number;
}

/** Point obstacles in feature cell (k, cx, cy). Deterministic; ids are stable. */
export function cellObstacles(seed: number, k: number, cx: number, cy: number, out: Obstacle[]) {
  if (isPlain(seed)) return out;
  const s = 1 << k;
  const F = featureCellSize(k);
  const look = RING_LOOK[k];
  let idx = 0;
  for (const [kind, mean, rt] of look.points) {
    const n = Math.floor(mean * FEATURE_SCALE[k] * 2 * u01(hash3(seed, cx, cy, 100 + k * 13 + kind)) + 0.35);
    for (let i = 0; i < n; i++, idx++) {
      const hx = u01(hash3(seed, cx * 8 + i, cy, 200 + kind + k * 17));
      const hy = u01(hash3(seed, cx, cy * 8 + i, 300 + kind + k * 17));
      const x = (cx + 0.08 + 0.84 * hx) * F;
      const y = (cy + 0.08 + 0.84 * hy) * F;
      if (Math.hypot(x, y) < SPAWN_CLEAR) continue;
      if (ringAt(x, y) !== k) continue;
      if (!isGrass(classAtPoint(seed, k, x, y))) continue;
      out.push({ id: hash3(seed, cx, cy, k * 64 + idx) & 0x7fffffff, kind, x, y, r: rt * s, ring: k });
    }
  }
}

/** All point obstacles whose cells overlap the box, for rings whose obstacles are at least minR wide. */
export function obstaclesInBox(seed: number, x0: number, y0: number, x1: number, y1: number, minR = 0, out: Obstacle[] = []) {
  const kLo = Math.min(ringAt(x0, y0), ringAt(x1, y1), ringAt(x0, y1), ringAt(x1, y0), ringAt((x0 + x1) / 2, (y0 + y1) / 2));
  const kHi = Math.max(ringAt(x0, y0), ringAt(x1, y1), ringAt(x0, y1), ringAt(x1, y0), ringAt((x0 + x1) / 2, (y0 + y1) / 2));
  for (let k = kLo; k <= kHi; k++) {
    if ((1 << k) * 1.2 < minR) continue;
    const F = featureCellSize(k);
    const cx0 = Math.floor(x0 / F);
    const cx1 = Math.floor(x1 / F);
    const cy0 = Math.floor(y0 / F);
    const cy1 = Math.floor(y1 / F);
    if ((cx1 - cx0 + 1) * (cy1 - cy0 + 1) > 6000) continue;
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) cellObstacles(seed, k, cx, cy, out);
  }
  return out;
}

export function featuresInBox(seed: number, x0: number, y0: number, x1: number, y1: number, out: { f: FeatureShape; k: number }[] = []) {
  for (let k = 0; k < RING_COUNT; k++) {
    const F = featureCellSize(k);
    const cx0 = Math.floor(x0 / F);
    const cx1 = Math.floor(x1 / F);
    const cy0 = Math.floor(y0 / F);
    const cy1 = Math.floor(y1 / F);
    if ((cx1 - cx0 + 1) * (cy1 - cy0 + 1) > 4000) continue;
    for (let cy = cy0; cy <= cy1; cy++)
      for (let cx = cx0; cx <= cx1; cx++) {
        const f = featureCell(seed, k, cx, cy);
        if (f && ringAt(f.cx, f.cy) === k) out.push({ f, k });
      }
  }
  return out;
}

export function ringName(k: number) {
  return ["Backyard", "Neighborhood", "Estate", "Farm", "Frontier", "Orbit"][k] ?? "Orbit";
}

/** A new mower needs this much open lawn (world units, per ring tile size) around it: no beds, paths or obstacles to drive into first. */
const SPAWN_ROOM = 9;

function clearAround(seed: number, x: number, y: number, r: number) {
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2;
    for (const f of [0.5, 1]) if (!isGrass(classAt(seed, x + Math.cos(a) * r * f, y + Math.sin(a) * r * f))) return false;
  }
  return obstaclesInBox(seed, x - r, y - r, x + r, y + r).length === 0;
}

/**
 * Beside a friend in the backyard (party links): open grass `dist` away, so
 * both see each other on the first frame. Null if the friend is further out
 * or nothing nearby is clear; the caller then spawns normally.
 */
export function spawnNear(seed: number, n: number, x: number, y: number, dist: number): Vec | null {
  if (ringAt(x, y) !== 0) return null;
  for (let i = 0; i < 48; i++) {
    const ang = u01(hash2(seed + 995, n, i)) * Math.PI * 2;
    const d = dist * (1 + 0.5 * u01(hash2(seed + 996, n, i)));
    const px = x + Math.cos(ang) * d;
    const py = y + Math.sin(ang) * d;
    if (isGrass(classAt(seed, px, py)) && ringAt(px, py) === 0 && clearAround(seed, px, py, SPAWN_ROOM)) return { x: px, y: py };
  }
  return null;
}

/** A spawn point on open grass inside the given ring, deterministic per (seed, n). */
export function spawnPoint(seed: number, n: number, ring = 0): Vec {
  for (let i = 0; i < 64; i++) {
    const h = hash2(seed + 991, n, i);
    const ang = u01(h) * Math.PI * 2;
    const lo = ring === 0 ? 4 : RING_RADII[ring] + 80 * (1 << ring);
    const hi = ring === 0 ? RING_RADII[1] * 0.55 : ring + 1 < RING_COUNT ? RING_RADII[ring + 1] - 80 * (1 << ring) : RING_RADII[ring] * 1.4;
    const d = lo + (hi - lo) * Math.sqrt(u01(hash2(seed + 992, n, i)));
    const x = Math.cos(ang) * d;
    const y = Math.sin(ang) * d;
    if (isGrass(classAt(seed, x, y)) && ringAt(x, y) === ring && clearAround(seed, x, y, SPAWN_ROOM * (1 << ring))) return { x, y };
  }
  for (let i = 0; i < 64; i++) {
    const h = hash2(seed + 993, n, i);
    const x = (u01(h) - 0.5) * 60;
    const y = (u01(hash2(seed + 994, n, i)) - 0.5) * 60;
    if (ring === 0 && isGrass(classAt(seed, x, y))) return { x, y };
  }
  return { x: 0, y: 0 };
}
