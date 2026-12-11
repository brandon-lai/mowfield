import type { Mode } from "@mowfield/sim";
import { SERVER, anonId, randomId } from "./server";

/**
 * A small first-party play log for the PRD's success metrics. Each event is a
 * kind, a mode and a number, sent with a random anonymous id from
 * localStorage. No IPs, no names, no third-party analytics.
 */
type Kind = "session_start" | "session_end" | "tier" | "share" | "reseed";
interface Ev {
  k: Kind;
  m: Mode;
  v: number;
}

const FIRST_KEY = "mowfield:played";
let queue: Ev[] = [];
let session: { id: string; mode: Mode; at: number; best: number } | null = null;
let timer = 0;

function flush(beacon = false) {
  if (!queue.length || !session) return;
  const body = JSON.stringify({ anon: anonId(), session: session.id, events: queue.splice(0, 20) });
  const url = `${SERVER}/api/events`;
  try {
    // text/plain keeps it a simple request (no CORS preflight), which sendBeacon needs.
    if (beacon && navigator.sendBeacon?.(url, new Blob([body], { type: "text/plain" }))) return;
    void fetch(url, { method: "POST", body, keepalive: true, headers: { "content-type": "text/plain" } }).catch(() => {});
  } catch {
    /* metrics never break play */
  }
}

function push(e: Ev) {
  queue.push(e);
  if (queue.length >= 20) flush();
}

export const metrics = {
  start(mode: Mode) {
    if (session) this.end();
    let first = 0;
    try {
      first = localStorage.getItem(FIRST_KEY) ? 0 : 1;
      localStorage.setItem(FIRST_KEY, "1");
    } catch {
      /* private mode */
    }
    session = { id: randomId(16), mode, at: performance.now(), best: 1 };
    push({ k: "session_start", m: mode, v: first });
    flush();
    clearInterval(timer);
    timer = window.setInterval(() => flush(), 30_000);
  },
  tier(t: number) {
    if (!session || t <= session.best) return;
    session.best = t;
    push({ k: "tier", m: session.mode, v: t });
  },
  share() {
    if (session) push({ k: "share", m: session.mode, v: 1 });
    else {
      // A share from the gallery, outside play: log it under its own short session.
      session = { id: randomId(16), mode: "stripes", at: performance.now(), best: 1 };
      push({ k: "share", m: "stripes", v: 1 });
      flush();
      session = null;
    }
  },
  reseed(stars: number) {
    if (session) push({ k: "reseed", m: session.mode, v: stars });
  },
  end() {
    if (!session) return;
    push({ k: "session_end", m: session.mode, v: Math.round((performance.now() - session.at) / 1000) });
    flush(true);
    clearInterval(timer);
    session = null;
  },
};

addEventListener("pagehide", () => metrics.end());
