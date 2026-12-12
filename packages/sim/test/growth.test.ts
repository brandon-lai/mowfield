import { describe, expect, it } from "vitest";
import { Field, bodyWidth, deckWidth, growthBonus, maxSpeed, speedBL, tileMass } from "../src/field";
import { TIERS, tierForMass, Grass } from "../src/tables";
import { T } from "../src/tuning";
import { rasterStroke } from "../src/raster";
import { cuttableBy, field, findRow, massFor, put, run, SEED } from "./helpers";
import { classAt, ringAt } from "../src/world";

describe("growth", () => {
  it("size grows with the square root of mass (doubling mass is ~1.41x larger)", () => {
    for (const m of [20, 300, 5000, 1e6, 5e7]) expect(bodyWidth(2 * m) / bodyWidth(m)).toBeCloseTo(Math.SQRT2, 6);
  });

  it("deck width per tier comes from the table (in tiles of the tier's own era ring)", () => {
    for (const d of TIERS) expect(deckWidth(d.tier)).toBe(d.deck * 2 ** d.era);
  });

  it("each mower's strokes use its own deck width, so cut rate follows the deck", () => {
    const f = field("zen");
    const m1 = put(f, 1, 0, 0);
    const m4 = put(f, 4, 0, 30);
    m1.input.throttle = m4.input.throttle = 1;
    const widths = new Map<number, Set<number>>();
    run(f, 1, () => f.strokes.forEach((s) => (widths.get(s.id) ?? widths.set(s.id, new Set()).get(s.id)!).add(s.w)));
    expect([...widths.get(m1.id)!]).toEqual([deckWidth(1)]);
    expect([...widths.get(m4.id)!]).toEqual([deckWidth(4)]);
    // Tiles covered per unit of travel equals the deck width.
    for (const w of [1, 2, 3, 6]) {
      let n = 0;
      const offsets = 16;
      for (let i = 0; i < offsets; i++) rasterStroke(0.3, i / offsets, 100.3, i / offsets, w, () => n++);
      // rounded end caps and centre-on-edge ties add a few percent
      expect(n / offsets / 100 / w).toBeGreaterThan(0.97);
      expect(n / offsets / 100 / w).toBeLessThan(1.1);
    }
  });

  it("bigger is slower in body lengths per second, with a small bump at each evolution", () => {
    let prev = Infinity;
    for (let t = 1; t <= 19; t++) {
      const lo = t === 1 ? T.START_MASS : TIERS[t - 1].unlock;
      const end = speedBL(TIERS[t]?.unlock ? TIERS[t].unlock - 1e-6 : lo * 1.99, t);
      const start = speedBL(lo, t);
      expect(start).toBeGreaterThan(end); // slows across the tier
      if (t > 1) expect(start).toBeGreaterThan(prev); // bump on evolving
      if (t > 1) expect(start).toBeLessThan(speedBL(TIERS[t - 2].unlock || T.START_MASS, t - 1) * 1.01); // but never faster than the previous tier's start
      prev = end;
    }
    expect(speedBL(T.START_MASS, 1)).toBeGreaterThan(speedBL(TIERS[19].unlock, 20) * 4);
  });

  it("Tier 1's head start never outruns a later tier: each tier starts faster over the ground and mows more per second", () => {
    let prevSpeed = 0;
    let prevRate = 0;
    for (let t = 1; t <= 19; t++) {
      const lo = t === 1 ? T.START_MASS : TIERS[t - 1].unlock;
      const v = maxSpeed(lo, t) * (t === 3 ? T.GAS_PUSH_SPEED : 1);
      expect(v).toBeGreaterThan(prevSpeed);
      expect(deckWidth(t) * v).toBeGreaterThan(prevRate * 1.3);
      prevSpeed = v;
      prevRate = deckWidth(t) * v;
    }
  });

  it("measured: a Tier 1 mower covers more body lengths per second than a Tier 4", () => {
    const f = field("zen");
    const a = put(f, 1, 0, 0);
    const b = put(f, 4, 0, 40);
    a.input.throttle = b.input.throttle = 1;
    run(f, 1);
    const ax = a.x;
    const bx = b.x;
    run(f, 1);
    const blA = (a.x - ax) / bodyWidth(a.mass);
    const blB = (b.x - bx) / bodyWidth(b.mass);
    expect(blA).toBeGreaterThan(blB);
  });

  it("mass decays only above Tier 8, at 0.1% per second", () => {
    // Stripes mode on a small bounded lawn: cutting gives no mass and there are no beds or rocks,
    // so decay is the only thing that can change mass. (The Tier 8 Robot keeps cruising.)
    const f = new Field({ seed: SEED, mode: "stripes", bounds: { w: 60, h: 60 } });
    const m8 = put(f, 8, -10, 0, 0, { mass: 20000 });
    const m9 = put(f, 9, 10, 0, 0, { mass: 30000 });
    run(f, 10);
    expect(m8.mass).toBe(20000);
    expect(m9.mass).toBeCloseTo(30000 * Math.exp(-0.001 * 10), 0);
  });

  it("Re-Seed adds +5% growth each time, capped at +50%", () => {
    expect(growthBonus(0)).toBe(1);
    expect(growthBonus(1)).toBeCloseTo(1.05);
    expect(growthBonus(4)).toBeCloseTo(1.2);
    expect(growthBonus(10)).toBeCloseTo(1.5);
    expect(growthBonus(25)).toBeCloseTo(1.5);
    // and it really multiplies what you cut
    const gains: number[] = [];
    for (const stars of [0, 3]) {
      const f = field("zen");
      const p = findRow(SEED, 0, 30, cuttableBy(1));
      const m = put(f, 1, p.x, p.y, 0, { stars, mass: 25 });
      m.input.throttle = 1;
      run(f, 3);
      gains.push(m.mass - 25);
    }
    expect(gains[1] / gains[0]).toBeCloseTo(1.15, 1);
  });

  it("reaching Tier 20 triggers Re-Seed: back to Tier 1 with a star", () => {
    const f = field("zen");
    const m = put(f, 19, 40000, 0, 0, { mass: TIERS[19].unlock * 1.01 });
    f.step();
    expect(m.stars).toBe(1);
    expect(m.tier).toBe(1);
    expect(m.mass).toBe(T.START_MASS);
    expect(f.events.some((e) => e.t === "reseed")).toBe(true);
    // Back in the Backyard, where a Tier 1 deck can cut the grass.
    expect(ringAt(m.x, m.y)).toBe(0);
    expect(cuttableBy(1)(classAt(SEED, m.x, m.y))).toBe(true);
  });

  it("tierForMass follows the ladder unlocks", () => {
    for (const d of TIERS) {
      expect(tierForMass(d.unlock + 0.001)).toBe(d.tier);
      if (d.tier > 1) expect(tierForMass(d.unlock - 0.001)).toBe(d.tier - 1);
    }
    expect(massFor(5)).toBeGreaterThan(800);
    expect(maxSpeed(800, 5)).toBeGreaterThan(0);
    expect(tileMass(Grass.Lawn, 0, 1)).toBe(2 * T.GRASS_YIELD);
  });
});
