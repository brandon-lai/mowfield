import { describe, expect, it } from "vitest";
import { bodyWidth, canCut, deckWidth, maxSpeed, speedBL, turnRate, Field, reachRadius } from "../src/field";
import { Grass, TIERS } from "../src/tables";
import { T } from "../src/tuning";
import { CHUNK, classAtTile, featuresInBox, isGrass, ringAt, SOLID, classAt, ObstacleKind } from "../src/world";
import { Feature } from "../src/tables";
import { field, findObstacle, massFor, put, run, SEED } from "./helpers";

const flat = (w = 400, h = 400) => new Field({ seed: SEED, mode: "stripes", bounds: { w, h } });

describe("each tier's 'what changes'", () => {
  it("T1 Push reel: tightest turning circle in the game", () => {
    const radius = (t: number) => maxSpeed(massFor(t, 0.5), t) / turnRate(t);
    for (let t = 2; t <= 20; t++) expect(radius(1)).toBeLessThan(radius(t));
  });

  it("T2 Corded: a cord trails behind", () => {
    const f = flat();
    const m = put(f, 2, -100, 0, 0, { mass: 60 });
    m.input.throttle = 1;
    run(f, 3);
    expect(m.cord.length).toBeGreaterThanOrEqual(8);
    for (let i = 0; i < m.cord.length; i += 2) expect(m.cord[i]).toBeLessThanOrEqual(m.x);
    const len = Math.hypot(m.cord[0] - m.cord[m.cord.length - 2], m.cord[1] - m.cord[m.cord.length - 1]);
    expect(len / bodyWidth(m.mass)).toBeLessThanOrEqual(T.CORD_LENGTH_BL + 1);
    const g = flat();
    const n = put(g, 1, -100, 0, 0);
    n.input.throttle = 1;
    run(g, 3);
    expect(n.cord.length).toBe(0);
  });

  it("T3 Gas push: a speed bump on top of the evolution bump", () => {
    const f = flat();
    const m3 = put(f, 3, 0, 0, 0, { mass: 200 });
    m3.input.throttle = 1;
    run(f, 2);
    expect(m3.speed / (bodyWidth(200) * speedBL(200, 3))).toBeCloseTo(T.GAS_PUSH_SPEED, 2);
  });

  it("T4 Self-propelled: unlocks throttle burst", () => {
    for (const [t, mass, ok] of [[3, 250, false], [4, 400, true]] as const) {
      const f = new Field({ seed: SEED, mode: "classic", bounds: { w: 400, h: 400 } });
      const m = put(f, t, 0, 0, 0, { mass });
      m.input.burst = true;
      f.step();
      expect(f.events.some((e) => e.t === "burst")).toBe(ok);
    }
  });

  it("T5 Riding: can cut tall grass", () => {
    expect(canCut(Grass.Tall, 4)).toBe(false);
    expect(canCut(Grass.Tall, 5)).toBe(true);
  });

  it("T6 Zero-turn: spins in place", () => {
    const f = flat();
    const m = put(f, 6, 0, 0, 0, { mass: 3000 });
    m.input.throttle = 1;
    run(f, 1);
    const x = m.x;
    const y = m.y;
    m.input.angle = Math.PI;
    run(f, 0.3);
    const zeroMove = Math.hypot(m.x - x, m.y - y);
    expect(zeroMove / bodyWidth(m.mass)).toBeLessThan(0.3);
    expect(Math.abs(m.heading)).toBeGreaterThan(1.2);
    // A Tier 5 riding mower swings a wide arc instead.
    const g = flat();
    const r = put(g, 5, 0, 0, 0, { mass: 1500 });
    r.input.throttle = 1;
    run(g, 1);
    const rx = r.x;
    const ry = r.y;
    r.input.angle = Math.PI;
    run(g, 0.3);
    expect(Math.hypot(r.x - rx, r.y - ry) / bodyWidth(r.mass)).toBeGreaterThan((zeroMove / bodyWidth(m.mass)) * 2);
  });

  it("T7 Bagger: pulls in clippings piles from twice the range", () => {
    for (const [mass, tier, got] of [[5100, 7, true], [4990, 6, false]] as const) {
      const f = flat(1000, 1000);
      const m = put(f, tier, 0, 0, 0, { mass });
      const r = reachRadius(mass, tier);
      f.dropPile(r * 1.6, 0, 50, 0, 0, -1);
      f.step();
      expect(f.piles.length === 0).toBe(got);
    }
  });

  it("T8 Robot: holds a straight line when you let go", () => {
    const f = flat(4000, 4000);
    const m = put(f, 8, 0, 0, 0.3, { mass: 15000 });
    m.input.throttle = 1;
    run(f, 1);
    m.input.throttle = 0;
    m.input.angle = 2.5; // a stale aim is ignored while cruising
    const h = m.heading;
    run(f, 2);
    expect(m.heading).toBeCloseTo(h, 5);
    expect(m.speed).toBeGreaterThan(maxSpeed(m.mass, 8) * 0.9);
    const g = flat(4000, 4000);
    const n = put(g, 7, 0, 0, 0.3, { mass: 9000 });
    n.input.throttle = 1;
    run(g, 1);
    n.input.throttle = 0;
    run(g, 2);
    expect(n.speed).toBeLessThan(maxSpeed(n.mass, 7) * 0.05);
  });

  it("T9 Fairway: stripe cap rises to 2x (see stripes.test.ts)", () => {
    const f = flat();
    const m = put(f, 9, 0, 0, 0, { mass: 30000, stripeDist: 99 });
    f.step();
    expect(m.stripeMult).toBeCloseTo(2);
  });

  it("T10 Striper: its own stripes are speed lanes (for it only)", () => {
    const f = flat(6000, 6000);
    const a = put(f, 10, -2000, 0, 0, { mass: 60000 });
    const b = put(f, 10, -2000, 400, 0, { mass: 60000 });
    for (const m of [a, b]) {
      m.input.throttle = 1;
      f.lanes.push({ owner: a.id, x0: m.x - 50, y0: m.y, x1: m.x + 3000, y1: m.y, w: deckWidth(10), born: -10, until: 1e9 });
    }
    run(f, 1.5);
    expect(a.speed / b.speed).toBeCloseTo(T.STRIPER_LANE, 1);
    // and it lays them down as it mows
    expect(f.lanes.filter((l) => l.owner === a.id).length).toBeGreaterThan(2);
  });

  it("T11 Flail: breaks rocks with no mass penalty (see mowers.test.ts)", () => {
    const rock = findObstacle(SEED, 2, [ObstacleKind.Rock]);
    const f = field("zen");
    const m = put(f, 11, rock.x, rock.y, 0, { mass: 150000 });
    f.step();
    expect(f.broken.has(rock.id)).toBe(true);
    expect(m.mass).toBeGreaterThanOrEqual(150000 * 0.999);
  });

  it("T12 Disc: hay rows slow mowers behind it", () => {
    const f = flat(8000, 8000);
    const d = put(f, 12, -3000, 0, 0, { mass: 250000 });
    d.input.throttle = 1;
    run(f, 2);
    expect(f.hay.length).toBeGreaterThan(3);
    const behind = put(f, 9, -3000 + 10, 0, 0, { mass: 30000 });
    const clear = put(f, 9, -3000 + 10, 900, 0, { mass: 30000 });
    behind.input.throttle = clear.input.throttle = 1;
    d.input.throttle = 0;
    run(f, 1);
    expect(behind.speed / clear.speed).toBeCloseTo(T.HAY_SLOW, 1);
  });

  it("T13 Combine: cuts wheat, and its header pulls small mowers in", () => {
    expect(canCut(Grass.Wheat, 12)).toBe(false);
    expect(canCut(Grass.Wheat, 13)).toBe(true);
    const f = new Field({ seed: SEED, mode: "classic", bounds: { w: 8000, h: 8000 } });
    const c = put(f, 13, 0, 0, 0, { mass: 500000 });
    const ra = reachRadius(c.mass, 13);
    const small = put(f, 3, ra * 2.2, ra * 0.3, 0, { mass: 200 });
    const x0 = small.x;
    const y0 = small.y;
    run(f, 1);
    const hx = c.x + ra;
    expect(Math.hypot(small.x - hx, small.y - c.y)).toBeLessThan(Math.hypot(x0 - hx, y0 - c.y) - 0.5);
  });

  it("T14 Grain cart: the towed cart also mows (two-part body)", () => {
    const f = flat(8000, 8000);
    const m = put(f, 14, -2000, 0, 0, { mass: 1e6 });
    m.input.throttle = 1;
    run(f, 1);
    expect(m.cars.length).toBe(1);
    const own = () => f.strokes.filter((s) => s.id === m.id);
    let pairs = 0;
    run(f, 0.5, () => own().length === 2 && pairs++);
    expect(pairs).toBeGreaterThan(2);
    const cart = m.cars[0];
    expect(Math.hypot(cart.x - m.x, cart.y - m.y)).toBeCloseTo(T.CART_GAP_BL * bodyWidth(m.mass), 0);
  });

  it("T15 Land train: a chain of decks that moves like a snake", () => {
    const f = flat(20000, 20000);
    const m = put(f, 15, -5000, 0, 0, { mass: 2e6 });
    m.input.throttle = 1;
    run(f, 4);
    m.input.angle = Math.PI / 2;
    run(f, 1.2);
    expect(m.cars.length).toBe(T.TRAIN_CARS);
    // Each car trails the one ahead at the link length, and the tail still points the old way.
    const gap = T.TRAIN_GAP_BL * bodyWidth(m.mass);
    let hx = m.x;
    let hy = m.y;
    for (const c of m.cars) {
      expect(Math.hypot(hx - c.x, hy - c.y)).toBeLessThanOrEqual(gap + 0.2);
      hx = c.x;
      hy = c.y;
    }
    const tail = m.cars[m.cars.length - 1];
    expect(Math.abs(m.heading - tail.heading)).toBeGreaterThan(0.5);
  });

  it("T16 Zeppelin: floats over hedges and rocks", () => {
    // A solid cell in the Frontier (mesa or river) blocks a land train but not a zeppelin.
    let spot: { x: number; y: number } | null = null;
    for (const { f: ft, k } of featuresInBox(SEED, -16000, -16000, 16000, 16000)) {
      if (k === 4 && SOLID.has(ft.kind) && SOLID.has(classAt(SEED, ft.cx, ft.cy)) && ringAt(ft.cx, ft.cy) === 4) {
        spot = { x: ft.cx, y: ft.cy };
        break;
      }
    }
    expect(spot).not.toBeNull();
    const f = field("zen");
    const z = put(f, 16, spot!.x, spot!.y, 0, { mass: 4e6 });
    z.input.throttle = 1;
    run(f, 1);
    expect(z.x - spot!.x).toBeGreaterThan(1);
    const g = field("zen");
    const t = put(g, 15, spot!.x, spot!.y, 0, { mass: 2e6 });
    t.input.throttle = 1;
    run(g, 1);
    expect(t.x - spot!.x).toBeLessThan(1);
  });

  it("T17 Terraformer: slam mows a whole chunk at once", () => {
    const x = 16000;
    const y = 0;
    expect(ringAt(x, y)).toBe(4);
    const f = field("zen");
    const m = put(f, 17, x, y, 0, { mass: 7e6 });
    m.input.burst = true;
    f.step();
    expect(f.events.some((e) => e.t === "slam")).toBe(true);
    const s = 16;
    const cx = Math.floor(x / (CHUNK * s));
    const cy = Math.floor(y / (CHUNK * s));
    let cuttable = 0;
    let mowed = 0;
    for (let ty = cy * CHUNK; ty < (cy + 1) * CHUNK; ty++)
      for (let tx = cx * CHUNK; tx < (cx + 1) * CHUNK; tx++) {
        const cls = classAtTile(SEED, 4, tx, ty);
        if (!isGrass(cls) || !canCut(cls, 17)) continue;
        cuttable++;
        if (f.tiles.age(4, tx, ty, f.now) < 1) mowed++;
      }
    expect(cuttable).toBeGreaterThan(1000);
    expect(mowed).toBe(cuttable);
    // a cooldown, not a burst
    m.input.burst = true;
    f.step();
    expect(f.events.some((e) => e.t === "slam")).toBe(false);
  });

  it("T18 Orbital: mows with a beam from above (floats, huge deck)", () => {
    expect(deckWidth(18)).toBe(90 * 32);
    expect(canCut(Grass.MoonMoss, 18)).toBe(true);
    expect(canCut(Grass.MoonMoss, 17)).toBe(false);
  });

  it("T19 Moon barber: cuts a crater ring in one pass", () => {
    const x = 40000;
    const f = field("zen");
    const m = put(f, 19, x, 0, 0, { mass: 3e7 });
    let ring: import("../src/field").Stroke | undefined;
    run(f, 0.2, () => (ring ??= f.strokes.find((s) => s.kind === 1 && s.id === m.id)));
    expect(ring).toBeDefined();
    const R = ring!.y1;
    const r = ring!.x1;
    expect(r / R).toBeCloseTo(T.CRATER_INNER);
    const s = 32;
    const at = (d: number, a: number) => f.tiles.ageAt(x + Math.cos(a) * d, Math.sin(a) * d, f.now);
    let inRing = 0;
    let centre = 0;
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const cls = classAt(SEED, x + Math.cos(a) * (r + R) / 2, Math.sin(a) * (r + R) / 2);
      if (isGrass(cls) && canCut(cls, 19)) inRing += at((r + R) / 2, a) < 1 ? 1 : 0;
      else inRing++;
      if (at(r * 0.5, a) < 1) centre++;
    }
    expect(inRing).toBe(24);
    expect(centre).toBeLessThan(24); // the middle is only cut where the deck passes, not by the ring
    expect(s).toBe(32);
    let rings = 0;
    run(f, T.CRATER_EVERY * 2 + 0.2, () => (rings += f.strokes.filter((st) => st.kind === 1).length));
    expect(rings).toBe(2);
  });

  it("T20 Planet barber: reaching it triggers Re-Seed", () => {
    const f = field("zen");
    const m = put(f, 19, 40000, 0, 0, { mass: TIERS[19].unlock * 1.01 });
    f.step();
    expect(m.stars).toBe(1);
    expect(m.tier).toBe(1);
  });

  it("an evolution is announced to everyone", () => {
    const f = field("zen");
    const m = put(f, 1, 0, 0, 0, { mass: 41 });
    m.tier = 1;
    f.step();
    expect(f.events.find((e) => e.t === "evolve")).toMatchObject({ id: m.id, tier: 2, from: 1 });
    expect(Feature.FlowerBed).toBe(8);
  });
});
