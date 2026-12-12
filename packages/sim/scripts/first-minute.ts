// The first minute at Tier 1: how fast a new player moves, how much lawn they
// mow by 15, 30 and 60 s, and when Tier 2 (the first evolution) arrives.
// Same scripted average player as tune.ts (a bot brain at skill 0.6), seeded,
// in a field of 30 bots. Solo Classic, solo Zen, and a party of two (the
// friend spawns beside you, as a party link does) in each mode.
//   RUNS=9 npx tsx packages/sim/scripts/first-minute.ts
import { Host } from "../src/host";
import { maxSpeed, type Mower } from "../src/field";
import { T } from "../src/tuning";
import { spawnNear } from "../src/world";
import type { Mode } from "../src/tables";

const runs = Number(process.env.RUNS ?? 9);
const SECONDS = Number(process.env.SECONDS ?? 60);
const MARKS = [15, 30, 60];

interface Out {
  dist15: number;
  area: Record<number, number>;
  t2: number;
  t3: number;
  deaths: number;
}

function average(h: Host, me: Mower) {
  me.bot = false;
  me.mass = T.START_MASS;
  me.tier = me.bestTier = me.lifeTier = 1;
  h.bots.brains.get(me.id)!.skill = 0.6;
  return me;
}

function play(mode: Mode, seed: number, party: boolean): Out[] {
  const h = new Host({ seed, mode, send: () => {} });
  const team = [average(h, h.bots.add(1))];
  if (party) {
    const friend = average(h, h.bots.add(1));
    const p = spawnNear(h.field.seed, 0, team[0].x, team[0].y, T.PARTY_SPAWN_DIST + 0.2 * Math.sqrt(T.START_MASS));
    if (p) {
      friend.x = friend.sx = p.x;
      friend.y = friend.sy = p.y;
      h.bots.brains.get(friend.id)!.legStart = { x: p.x, y: p.y };
    }
    team.push(friend);
  }
  for (const m of team) m.shieldUntil = h.field.now + T.SHIELD_TIME;
  const out: Out[] = team.map(() => ({ dist15: 0, area: {}, t2: NaN, t3: NaN, deaths: 0 }));
  const last = team.map((m) => ({ x: m.x, y: m.y }));
  for (let t = 1; t <= SECONDS * T.TICK_HZ; t++) {
    for (const m of team) m.bot = true;
    h.tick();
    for (const m of team) m.bot = false;
    const now = h.field.now;
    team.forEach((m, i) => {
      const o = out[i];
      if (h.field.events.some((e) => e.t === "mowed" && e.id === m.id)) o.deaths++;
      else if (now <= 15) o.dist15 += Math.hypot(m.x - last[i].x, m.y - last[i].y);
      last[i] = { x: m.x, y: m.y };
      if (m.tier >= 2 && isNaN(o.t2)) o.t2 = now;
      if (m.tier >= 3 && isNaN(o.t3)) o.t3 = now;
      if (t % T.TICK_HZ === 0 && MARKS.includes(t / T.TICK_HZ)) o.area[t / T.TICK_HZ] = m.tilesCut;
    });
  }
  return out;
}

const med = (a: number[]) => {
  const s = a.filter((x) => !isNaN(x)).sort((x, y) => x - y);
  return s.length ? s[Math.floor(s.length / 2)] : NaN;
};
const f1 = (x: number) => (isNaN(x) ? "  -  " : x.toFixed(1).padStart(5));
const f0 = (x: number) => (isNaN(x) ? "  - " : x.toFixed(0).padStart(4));

console.log(`SPEED_BL0 ${T.SPEED_BL0}  T1 top speed at spawn ${maxSpeed(T.START_MASS, 1).toFixed(2)} tiles/s, at the end of Tier 1 ${maxSpeed(39.99, 1).toFixed(2)}, Tier 2 start ${maxSpeed(40, 2).toFixed(2)}`);
console.log(`median of ${runs} seeds, ${SECONDS} s each. speed = mean ground speed over the first 15 s (tiles/s); area = tiles mowed`);
console.log("case             speed  area15 area30 area60   T2 s   T3 s  deaths  (party: per player; both = the two together)");
for (const mode of ["classic", "zen"] as Mode[])
  for (const party of [false, true]) {
    const all: Out[][] = [];
    for (let r = 0; r < runs; r++) all.push(play(mode, 1000 + r * 7919, party));
    const each = all.flat();
    const row = (label: string, xs: Out[], both = false) =>
      console.log(
        `${label.padEnd(16)} ${both ? "     " : f1(med(xs.map((o) => o.dist15 / 15)))}  ${MARKS.map((k) => f0(med(both ? all.map((g) => g.reduce((s, o) => s + o.area[k], 0)) : xs.map((o) => o.area[k])))).join("   ")}  ${both ? "      " : f1(med(xs.map((o) => o.t2)))}  ${both ? "     " : f1(med(xs.map((o) => o.t3)))}  ${xs.reduce((s, o) => s + o.deaths, 0)}/${xs.length}`,
      );
    row(`${party ? "party" : "solo"} ${mode}`, each);
    if (party) row(`party ${mode} both`, each, true);
  }
