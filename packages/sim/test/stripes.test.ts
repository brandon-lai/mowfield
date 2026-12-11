import { describe, expect, it } from "vitest";
import { stripeCap, bodyWidth } from "../src/field";
import { T } from "../src/tuning";
import { stripeTone, quantDir, dirAngle } from "../src/tiles";
import { Field } from "../src/field";
import { cuttableBy, field, findRow, put, run, SEED } from "./helpers";

describe("stripe bonus", () => {
  it("builds to 1.5x on a long straight line", () => {
    const p = findRow(SEED, 0, 40, cuttableBy(1));
    const f = field("zen");
    const m = put(f, 1, p.x, p.y);
    m.input.throttle = 1;
    let peak = 1;
    run(f, 0.5);
    expect(m.stripeMult).toBeLessThan(1.15);
    run(f, 9, () => (peak = Math.max(peak, m.stripeMult)));
    expect(peak).toBeCloseTo(T.STRIPE_CAP, 5);
    expect((m.x - p.x) / bodyWidth(m.mass)).toBeGreaterThan(T.STRIPE_BUILD_BL);
  });

  it("a sharp turn resets it; a gentle curve doesn't", () => {
    for (const [turn, resets] of [[Math.PI / 2, true], [0.25, false]] as const) {
      const f = field("zen");
      const m = put(f, 1, 0, 0, 0, { stripeDist: 50 });
      m.lastCut = 1e9; // count as cutting
      f.step();
      expect(m.stripeMult).toBeCloseTo(1.5);
      m.input.angle = turn;
      m.input.throttle = 1;
      run(f, 0.6, () => (m.lastCut = f.now));
      expect(m.stripeMult < 1.2).toBe(resets);
    }
  });

  it("on the Zero-turn mower, turns don't reset it", () => {
    const f = field("zen");
    const m = put(f, 6, 1000, 0, 0, { stripeDist: 50 });
    f.step();
    m.input.angle = Math.PI; // full about-face
    m.input.throttle = 1;
    run(f, 1, () => (m.lastCut = f.now));
    expect(m.stripeMult).toBeCloseTo(1.5);
  });

  it("the Fairway mower raises the cap to 2x", () => {
    expect(stripeCap(8)).toBe(1.5);
    expect(stripeCap(9)).toBe(2);
    expect(stripeCap(10)).toBe(1.5);
    const f = field("zen");
    const m = put(f, 9, 3000, 0, 0, { stripeDist: 50 });
    f.step();
    expect(m.stripeMult).toBeCloseTo(2);
  });

  it("stripe shade comes from mow direction: back-and-forth passes give two tones", () => {
    for (const axis of [0, Math.PI / 2]) {
      const a = stripeTone(axis);
      const b = stripeTone(axis + Math.PI);
      expect(Math.abs(a - b)).toBeGreaterThan(0.6);
      // and survives the 7-bit direction quantisation stored per tile
      expect(Math.abs(stripeTone(dirAngle(quantDir(axis))) - stripeTone(dirAngle(quantDir(axis + Math.PI))))).toBeGreaterThan(0.6);
    }
    // The tiles really store opposite directions after a back-and-forth.
    const f = new Field({ seed: SEED, mode: "stripes", bounds: { w: 40, h: 40 } });
    const m = put(f, 1, -15.5, 0.5, 0);
    m.input.throttle = 1;
    run(f, 14);
    // next lane over, heading back west
    Object.assign(m, { x: 15.5, y: -2.5, sx: 15.5, sy: -2.5, heading: Math.PI, sHeading: Math.PI, angVel: 0 });
    m.input.angle = Math.PI;
    run(f, 14);
    expect(f.tiles.dir(0, 0, 0)).toBe(quantDir(0));
    expect(f.tiles.dir(0, 0, -3)).toBe(quantDir(Math.PI));
    expect(Math.abs(stripeTone(dirAngle(f.tiles.dir(0, 0, 0))) - stripeTone(dirAngle(f.tiles.dir(0, 0, -3))))).toBeGreaterThan(0.6);
  });
});
