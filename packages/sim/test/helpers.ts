import { Field, type Mower } from "../src/field";
import { T } from "../src/tuning";
import { classAt, isGrass, obstaclesInBox, ringAt, RING_RADII, type Obstacle } from "../src/world";
import { TIERS, type Mode } from "../src/tables";
import { hash2, u01 } from "../src/rng";

export const SEED = 424242;

export function field(mode: Mode = "classic", seed = SEED) {
  return new Field({ seed, mode });
}

/** Mass in the middle of a tier's band. */
export function massFor(tier: number, frac = 0.3) {
  const lo = tier === 1 ? T.START_MASS : TIERS[tier - 1].unlock;
  const hi = TIERS[tier]?.unlock ?? lo * 2;
  return lo + (hi - lo) * frac;
}

export function put(f: Field, tier: number, x: number, y: number, heading = 0, extra: Partial<Mower> = {}): Mower {
  const mass = extra.mass ?? massFor(tier);
  const m = f.spawn("t", { mass, x, y, heading, shieldUntil: 0, ...extra });
  m.tier = tier;
  m.bestTier = Math.max(m.bestTier, tier);
  m.lifeTier = tier;
  m.heading = heading;
  m.input.angle = heading;
  m.sHeading = heading;
  m.stripeLine = heading;
  return m;
}

export function run(f: Field, seconds: number, each?: () => void) {
  const n = Math.round(seconds * T.TICK_HZ);
  for (let i = 0; i < n; i++) {
    f.step();
    each?.();
  }
}

/** A straight run of `len` units heading +x in ring k where every tile matches `ok`. */
export function findRow(seed: number, ring: number, len: number, ok: (cls: number) => boolean, width = 2): { x: number; y: number } {
  const s = 1 << ring;
  for (let i = 0; i < 20000; i++) {
    const ang = u01(hash2(seed, i, 1)) * Math.PI * 2;
    const lo = ring === 0 ? 50 : RING_RADII[ring] + 120 * s;
    const hi = ring === 0 ? 420 : (RING_RADII[ring + 1] ?? RING_RADII[ring] * 1.5) - 160 * s;
    const d = lo + (hi - lo) * u01(hash2(seed, i, 2));
    const x0 = Math.round(Math.cos(ang) * d);
    const y0 = Math.round(Math.sin(ang) * d);
    let good = true;
    for (let x = x0 - 2 * s; x <= x0 + len && good; x += s * 0.5)
      for (let dy = -width * s; dy <= width * s && good; dy += s * 0.5) {
        if (ringAt(x, y0 + dy) !== ring || !ok(classAt(seed, x, y0 + dy))) good = false;
      }
    if (good && obstaclesInBox(seed, x0 - 4 * s, y0 - 4 * s, x0 + len + 4 * s, y0 + 4 * s).length === 0) return { x: x0 + 0.5 * s, y: y0 + 0.5 * s };
  }
  throw new Error("no clear row");
}

export function findObstacle(seed: number, ring: number, kinds: number[]): Obstacle {
  const s = 1 << ring;
  const r0 = ring === 0 ? 60 : RING_RADII[ring] + 200 * s;
  for (let i = 0; i < 200; i++) {
    const a = (i / 200) * Math.PI * 2;
    const x = Math.cos(a) * r0;
    const y = Math.sin(a) * r0;
    const list = obstaclesInBox(seed, x - 80 * s, y - 80 * s, x + 80 * s, y + 80 * s).filter((o) => kinds.includes(o.kind) && o.ring === ring);
    if (list.length) return list[0];
  }
  throw new Error("no obstacle");
}

export const cuttableBy = (tier: number) => (c: number) => isGrass(c) && (c <= 1 || (c === 2 && tier >= 5) || (c === 3 && tier >= 9) || (c === 4 && tier >= 13) || (c === 5 && tier >= 15) || (c === 6 && tier >= 18));
