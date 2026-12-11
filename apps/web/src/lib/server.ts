import type { Mode } from "@mowfield/sim";

const DEFAULT = "https://mowfield-server.flockfield-server.workers.dev";

/** The game server's base URL: `?server=` (for local testing), then the build env, then production. */
export const SERVER: string = (() => {
  const q = new URLSearchParams(location.search).get("server");
  if (q && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(q)) return q;
  return (import.meta.env.VITE_SERVER_URL as string | undefined) || DEFAULT;
})();

const ANON_KEY = "mowfield:anon";

/** A random anonymous id kept in localStorage. No account, no IP; it only links one browser's sessions. */
export function anonId(): string {
  try {
    let a = localStorage.getItem(ANON_KEY);
    if (!a || !/^[a-z0-9]{8,32}$/.test(a)) {
      a = randomId(20);
      localStorage.setItem(ANON_KEY, a);
    }
    return a;
  } catch {
    return randomId(20);
  }
}

export function randomId(n: number) {
  const abc = "abcdefghijklmnopqrstuvwxyz0123456789";
  const b = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(b, (x) => abc[x % 36]).join("");
}

export const FIELD_RE = /^(classic|zen)-[a-z0-9]{6}$/;

/** The field id in a party link (`/?party=classic-abc123`), if any. */
export function partyFromUrl(): string | null {
  const p = new URLSearchParams(location.search).get("party");
  return p && FIELD_RE.test(p) ? p : null;
}

export function partyMode(field: string): Mode {
  return field.startsWith("zen-") ? "zen" : "classic";
}

/** The friend's mower id in a party link (`&with=31`), so the joiner spawns beside them. */
export function partyWithFromUrl(): number {
  const w = Number(new URLSearchParams(location.search).get("with"));
  return Number.isInteger(w) && w > 0 && w < 65536 ? w : 0;
}

export function partyLink(field: string, withId = 0) {
  return `${location.origin}/?party=${field}${withId ? `&with=${withId}` : ""}`;
}

async function getJson<T>(path: string, ms: number): Promise<T> {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(SERVER + path, { signal: ac.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return (await r.json()) as T;
  } finally {
    clearTimeout(t);
  }
}

/** Is the game server answering? Used for the start card's status line. */
export async function serverUp(): Promise<boolean> {
  try {
    await getJson<{ sha: string }>("/version", 4000);
    return true;
  } catch {
    return false;
  }
}

export async function matchField(mode: "classic" | "zen", want?: string | null) {
  const q = new URLSearchParams({ mode });
  if (want) q.set("field", want);
  return getJson<{ field: string; partyFull?: boolean }>(`/api/match?${q}`, 5000);
}

export function socketUrl(field: string) {
  const u = new URL(SERVER);
  u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
  u.pathname = "/ws";
  u.search = new URLSearchParams({ field, p: anonId() }).toString();
  return u.toString();
}
