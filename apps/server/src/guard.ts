import type { Env } from "./env";

const enc = new TextEncoder();

export function day(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

export async function sha256hex(s: string) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s)));
  let h = "";
  for (const b of d) h += b.toString(16).padStart(2, "0");
  return h;
}

/**
 * A per-day key for rate limits and report de-duplication. The address is
 * hashed with a secret salt and today's date, so keys rotate every day and the
 * raw address is never stored or logged.
 */
export async function clientKey(req: Request, env: Env, now = Date.now()) {
  const addr = req.headers.get("cf-connecting-ip") ?? "local";
  return (await sha256hex(`${env.SALT_SECRET ?? "dev-salt"}|${day(now)}|${addr}`)).slice(0, 32);
}

/** Constant-time comparison of two secrets (compares their digests). */
export async function sameSecret(a: string, b: string) {
  const [x, y] = await Promise.all([sha256hex(a), sha256hex(b)]);
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return d === 0;
}

export async function isAdmin(req: Request, env: Env) {
  const m = /^Bearer\s+(.+)$/.exec(req.headers.get("authorization") ?? "");
  if (!env.ADMIN_SECRET || !m) return false;
  return sameSecret(m[1].trim(), env.ADMIN_SECRET);
}

const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1):525\d$/;

export function allowedOrigin(origin: string | null, env: Env) {
  if (!origin) return null;
  if (origin === env.WEB_ORIGIN || LOCAL.test(origin)) return origin;
  return null;
}

export function cors(req: Request, env: Env, h: Headers = new Headers()) {
  const o = allowedOrigin(req.headers.get("origin"), env);
  if (o) {
    h.set("access-control-allow-origin", o);
    h.set("vary", "origin");
    h.set("access-control-allow-methods", "GET, POST, OPTIONS");
    h.set("access-control-allow-headers", "content-type");
    h.set("access-control-max-age", "86400");
  }
  return h;
}

export function json(data: unknown, status = 200, headers: Headers = new Headers()) {
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store");
  return new Response(JSON.stringify(data), { status, headers });
}

export const ANON_RE = /^[a-z0-9]{8,32}$/;
export const FIELD_RE = /^(classic|zen)-[a-z0-9]{6}$/;

export function randomId(n = 6) {
  const a = "abcdefghijklmnopqrstuvwxyz0123456789";
  const b = crypto.getRandomValues(new Uint8Array(n));
  let s = "";
  for (const x of b) s += a[x % 36];
  return s;
}
