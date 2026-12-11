import { describe, expect, it } from "vitest";
import { canCut, stageFactor, stageOf, tileMass, maxSpeed } from "../src/field";
import { Grass, GRASSES, TIERS } from "../src/tables";
import { T } from "../src/tuning";
import { TileStore, quantDir } from "../src/tiles";
import { classAtTile, classAt, ringAt, RING_RADII, tileSizeAt } from "../src/world";
import { cuttableBy, field, findRow, put, run, SEED } from "./helpers";

const PRD = [
  // name, mass per tile, full regrow s, lowest tier that can cut it
  [Grass.Clover, 1, 30, 1],
  [Grass.Lawn, 2, 60, 1],
  [Grass.Tall, 6, 90, 5],
  [Grass.Wildflowers, 10, 90, 9],
  [Grass.Wheat, 25, 120, 13],
  [Grass.Giant, 80, 180, 15],
  [Grass.MoonMoss, 300, 240, 18],
] as const;

describe("grass", () => {
  it("mass per tile and full regrow time come from the grass table", () => {
    for (const [g, mass, regrow] of PRD) {
      expect(GRASSES[g].mass).toBe(mass);
      expect(GRASSES[g].regrow).toBe(regrow);
      // A mower cutting in its own era ring gets the table value (times the one global yield, see README).
      for (const d of TIERS) expect(tileMass(g, d.era, d.tier)).toBeCloseTo(mass * T.GRASS_YIELD * 1, 9);
    }
  });

  it("tile size doubles per ring, and an outer tile pays by its edge, not its area", () => {
    // Walking outward along +x crosses each ring once (rings snap to their own chunk grid), and
    // each ring's tiles are twice the size of the last one's.
    const sizes: number[] = [];
    for (let x = 0; x < RING_RADII[5] * 1.2; x += 16) {
      const s = tileSizeAt(x, 0);
      if (s !== sizes.at(-1)) sizes.push(s);
    }
    expect(sizes).toEqual([1, 2, 4, 8, 16, 32]);
    // Mass per tile scales with the tile's edge (2x per ring, not 4x for area), the choice recorded in the README.
    for (const d of TIERS)
      for (let k = 0; k < RING_RADII.length - 1; k++) expect(tileMass(Grass.Lawn, k + 1, d.tier) / tileMass(Grass.Lawn, k, d.tier)).toBeCloseTo(2, 9);
  });

  it("the lowest tier that can cut each grass", () => {
    for (const [g, , , minTier] of PRD) {
      expect(canCut(g, minTier)).toBe(true);
      if (minTier > 1) expect(canCut(g, minTier - 1)).toBe(false);
    }
  });

  it("regrowth runs in three stages and short grass gives partial mass", () => {
    for (const [g, , regrow] of PRD) {
      expect(stageOf(0, regrow)).toBe(0);
      expect(stageOf(regrow * 0.39, regrow)).toBe(0);
      expect(stageOf(regrow * 0.41, regrow)).toBe(1);
      expect(stageOf(regrow * 0.99, regrow)).toBe(1);
      expect(stageOf(regrow, regrow)).toBe(2);
      expect(stageOf(Infinity, regrow)).toBe(2);
      expect(stageFactor(regrow * 0.2, regrow)).toBe(0);
      expect(stageFactor(regrow * 0.6, regrow)).toBe(T.SHORT_MASS);
      expect(stageFactor(regrow * 1.2, regrow)).toBe(1);
    }
  });

  it("re-cutting a tile pays by stage, measured through the field", () => {
    const f = field("zen");
    const p = findRow(SEED, 0, 6, (c) => c === Grass.Lawn, 1);
    const m = put(f, 1, p.x, p.y);
    const k = ringAt(p.x, p.y);
    const tx = Math.floor(p.x);
    const ty = Math.floor(p.y);
    expect(classAtTile(SEED, k, tx, ty)).toBe(Grass.Lawn);
    const one = (tick: number) => {
      const before = m.mass;
      m.stripeMult = 1;
      f.applyStroke(m, { id: m.id, kind: 0, x0: tx + 0.5, y0: ty + 0.5, x1: tx + 0.5, y1: ty + 0.5, w: 0.5, dir: 0, tick }, false);
      return m.mass - before;
    };
    const full = tileMass(Grass.Lawn, 0, 1);
    expect(one(30)).toBeCloseTo(full); // tall
    expect(one(30 + 30 * 10)).toBe(0); // 10 s later: stubble
    expect(one(30 + 30 * 10 + 30 * 40)).toBeCloseTo(full * T.SHORT_MASS); // 40 s after that: short
    expect(one(30 + 30 * 10 + 30 * 40 + 30 * 61)).toBeCloseTo(full); // 61 s after: tall again
  });

  it("regrowth is computed from the mow time when needed, never ticked per tile", () => {
    const f = field("zen");
    let writes = 0;
    f.tiles.onWrite = () => writes++;
    const m = put(f, 1, 0, 0);
    m.input.throttle = 1;
    run(f, 2);
    const cut = writes;
    expect(cut).toBeGreaterThan(0);
    f.mowers.clear();
    run(f, 120); // two minutes with nobody mowing: no tile is touched
    expect(writes).toBe(cut);
    // Age is derived from the stored time on read.
    const s = new TileStore();
    s.mow(0, 3, 4, 100, quantDir(0));
    expect(s.age(0, 3, 4, 100)).toBe(0);
    expect(s.age(0, 3, 4, 157.3)).toBeCloseTo(57.3, 5);
    expect(s.age(0, 3, 4, 100 + 241)).toBe(Infinity);
    expect(s.age(0, 9, 9, 100)).toBe(Infinity);
  });

  it("each tile is 3 bytes and chunks are 64x64 tiles", () => {
    const s = new TileStore();
    s.mow(2, 70, -3, 5, 0);
    const c = [...s.chunks.values()][0];
    expect(c.data.length).toBe(64 * 64 * 3);
    expect([c.cx, c.cy]).toEqual([1, -1]);
  });

  it("grass type comes from seeded noise, not storage", () => {
    let same = 0;
    let diff = 0;
    for (let i = 0; i < 400; i++) {
      const x = (i % 20) * 7.3 + 40;
      const y = Math.floor(i / 20) * 7.3 + 40;
      if (classAt(SEED, x, y) === classAt(SEED, x, y)) same++;
      if (classAt(SEED, x, y) !== classAt(SEED + 1, x, y)) diff++;
    }
    expect(same).toBe(400);
    expect(diff).toBeGreaterThan(40);
  });

  it("grass you can't cut yet slows you to a crawl", () => {
    const tall = findRow(SEED, 1, 12, (c) => c === Grass.Tall, 2);
    const lawn = findRow(SEED, 1, 40, (c) => c === Grass.Lawn, 2);
    const f = field("zen");
    const mass = 290;
    const a = put(f, 4, tall.x, tall.y, 0, { mass });
    const b = put(f, 4, lawn.x, lawn.y, 0, { mass });
    a.input.throttle = b.input.throttle = 1;
    run(f, 1.5);
    expect(a.crawling).toBe(true);
    expect(b.crawling).toBe(false);
    expect(a.speed / b.speed).toBeCloseTo(T.CRAWL, 1);
    expect(b.speed).toBeCloseTo(maxSpeed(b.mass, 4), 0);
    // A Tier 5 riding mower in the same grass doesn't crawl.
    const g = field("zen");
    const c = put(g, 5, tall.x, tall.y, 0, { mass: 900 });
    c.input.throttle = 1;
    run(g, 1);
    expect(c.crawling).toBe(false);
  });

  it("uncuttable grass is not marked mowed", () => {
    const tall = findRow(SEED, 1, 4, (c) => c === Grass.Tall, 1);
    const f = field("zen");
    const m = put(f, 4, tall.x, tall.y, 0, { mass: 290 });
    const before = m.mass;
    f.applyStroke(m, { id: m.id, kind: 0, x0: tall.x, y0: tall.y, x1: tall.x + 2, y1: tall.y, w: 3, dir: 0, tick: 1 }, false);
    expect(m.mass).toBe(before);
    expect(f.tiles.ageAt(tall.x, tall.y, 1)).toBe(Infinity);
    expect(cuttableBy(4)(Grass.Tall)).toBe(false);
  });
});

describe("spawn points", () => {
  it("land on open lawn, clear of beds, paths and obstacles", async () => {
    const { spawnPoint, obstaclesInBox, isGrass } = await import("../src/world");
    let clear = 0;
    for (let n = 0; n < 200; n++) {
      const p = spawnPoint(SEED, n, 0);
      let ok = obstaclesInBox(SEED, p.x - 9, p.y - 9, p.x + 9, p.y + 9).length === 0;
      for (let k = 0; k < 24 && ok; k++) {
        const a = (k / 24) * Math.PI * 2;
        if (!isGrass(classAt(SEED, p.x + Math.cos(a) * 8, p.y + Math.sin(a) * 8))) ok = false;
      }
      if (ok) clear++;
    }
    expect(clear).toBeGreaterThanOrEqual(196);
  });
});
