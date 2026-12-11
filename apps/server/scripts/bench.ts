/**
 * Server tick budget: one field's Host with N real sessions (bots stop filling
 * at 30, so 80 players means no bots), steering the way load.ts does, masses
 * spread across the ladder so decks, strokes and views are mixed. Times every
 * host.tick() (simulation plus 20 Hz snapshot encoding for every client).
 *
 *   npx -y tsx@4 scripts/bench.ts [players=80] [seconds=60]
 */
import { Host, T, encodeInput, encodeJoin } from "@mowfield/sim";

async function main() {
  const N = Number(process.argv[2] ?? 80);
  const SECS = Number(process.argv[3] ?? 60);
  let bytes = 0;
  const host = new Host({ seed: 7, mode: "classic", send: (_c, b) => (bytes += b.byteLength), onEvent: () => undefined });
  for (let c = 1; c <= N; c++) host.onMessage(c, encodeJoin(`Bench ${c}`, 0, 1.6, ""));
  // A spread of sizes: most small, a few big, like a busy field after a while.
  let i = 0;
  for (const s of host.sessions.values()) {
    const m = host.field.mowers.get(s.mowerId);
    if (m) m.mass = 20 * Math.pow(1.6, (i++ * 7) % 18);
  }
  const angle = new Map<number, number>();
  const times: number[] = [];
  const ticks = SECS * T.TICK_HZ;
  for (let t = 0; t < ticks; t++) {
    if (t % 3 === 0) {
      for (const c of host.sessions.keys()) {
        const a = (angle.get(c) ?? Math.random() * 6.28) + (Math.random() - 0.5) * 0.6 + (Math.random() < 0.01 ? 1.57 : 0);
        angle.set(c, a);
        host.onMessage(c, encodeInput(a, 1, 0, 0));
      }
    }
    const t0 = performance.now();
    host.tick();
    times.push(performance.now() - t0);
  }
  const s = [...times].sort((a, b) => a - b);
  const q = (p: number) => +s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(2);
  console.log(
    JSON.stringify({
      players: host.players,
      mowers: host.field.mowers.size,
      ticks,
      tickMs: { p50: q(0.5), p95: q(0.95), p99: q(0.99), max: q(1) },
      budgetMs: +(1000 / T.TICK_HZ).toFixed(1),
      bytesPerClientPerSec: Math.round(bytes / N / SECS),
      node: process.version,
    }),
  );
}
main();
