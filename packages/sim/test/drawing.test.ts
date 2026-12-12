import { describe, expect, it } from "vitest";
import { Field } from "../src/field";
import { captureDrawing, mowedCount, renderDrawing, STRIPES_LAWN, toneOf } from "../src/drawing";
import { run, put } from "./helpers";
import { T } from "../src/tuning";

function mowLanes() {
  const { w, h } = STRIPES_LAWN;
  const f = new Field({ seed: 7, mode: "stripes", bounds: { w, h } });
  const m = put(f, 1, -30, -10, 0);
  m.input.throttle = 1;
  // Down the lawn and back: two passes in opposite directions. The first pass
  // is 22 tiles long whatever Tier 1's speed, so the turn lands on the same tiles.
  while (m.x < -8) run(f, 1 / T.TICK_HZ);
  m.input.angle = Math.PI / 2;
  run(f, 1.2);
  m.input.angle = Math.PI;
  run(f, 12);
  return { f, w, h };
}

describe("stripe drawings", () => {
  it("capture the lawn's tiles with direction and age, and back-and-forth gives both tones", () => {
    const { f, w, h } = mowLanes();
    const d = captureDrawing(f.tiles, w, h, f.now);
    expect(d.grid.length).toBe(w * h * 2);
    const n = mowedCount(d);
    expect(n).toBeGreaterThan(40);
    expect(n).toBeLessThan(w * h * 0.5);
    const tones = new Set<number>();
    let ages = 0;
    for (let i = 0; i < d.grid.length; i += 2)
      if (d.grid[i] & 0x80) {
        tones.add(toneOf(d.grid[i]));
        ages = Math.max(ages, d.grid[i + 1]);
      }
    expect([...tones].sort()).toEqual([0, 1]);
    // The first lane was mown ~13 s before the second.
    expect(ages).toBeGreaterThan(10);
    expect(ages).toBeLessThan(40);
  });

  it("render a floating lawn on the page whose stripes are lighter than the tall grass", () => {
    const { f, w, h } = mowLanes();
    const d = captureDrawing(f.tiles, w, h, f.now);
    const W = 600;
    const H = 315;
    const t0 = performance.now();
    const px = renderDrawing(d, W, H);
    const ms = performance.now() - t0;
    expect(px.length).toBe(W * H * 4);
    // A corner is page cream.
    expect([px[0], px[1], px[2]]).toEqual([243, 241, 232]);
    // Average green of mown vs. tall pixels, read back through the same mapping.
    const s = Math.min((W - 50) / w, (H - 50) / h);
    const ox = (W - w * s) / 2;
    const oy = (H - h * s) / 2;
    // The same lawn unmown: every mown tile is lighter than itself uncut.
    const bare = renderDrawing({ w, h, grid: new Uint8Array(w * h * 2) }, W, H);
    const L = (img: Uint8ClampedArray, i: number, j: number) => {
      const x = Math.round(ox + (i + 0.5) * s);
      const y = Math.round(oy + (j + 0.5) * s);
      // A 3x3 block, so blade grain doesn't decide it.
      let v = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) v += img[((y + dy) * W + x + dx) * 4] + img[((y + dy) * W + x + dx) * 4 + 1];
      return v / 9;
    };
    let pairs = 0;
    let lighter = 0;
    for (let j = 1; j < h - 1; j++)
      for (let i = 1; i < w - 1; i++) {
        if (!(d.grid[(j * w + i) * 2] & 0x80)) continue;
        pairs++;
        if (L(px, i, j) > L(bare, i, j) * 1.05) lighter++;
      }
    expect(pairs).toBeGreaterThan(20);
    expect(lighter).toBe(pairs);
    // Cheap enough to run per og:image request on a Worker (budgeted well under its CPU cap on a laptop).
    expect(ms).toBeLessThan(120);
  });

  it("the Stripes drawing mower is a Tier 3 that can mow roughly half the lawn in one round", () => {
    const { w, h } = STRIPES_LAWN;
    const f = new Field({ seed: 7, mode: "stripes", bounds: { w, h }, startMass: T.STRIPES_MASS as number });
    const m = f.spawn("p");
    expect(m.tier).toBe(3);
    // A tidy player: lanes two tiles apart, back and forth, top to bottom.
    const pts: [number, number][] = [];
    for (let k = 0; k * 2 < h - 2; k++) {
      const y = -h / 2 + 2 + k * 2;
      const [a, b] = k % 2 ? [w / 2 - 3, -w / 2 + 3] : [-w / 2 + 3, w / 2 - 3];
      pts.push([a, y], [b, y]);
    }
    let i = 0;
    m.input.throttle = 1;
    run(f, 180, () => {
      const [x, y] = pts[i % pts.length];
      if (Math.hypot(x - m.x, y - m.y) < 1.5) i++;
      m.input.angle = Math.atan2(y - m.y, x - m.x);
    });
    expect(m.mass).toBe(T.STRIPES_MASS);
    // No burst or eject to spend it on, either.
    m.input.burst = m.input.eject = true;
    run(f, 1);
    expect(m.mass).toBe(T.STRIPES_MASS);
    const share = mowedCount(captureDrawing(f.tiles, w, h, f.now)) / (w * h);
    expect(share).toBeGreaterThan(0.35);
    expect(share).toBeLessThan(0.9);
  });
});
