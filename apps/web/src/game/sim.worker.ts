/// <reference lib="webworker" />
import { Host, type Mode } from "@mowfield/sim";

// Phase 1 runs the authoritative simulation here, off the main thread, through
// the same Host class the game server runs; the page talks to it in the same
// binary protocol it would use over a WebSocket.

type Start = { t: "start"; seed: number; mode: Mode; bounds?: { w: number; h: number } | null; botMin?: number; maxBotTier?: number; startMass?: number; demo?: boolean; warm?: number };
type Msg = Start | { t: "msg"; data: ArrayBuffer } | { t: "stop" } | { t: "pause"; paused: boolean } | { t: "health" } | { t: "debug"; mass?: number; x?: number; y?: number; crowd?: number };

const scope = self as unknown as DedicatedWorkerGlobalScope;
let host: Host | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let next = 0;
let paused = false;
let demo = false;
let warm = 0;
const CID = 1;

/**
 * Start-screen autopilot: the visitor's own mower mows back-and-forth stripes
 * across the little demo lawn, lane by lane, turning at each end.
 */
function autopilot() {
  if (!host) return;
  const s = host.sessions.get(CID);
  const b = host.field.bounds;
  const m = s && host.field.mowers.get(s.mowerId);
  if (!m || !b) return;
  const st = (m as unknown as { demo?: { lane: number; dir: number; placed: boolean } }).demo ?? { lane: 0, dir: 1, placed: false };
  (m as unknown as { demo: typeof st }).demo = st;
  const lanes = Math.max(1, Math.floor(b.h - 3));
  // Lanes sit on tile centres one deck apart, so back-and-forth passes lie side by side in two tones.
  const laneY = (i: number) => Math.floor(-b.h / 2) + 2.5 + (((i % lanes) + lanes) % lanes);
  const edge = b.w / 2 - 1.8;
  if (!st.placed) {
    // Start at the head of the first lane, so the warm-up lays down straight stripes.
    m.x = -edge;
    m.y = laneY(0);
    m.heading = 0;
    // Move the stroke anchor too, or the teleport would mow a diagonal trail.
    m.sx = m.x;
    m.sy = m.y;
    m.sHeading = 0;
    st.placed = true;
  }
  if ((st.dir > 0 && m.x > edge) || (st.dir < 0 && m.x < -edge)) {
    st.dir = -st.dir;
    st.lane = (st.lane + 1) % lanes;
  }
  const dy = laneY(st.lane) - m.y;
  m.input.angle = Math.atan2(Math.max(-1.2, Math.min(1.2, dy * 2.2)), st.dir);
  m.input.throttle = 1;
}

function step() {
  if (demo) autopilot();
  host!.tick();
}

function loop() {
  if (!host) return;
  const dt = 1000 / 30;
  const now = performance.now();
  if (paused) {
    next = now + dt;
  } else {
    let n = 0;
    // Catch up after a stall, but never more than a few ticks at once.
    while (now >= next && n < 5) {
      step();
      next += dt;
      n++;
    }
    if (now - next > 250) next = now;
  }
  timer = setTimeout(loop, Math.max(0, next - performance.now()));
}

scope.onmessage = (e: MessageEvent<Msg>) => {
  const m = e.data;
  if (m.t === "start") {
    if (timer) clearTimeout(timer);
    host = new Host({
      seed: m.seed,
      mode: m.mode,
      bounds: m.bounds ?? null,
      botMin: m.botMin,
      maxBotTier: m.maxBotTier,
      startMass: m.startMass,
      // Solo stars never leave this browser, so the token is the plain count.
      verifyToken: (tok) => (/^solo\.\d{1,2}$/.test(tok) ? Number(tok.slice(5)) : 0),
      signToken: (stars) => `solo.${Math.min(99, stars)}`,
      send: (_cid, data) => {
        const copy = data.slice().buffer;
        scope.postMessage(copy, [copy]);
      },
    });
    demo = !!m.demo;
    warm = m.warm ?? 0;
    next = performance.now();
    loop();
  } else if (m.t === "msg") {
    if (!host) return;
    const type = new Uint8Array(m.data)[0];
    // The demo mower drives itself; the page's steering is ignored.
    if (demo && type === 2) return;
    host.onMessage(CID, m.data);
    if (type === 1 && warm > 0) {
      // Pre-mow a few stripes so the first frame already shows the pattern.
      const send = host.o.send;
      host.o.send = () => {};
      for (let i = 0; i < warm * 30; i++) step();
      host.o.send = send;
      const s = host.sessions.get(CID);
      s?.chunks.clear();
      s?.known.clear();
      warm = 0;
    }
  } else if (m.t === "pause") {
    paused = m.paused;
  } else if (m.t === "debug") {
    // Dev builds only: jump my mower's mass or position for captures and tests.
    if (!import.meta.env.DEV || !host) return;
    const s = host.sessions.get(CID);
    const me = s && host.field.mowers.get(s.mowerId);
    if (!me) return;
    if (m.mass) me.mass = m.mass;
    if (m.x !== undefined && m.y !== undefined) {
      me.x = me.sx = m.x;
      me.y = me.sy = m.y;
    }
    if (m.crowd) {
      // Pull every bot into view around me at a comparable size (frame-time runs).
      let i = 0;
      for (const b of host.field.mowers.values()) {
        if (!b.bot) continue;
        const a = (i * 2.399) % (Math.PI * 2), r = m.crowd * (0.35 + 0.6 * ((i * 0.618) % 1));
        b.x = b.sx = me.x + Math.cos(a) * r;
        b.y = b.sy = me.y + Math.sin(a) * r;
        b.mass = me.mass * (0.15 + 0.5 * ((i * 0.37) % 1));
        i++;
      }
    }
  } else if (m.t === "health") {
    scope.postMessage({ health: host?.health() ?? null });
  } else if (m.t === "stop") {
    if (timer) clearTimeout(timer);
    timer = null;
    host = null;
  }
};
