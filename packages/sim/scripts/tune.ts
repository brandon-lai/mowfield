// Tuning sim: how long does a scripted "average player" take to reach each tier?
// The average player is a bot brain at skill 0.6 (reaction ~0.16 s, mows lanes,
// flees threats, chases prey 60% of the time) in a classic field of 30 bots.
import { Host } from "../src/host";
import { T } from "../src/tuning";

const runs = Number(process.env.RUNS ?? 5);
const minutes = Number(process.env.MIN ?? 12);
const results: Record<number, number[]> = {};
let tickMs: number[] = [];
for (let r = 0; r < runs; r++) {
  const h = new Host({ seed: 1000 + r * 7919, mode: (process.env.MODE as any) ?? "classic", send: () => {} });
  const me = h.bots.add(1);
  me.bot = false;
  me.mass = T.START_MASS;
  me.tier = 1;
  me.bestTier = 1;
  me.name = "Average";
  const brain = h.bots.brains.get(me.id)!;
  brain.skill = 0.6;
  // Bots.step only thinks for bot-flagged mowers; drive ours by flipping the flag around think().
  const reached: Record<number, number> = {};
  let deaths = 0;
  for (let t = 0; t < minutes * 60 * T.TICK_HZ; t++) {
    me.bot = true;
    const t0 = performance.now();
    h.tick();
    tickMs.push(performance.now() - t0);
    me.bot = false;
    if (h.field.events.some((e) => e.t === "mowed" && e.id === me.id)) deaths++;
    for (let k = 2; k <= me.tier; k++) if (reached[k] === undefined) reached[k] = h.field.now;
  }
  for (const [k, v] of Object.entries(reached)) (results[+k] ??= []).push(v);
  console.log(`run ${r}: final tier ${me.tier} mass ${me.mass.toFixed(0)} best ${me.bestTier} deaths ${deaths} mowers ${h.field.mowers.size} chunks ${h.field.tiles.chunks.size}`);
}
const med = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
for (const [k, v] of Object.entries(results)) console.log(`T${k}: reached in ${v.length}/${runs} runs, median ${(med(v) / 60).toFixed(2)} min`);
tickMs.sort((a, b) => a - b);
console.log(`tick ms p50 ${tickMs[Math.floor(tickMs.length * 0.5)].toFixed(3)} p99 ${tickMs[Math.floor(tickMs.length * 0.99)].toFixed(3)}`);
