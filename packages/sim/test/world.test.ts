import { describe, expect, it } from "vitest";
import { ClassCache, classAt, classAtTile, isGrass, featureCell, featureCellSize, featureDist, FEATURE_SCALE, RING_RADII, RIVER, riverDist, ringAt } from "../src/world";
import { Feature } from "../src/tables";
import { SEED } from "./helpers";

describe("world features", () => {
  it("keeps every feature inside its own cell, so none is cut off square at a cell edge", () => {
    for (let k = 0; k < 6; k++) {
      const s = 1 << k;
      const F = featureCellSize(k);
      let seen = 0;
      for (let cy = -14; cy < 14; cy++)
        for (let cx = -14; cx < 14; cx++) {
          const f = featureCell(SEED, k, cx, cy);
          if (!f) continue;
          seen++;
          // Sample the shape's outline from its spine/centre outwards; every point
          // inside the feature lies inside the cell.
          for (let i = 0; i < 36; i++) {
            const a = (i / 36) * Math.PI * 2;
            const bx = f.blob ? f.cx : f.cx + (f.x1 - f.cx) * (i % 9) / 8;
            const by = f.blob ? f.cy : f.cy + (f.y1 - f.cy) * (i % 9) / 8;
            for (let r = 0; r < F; r += s) {
              const x = bx + Math.cos(a) * r, y = by + Math.sin(a) * r;
              if (featureDist(SEED, f, x, y, s) >= 0) break;
              expect(x >= cx * F && x < (cx + 1) * F && y >= cy * F && y < (cy + 1) * F).toBe(true);
            }
          }
        }
      expect(seen).toBeGreaterThan(20);
    }
  });

  it("scales outer rings' features up with the ring, so a Frontier mesa is not a speck to the mowers there", () => {
    expect(FEATURE_SCALE[4]).toBeGreaterThan(FEATURE_SCALE[1]);
    expect(featureCellSize(4) / featureCellSize(1)).toBeGreaterThan(8);
  });

  it("runs long winding rivers across the Frontier, with dry fords a land mower can cross", () => {
    const S = 1 << RIVER.ring;
    const x0 = 18000;
    // Follow one river east for 12,000 units: it stays a single connected ribbon that meanders north and south.
    let y = -20000;
    while (riverDist(SEED, x0, y) >= 0) y += 2;
    const ys: number[] = [], fords: number[] = [];
    let wet = 0, steps = 0;
    for (let x = x0; x < x0 + 12000; x += S) {
      let best = Infinity, by = y;
      for (let dy = -3 * S; dy <= 3 * S; dy += 2) {
        const d = riverDist(SEED, x, y + dy);
        if (d < best) { best = d; by = y + dy; }
      }
      y = by; ys.push(y); steps++;
      if (best < 0) wet++;
      else fords.push(steps - 1);
    }
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(20 * S); // it winds
    expect(wet / steps).toBeGreaterThan(0.6); // mostly water
    expect(wet / steps).toBeLessThan(1); // with fords along it
    // Water is Feature.River to the sim; at a ford the whole crossing is grass.
    expect(classAt(SEED, x0, ys[0])).toBe(Feature.River);
    const i = fords[0];
    expect(i).toBeDefined();
    const fx = x0 + i * S;
    for (let yy = ys[i] - 6 * S; yy <= ys[i] + 6 * S; yy += S / 4) expect(isGrass(classAt(SEED, fx, yy))).toBe(true);
    expect(RING_RADII[RIVER.ring]).toBeLessThan(x0);
  });
});

describe("ClassCache", () => {
  it("returns exactly classAtTile for every ring, including after eviction", () => {
    const cache = new ClassCache(1234, 4);
    let n = 0;
    for (let k = 0; k < 6; k++)
      for (let i = 0; i < 400; i++) {
        const tx = ((i * 7919) % 2000) - 1000 + k * 300;
        const ty = ((i * 104729) % 2000) - 1000;
        expect(cache.at(k, tx, ty)).toBe(classAtTile(1234, k, tx, ty));
        expect(cache.at(k, tx, ty)).toBe(classAtTile(1234, k, tx, ty));
        n++;
      }
    expect(n).toBe(2400);
  });
});
