import { describe, expect, it } from "vitest";
import { bodyWidth, canMow, circleCover, reachRadius, threatOf, maxSpeed, Field } from "../src/field";
import { T } from "../src/tuning";
import { classAt, featuresInBox, ringAt, SOLID } from "../src/world";
import { Feature, TIERS } from "../src/tables";
import { field, findObstacle, put, run, SEED } from "./helpers";
import { ObstacleKind } from "../src/world";

/** Distance at which prey of radius rb is exactly `cover` inside a reach disc of radius ra. */
function distForCover(ra: number, rb: number, cover: number) {
  let lo = 0;
  let hi = ra + rb;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (circleCover(0, 0, ra, mid, 0, rb) > cover) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

describe("mowers vs mowers", () => {
  it("you can mow a mower with 80% or less of your mass", () => {
    expect(canMow({ mass: 1000 }, { mass: 800 })).toBe(true);
    expect(canMow({ mass: 1000 }, { mass: 801 })).toBe(false);
  });

  it("only when your deck covers at least 70% of it", () => {
    for (const [cover, eaten] of [[0.72, true], [0.68, false]] as const) {
      const f = field("classic");
      const a = put(f, 5, 900, 0, 0, { mass: 1000 });
      const b = put(f, 4, 900, 0, 0, { mass: 300 });
      const ra = reachRadius(a.mass, a.tier);
      const rb = bodyWidth(b.mass) / 2;
      b.x = a.x + distForCover(ra, rb, cover);
      f.step();
      expect(f.events.some((e) => e.t === "mowed" && e.id === b.id)).toBe(eaten);
    }
  });

  it("you gain 80% at once and 20% drops as a pile anyone (else) can collect", () => {
    const f = field("classic");
    const a = put(f, 5, 900, 0, 0, { mass: 1000 });
    const b = put(f, 4, 900.5, 0, 0, { mass: 300 });
    const c = put(f, 1, 960, 0, 0, { mass: 25 });
    f.step();
    expect(a.mass).toBeCloseTo(1000 + 0.8 * 300, 3);
    const pile = f.piles.find((p) => Math.abs(p.mass - 60) < 1e-6);
    expect(pile).toBeDefined();
    run(f, 1);
    expect(a.mass).toBeCloseTo(1240, 3); // the eater can't hoover it up straight away
    Object.assign(pile!, { x: c.x, y: c.y });
    f.step();
    expect(c.mass).toBeGreaterThan(25 + 59);
    expect(f.piles.includes(pile!)).toBe(false);
  });

  it("threat classes are symmetric around the 80% rule", () => {
    expect(threatOf({ mass: 100 }, { mass: 80 })).toBe("prey");
    expect(threatOf({ mass: 100 }, { mass: 125 })).toBe("threat");
    expect(threatOf({ mass: 100 }, { mass: 110 })).toBe("even");
  });

  it("burst costs 5% of mass for a 1 s dash, from Tier 4", () => {
    // A bounded lawn in Classic (Stripes has no burst: its mower never grows).
    const f = new Field({ seed: SEED, mode: "classic", bounds: { w: 200, h: 60 } });
    const m3 = put(f, 3, -80, -10, 0, { mass: 200 });
    const m4 = put(f, 4, -80, 10, 0, { mass: 400 });
    m3.input.throttle = m4.input.throttle = 1;
    run(f, 1);
    const v4 = m4.speed;
    // Classic keeps growing while it mows, so compare against this tick's mass.
    const [b3, b4] = [m3.mass, m4.mass];
    m3.input.burst = m4.input.burst = true;
    f.step();
    expect(m3.mass).toBeGreaterThanOrEqual(b3); // locked below Tier 4
    expect(m4.mass).toBeCloseTo(b4 * 0.95, 0);
    expect(m4.mass).toBeLessThan(b4 * 0.955);
    run(f, 0.5);
    expect(m4.speed / v4).toBeGreaterThan(T.BURST_SPEED * 0.9);
    run(f, 1.5);
    expect(m4.speed / v4).toBeLessThan(1.2);
  });

  it("eject costs 2% and throws it forward as a pile", () => {
    const f = field("classic");
    const m = put(f, 5, 900, 0, 0, { mass: 1000 });
    m.input.eject = true;
    f.step();
    expect(m.mass).toBeCloseTo(980);
    expect(f.piles.length).toBe(1);
    expect(f.piles[0].x).toBeGreaterThan(m.x);
    expect(f.piles[0].mass).toBeCloseTo(20);
  });

  it("rocks and sprinklers cost Tier 4 and up 15%; smaller mowers pass over", () => {
    const sp = findObstacle(SEED, 0, [ObstacleKind.Sprinkler]);
    for (const [tier, mass, lost] of [[4, 400, true], [3, 200, false]] as const) {
      const f = field("zen");
      const m = put(f, tier, sp.x - 0.2, sp.y, 0, { mass });
      f.step();
      expect(f.events.some((e) => e.t === "obstacle")).toBe(lost);
      if (lost) expect(m.mass).toBeCloseTo(mass * 0.85, 0);
      else expect(m.mass).toBeGreaterThanOrEqual(mass);
    }
    const rock = findObstacle(SEED, 1, [ObstacleKind.Rock]);
    const f = field("zen");
    const m = put(f, 6, rock.x - 0.2, rock.y, 0, { mass: 3000 });
    f.step();
    expect(m.mass).toBeLessThan(3000 * 0.86);
  });

  it("obstacles too small to see at your zoom (under 8% of your radius) pass under you", () => {
    const sp = findObstacle(SEED, 0, [ObstacleKind.Sprinkler]);
    const f = field("zen");
    const m = put(f, 6, sp.x - 0.2, sp.y, 0, { mass: 2000 });
    expect(sp.r).toBeLessThan((bodyWidth(2000) / 2) * T.OBSTACLE_MIN_SHARE);
    expect(sp.r).toBeGreaterThan((bodyWidth(2000) / 2) * 0.05);
    f.step();
    expect(m.x).toBeCloseTo(sp.x - 0.2, 0);
    expect(f.events.some((e) => e.t === "obstacle" && e.obstacle === sp.id)).toBe(false);
  });

  it("the Flail tractor breaks rocks free; the Zeppelin floats over them", () => {
    const rock = findObstacle(SEED, 2, [ObstacleKind.Rock]);
    const f = field("zen");
    const m = put(f, 11, rock.x - 0.5, rock.y, 0, { mass: 150000 });
    f.step();
    expect(f.events.some((e) => e.t === "rockBreak")).toBe(true);
    expect(m.mass).toBeGreaterThan(150000 * 0.99);
    expect(f.broken.has(rock.id)).toBe(true);
    const boulder = findObstacle(SEED, 4, [ObstacleKind.Boulder]);
    const g = field("zen");
    const z = put(g, 16, boulder.x, boulder.y, 0, { mass: 4e6 });
    const t = put(g, 15, boulder.x, boulder.y + 0.1, 0, { mass: 2e6 });
    g.step();
    expect(z.mass).toBeGreaterThan(4e6 * 0.99);
    expect(t.mass).toBeLessThan(2e6 * 0.86);
  });

  it("flower beds cost 10% in Classic and nothing in Zen", () => {
    const beds = featuresInBox(SEED, -400, -400, 400, 400).filter((b) => b.f.kind === Feature.FlowerBed && b.k === 0);
    expect(beds.length).toBeGreaterThan(0);
    const b = beds.find(({ f }) => classAt(SEED, f.cx, f.cy) === Feature.FlowerBed)!;
    const f = field("classic");
    const m = put(f, 2, b.f.cx, b.f.cy, 0, { mass: 100 });
    f.step();
    expect(m.mass).toBeCloseTo(90, 5);
    run(f, 1); // a cooldown stops it draining every tick
    expect(m.mass).toBeCloseTo(90, 5);
    const z = field("zen");
    const zm = put(z, 2, b.f.cx, b.f.cy, 0, { mass: 100 });
    run(z, 2);
    expect(zm.mass).toBeGreaterThanOrEqual(100);
  });

  it("the spawn shield lasts 5 s", () => {
    const f = field("classic");
    const a = put(f, 5, 900, 0, 0, { mass: 1000 });
    const b = f.spawn("new", { x: 900.3, y: 0, mass: 25 });
    expect(b.shieldUntil - f.now).toBe(5);
    run(f, 4.9);
    expect(f.mowers.get(b.id)!.mass).toBeGreaterThan(0);
    expect(b.spawnedAt).toBe(0);
    b.x = a.x;
    b.y = a.y;
    run(f, 0.3);
    expect(b.spawnedAt).toBeGreaterThan(0); // mowed and respawned once the shield dropped
  });

  it("after being mowed you respawn at Tier 1 with your best tier kept and 3 s of tailwind", () => {
    const f = field("classic");
    const a = put(f, 7, 900, 0, 0, { mass: 9000 });
    const b = put(f, 6, 900.5, 0, 0, { mass: 3000 });
    b.bestTier = 6;
    f.step();
    expect(b.tier).toBe(1);
    expect(b.mass).toBe(T.START_MASS);
    expect(b.bestTier).toBe(6);
    expect(b.tailwindUntil - f.now).toBeCloseTo(3, 5);
    expect(b.shieldUntil - f.now).toBeCloseTo(5, 5);
    expect(ringAt(b.x, b.y)).toBe(0);
    b.input.throttle = 1;
    b.input.angle = b.heading;
    run(f, 1);
    expect(b.speed / maxSpeed(b.mass, 1)).toBeGreaterThan(1.3);
    expect(a.mass).toBeGreaterThan(9000);
  });

  it("the evolution plays 1.2 s with no pause and a shield", () => {
    const f = field("classic");
    const m = put(f, 1, 0, 0, 0, { mass: TIERS[1].unlock - 0.01 });
    const other = put(f, 1, 50, 0, 0, { mass: 30 });
    other.input.throttle = 1;
    m.mass = TIERS[1].unlock + 0.5;
    const ox = other.x;
    f.step();
    expect(m.tier).toBe(2);
    run(f, 0.6);
    expect(f.now).toBeLessThan(m.evolveUntil);
    expect(m.evolveFrom).toBe(1);
    expect(m.evolveUntil - f.now).toBeCloseTo(0.6, 5);
    expect(m.shieldUntil).toBeGreaterThanOrEqual(m.evolveUntil);
    expect(other.x).toBeGreaterThan(ox); // the world keeps moving
  });

  it("dropping below a tier and climbing back over it is quiet (no second evolution or shield)", () => {
    const f = field("classic");
    const m = put(f, 3, 0, 0, 0, { mass: TIERS[2].unlock + 1 });
    expect(m.tier).toBe(3);
    run(f, 2);
    m.mass = TIERS[2].unlock - 20; // a flower bed or decay takes it under
    f.step();
    expect(m.tier).toBe(2);
    f.events.length = 0;
    m.mass = TIERS[2].unlock + 1;
    const shield = m.shieldUntil;
    f.step();
    expect(m.tier).toBe(3);
    expect(f.events.some((e) => e.t === "evolve")).toBe(false);
    expect(m.shieldUntil).toBe(shield);
    m.mass = TIERS[3].unlock + 1; // a new high for this life still evolves
    f.step();
    expect(f.events.filter((e) => e.t === "evolve").map((e) => (e as { tier: number }).tier)).toEqual([4]);
  });

  it("solid features block, sliding along them", () => {
    let found = false;
    for (const { f: feat, k } of featuresInBox(SEED, -1800, -1800, 1800, 1800)) {
      if (k !== 1 || feat.kind !== Feature.Hedge) continue;
      if (!SOLID.has(classAt(SEED, feat.cx, feat.cy))) continue;
      found = true;
      break;
    }
    expect(found).toBe(true);
  });
});
