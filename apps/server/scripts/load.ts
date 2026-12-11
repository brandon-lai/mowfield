/**
 * Headless load: N clients join one field (a party link) and mow, steering the
 * way people do: a wander, plus a sharp 90-degree turn every few seconds to
 * time input-to-response. Inputs go out only on change, at most 10 Hz, like
 * the web client. Prints one JSON summary.
 *
 *   npx -y tsx@4 scripts/load.ts <base-url> [clients=20] [seconds=600] [field]
 */
import { ClientMirror, encodeInput, encodeJoin, encodePing, wrapAngle } from "@mowfield/sim";

const base = process.argv[2] ?? "http://127.0.0.1:8800";
const N = Number(process.argv[3] ?? 20);
const SECS = Number(process.argv[4] ?? 600);
let field = process.argv[5] ?? "";
const wsBase = base.replace(/^http/, "ws");
const q = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? +s[Math.min(s.length - 1, Math.floor(s.length * p))].toFixed(1) : null;
};

interface Stat {
  gaps: number[];
  bytes: number;
  turns: number[];
  rtt: number[];
  closed: string[];
  rejoins: number;
  resumed: number;
  key: Uint8Array | null;
  mowerId: number;
  joinedAt: number;
}

/** One client for SECS seconds. A dropped socket is logged and rejoined, the way the web client does. */
async function client(i: number, stat: Stat) {
  const end = performance.now() + SECS * 1000;
  let M = new ClientMirror();
  while (performance.now() < end - 1000) {
    try {
      M = await session(i, stat, end);
    } catch (e) {
      stat.closed.push(`${Math.round(performance.now() / 1000)}s connect ${(e as Error).message}`);
    }
    if (performance.now() < end - 1000) await new Promise((r) => setTimeout(r, 1000));
  }
  return M;
}

async function session(i: number, stat: Stat, end: number) {
  const anon = `load${i.toString(36).padStart(4, "0")}${Math.random().toString(36).slice(2, 8)}`;
  const ws = new WebSocket(`${wsBase}/ws?field=${field}&p=${anon}`);
  ws.binaryType = "arraybuffer";
  const M = new ClientMirror();
  const was = stat.mowerId;
  let welcomed = false;
  let last = 0;
  let angle = Math.random() * Math.PI * 2;
  let sentA = -99;
  let sentAt = 0;
  let turn: { at: number; from: number; to: number } | null = null;
  let nextTurn = performance.now() + 3000 + Math.random() * 3000;
  ws.onmessage = (e) => {
    const now = performance.now();
    const b = e.data as ArrayBuffer;
    stat.bytes += b.byteLength;
    const before = M.snapshots;
    M.onMessage(b);
    if (M.resume) {
      stat.key = M.resume;
      M.resume = null;
    }
    if (M.welcomed && !welcomed) {
      welcomed = true;
      if (was >= 0 && M.myId === was) stat.resumed++;
      stat.mowerId = M.myId;
    }
    if (M.snapshots > before) {
      if (last) stat.gaps.push(now - last);
      last = now;
      const me = M.mowers.get(M.myId);
      const h = me?.samples.at(-1)?.h;
      if (turn && h !== undefined && Math.abs(wrapAngle(h - turn.from)) > 0.1 && Math.abs(wrapAngle(turn.to - h)) < Math.abs(wrapAngle(turn.to - turn.from))) {
        stat.turns.push(now - turn.at);
        turn = null;
      }
    }
    if (M.rtt && M.rtt !== (stat as unknown as { lastRtt?: number }).lastRtt) {
      stat.rtt.push(M.rtt);
      (stat as unknown as { lastRtt?: number }).lastRtt = M.rtt;
    }
  };
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("ws error"));
  });
  let ending = false;
  let dropped: () => void = () => {};
  const drop = new Promise<void>((r) => (dropped = r));
  ws.onclose = (e) => {
    if (!ending) stat.closed.push(`${Math.round(performance.now() / 1000)}s ${e.reason || e.code}`);
    dropped();
  };
  ws.send(encodeJoin(`Load ${i}`, 0, 1.6, "", 0, stat.key));
  if (stat.joinedAt) stat.rejoins++;
  else stat.joinedAt = performance.now();
  const iv = setInterval(() => {
    const now = performance.now();
    if (ws.readyState !== WebSocket.OPEN) return;
    const me = M.mowers.get(M.myId)?.samples.at(-1);
    if (now > nextTurn && me && !turn) {
      angle = wrapAngle(me.h + Math.PI / 2);
      turn = { at: now, from: me.h, to: angle };
      nextTurn = now + 4000 + Math.random() * 3000;
    } else if (!turn) angle = wrapAngle(angle + (Math.random() - 0.5) * 0.25);
    if (turn && now - turn.at > 3000) turn = null;
    const changed = Math.abs(wrapAngle(angle - sentA)) > 0.01;
    if ((changed && now - sentAt >= 100) || now - sentAt > 1500) {
      ws.send(encodeInput(angle, 1, 0, 0));
      sentA = angle;
      sentAt = now;
    }
  }, 100);
  const ping = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send(encodePing(performance.now())), 2000);
  M["clock"] = () => performance.now();
  await Promise.race([drop, new Promise((r) => setTimeout(r, Math.max(0, end - performance.now())))]);
  clearInterval(iv);
  clearInterval(ping);
  ending = true;
  ws.close();
  return M;
}

async function main() {
  if (!field) {
    const r = await fetch(`${base}/api/match?mode=classic`);
    field = ((await r.json()) as { field: string }).field;
  } else await fetch(`${base}/api/match?mode=classic&field=${field}`);
  console.error(`field ${field}: ${N} clients for ${SECS}s`);
  const stats: Stat[] = Array.from({ length: N }, () => ({ gaps: [], bytes: 0, turns: [], rtt: [], closed: [], rejoins: 0, resumed: 0, key: null, mowerId: -1, joinedAt: 0 }));
  const healths: unknown[] = [];
  const hv = setInterval(async () => {
    try {
      const h = (await (await fetch(`${base}/health`)).json()) as { detail: { id: string }[] };
      healths.push({ t: Math.round(performance.now() / 1000), ...(h.detail.find((d) => d.id === field) ?? { missing: h }) });
    } catch {
      /* ignore */
    }
  }, 15000);
  const t0 = performance.now();
  const mirrors = await Promise.all(stats.map((s, i) => new Promise((r) => setTimeout(r, i * 150)).then(() => client(i, s))));
  clearInterval(hv);
  const secs = (performance.now() - t0) / 1000;
  const gaps = stats.flatMap((s) => s.gaps);
  const turns = stats.flatMap((s) => s.turns);
  const rtt = stats.flatMap((s) => s.rtt);
  const bps = stats.map((s) => s.bytes / Math.max(1, (performance.now() - s.joinedAt) / 1000));
  console.log(
    JSON.stringify(
      {
        base,
        field,
        clients: N,
        seconds: Math.round(secs),
        closedEarly: stats.flatMap((s) => s.closed),
        rejoins: stats.reduce((n, s) => n + s.rejoins, 0),
        resumed: stats.reduce((n, s) => n + s.resumed, 0),
        snapshotGapMs: { p50: q(gaps, 0.5), p95: q(gaps, 0.95), p99: q(gaps, 0.99), max: q(gaps, 1), n: gaps.length },
        bytesPerSecPerClient: { p50: q(bps, 0.5), max: q(bps, 1) },
        rttMs: { p50: q(rtt, 0.5), p95: q(rtt, 0.95), max: q(rtt, 1) },
        turnResponseMs: { p50: q(turns, 0.5), p95: q(turns, 0.95), max: q(turns, 1), n: turns.length },
        players: mirrors.map((m) => m.total).slice(0, 3),
        health: healths,
      },
      null,
      1,
    ),
  );
  process.exit(0);
}
main();
