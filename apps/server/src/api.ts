import { cleanName } from "@mowfield/sim";
import type { Env } from "./env";
import { ANON_RE, clientKey, day, json, randomId } from "./guard";

/** A drawing's tiles: two bytes each (direction|mowed flag, age), deflate-raw, base64. */
export const GRID_MIN = 16;
export const GRID_MAX = 128;
export const GRID_B64_MAX = 16_000;
/** Uploads per client key: per hour, and per day (the key itself rotates daily). */
export const UPLOADS_PER_HOUR = 4;
export const UPLOADS_PER_DAY = 20;
/** Distinct reports that hide a drawing until an admin looks. */
export const REPORTS_TO_HIDE = 3;
/** The default gallery tab shows drawings only once they're this old, so reports can land first. */
export const FEATURE_DELAY_MS = 15 * 60_000;
export const EVENTS_PER_BATCH = 20;
export const EVENTS_PER_DAY = 400;
const KINDS = new Set(["session_start", "session_end", "tier", "share", "reseed"]);
const MODES = new Set(["classic", "zen", "stripes"]);

function b64decode(s: string) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function inflate(bytes: Uint8Array, max: number) {
  const ds = new DecompressionStream("deflate-raw");
  const w = ds.writable.getWriter();
  w.write(bytes).catch(() => undefined);
  w.close().catch(() => undefined);
  const r = ds.readable.getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await r.read();
    if (done) break;
    n += value.length;
    if (n > max) {
      r.cancel().catch(() => undefined);
      throw new Error("too big");
    }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** Checks a drawing's shape and that its grid inflates to exactly w*h*2 bytes. */
export async function validGrid(w: number, h: number, grid: string) {
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < GRID_MIN || h < GRID_MIN || w > GRID_MAX || h > GRID_MAX) return false;
  if (typeof grid !== "string" || grid.length > GRID_B64_MAX || !/^[A-Za-z0-9+/]+=*$/.test(grid)) return false;
  try {
    const raw = await inflate(b64decode(grid), w * h * 2);
    if (raw.length !== w * h * 2) return false;
    let mowed = 0;
    for (let i = 0; i < raw.length; i += 2) if (raw[i] & 0x80) mowed++;
    return mowed > 0;
  } catch {
    return false;
  }
}

async function bump(env: Env, key: string, bucket: string, by = 1) {
  const r = await env.DB.prepare(
    `INSERT INTO rate_limit (client_key, bucket, n) VALUES (?1, ?2, ?3)
     ON CONFLICT (client_key, bucket) DO UPDATE SET n = rate_limit.n + excluded.n
     RETURNING n`,
  )
    .bind(key, bucket, by)
    .first<{ n: number }>();
  return r?.n ?? by;
}

const COLS = "id, created_at, name, w, h, grid, shares";

export async function galleryList(env: Env, url: URL) {
  const tab = url.searchParams.get("tab") === "new" ? "new" : "featured";
  const before = Number(url.searchParams.get("before")) || Date.now() + 1;
  const cutoff = tab === "new" ? before : Math.min(before, Date.now() - FEATURE_DELAY_MS);
  const { results } = await env.DB.prepare(`SELECT ${COLS} FROM gallery WHERE hidden = 0 AND created_at < ?1 ORDER BY created_at DESC LIMIT 24`)
    .bind(cutoff)
    .all();
  return json({ tab, items: results, featureDelayMs: FEATURE_DELAY_MS });
}

export async function galleryGet(env: Env, id: string) {
  const r = await env.DB.prepare(`SELECT ${COLS} FROM gallery WHERE id = ?1 AND hidden = 0`).bind(id).first();
  return r ? json(r) : json({ error: "not found" }, 404);
}

export async function galleryPost(req: Request, env: Env) {
  let b: { name?: string; w?: number; h?: number; grid?: string };
  try {
    b = await req.json();
  } catch {
    return json({ error: "bad json" }, 400);
  }
  const w = Number(b.w);
  const h = Number(b.h);
  if (!(await validGrid(w, h, String(b.grid ?? "")))) return json({ error: "bad drawing" }, 400);
  const key = await clientKey(req, env);
  const now = Date.now();
  const recent = await env.DB.prepare(`SELECT COUNT(*) AS n, SUM(CASE WHEN created_at > ?2 THEN 1 ELSE 0 END) AS hour FROM gallery WHERE client_key = ?1`)
    .bind(key, now - 3_600_000)
    .first<{ n: number; hour: number | null }>();
  if ((recent?.hour ?? 0) >= UPLOADS_PER_HOUR || (recent?.n ?? 0) >= UPLOADS_PER_DAY) return json({ error: "slow down", retryAfterS: 3600 }, 429);
  const id = randomId(8);
  const name = cleanName(String(b.name ?? ""), now & 0xffff);
  await env.DB.prepare(`INSERT INTO gallery (id, created_at, name, w, h, grid, client_key) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`)
    .bind(id, now, name, w, h, b.grid, key)
    .run();
  return json({ id, name }, 201);
}

export async function galleryReport(req: Request, env: Env, id: string) {
  const key = await clientKey(req, env);
  const ins = await env.DB.prepare(`INSERT INTO gallery_reports (drawing_id, client_key, created_at) SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM gallery WHERE id = ?1) ON CONFLICT DO NOTHING`)
    .bind(id, key, Date.now())
    .run();
  if (ins.meta.changes) {
    await env.DB.prepare(
      `UPDATE gallery SET reports = reports + 1, hidden = CASE WHEN hidden = 0 AND reports + 1 >= ?2 THEN 1 ELSE hidden END WHERE id = ?1`,
    )
      .bind(id, REPORTS_TO_HIDE)
      .run();
  }
  return json({ ok: true });
}

export async function galleryShare(env: Env, id: string) {
  await env.DB.prepare(`UPDATE gallery SET shares = shares + 1 WHERE id = ?1 AND hidden = 0`).bind(id).run();
  return json({ ok: true });
}

export async function boards(env: Env, url: URL) {
  const mode = url.searchParams.get("mode") === "zen" ? "zen" : "classic";
  const d = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get("day") ?? "") ? url.searchParams.get("day")! : day();
  const [tier, reseeds] = await env.DB.batch([
    env.DB.prepare(`SELECT name, best_tier, reseeds FROM daily_board WHERE day = ?1 AND mode = ?2 ORDER BY best_tier DESC, updated_at ASC LIMIT 10`).bind(d, mode),
    env.DB.prepare(`SELECT name, best_tier, reseeds FROM daily_board WHERE day = ?1 AND mode = ?2 AND reseeds > 0 ORDER BY reseeds DESC, updated_at ASC LIMIT 10`).bind(d, mode),
  ]);
  return json({ day: d, mode, tier: tier.results, reseeds: reseeds.results });
}

export async function eventsPost(req: Request, env: Env) {
  let b: { anon?: string; session?: string; events?: { k?: string; m?: string; v?: number }[] };
  try {
    b = JSON.parse(await req.text());
  } catch {
    return json({ error: "bad json" }, 400);
  }
  if (!ANON_RE.test(b.anon ?? "") || !ANON_RE.test(b.session ?? "") || !Array.isArray(b.events)) return json({ error: "bad batch" }, 400);
  const evs = b.events
    .slice(0, EVENTS_PER_BATCH)
    .filter((e) => KINDS.has(String(e.k)) && MODES.has(String(e.m)) && Number.isFinite(Number(e.v)))
    .map((e) => ({ k: String(e.k), m: String(e.m), v: Math.max(0, Math.min(86_400, Number(e.v))) }));
  if (!evs.length) return json({ ok: true, stored: 0 });
  const key = await clientKey(req, env);
  const d = day();
  const n = await bump(env, key, `${d}:events`, evs.length);
  if (n > EVENTS_PER_DAY) return json({ error: "slow down" }, 429);
  const now = Date.now();
  const st = env.DB.prepare(`INSERT INTO events (id, anon, session, day, ts, kind, mode, value) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`);
  await env.DB.batch(evs.map((e) => st.bind(randomId(12), b.anon, b.session, d, now, e.k, e.m, e.v)));
  // Old rate buckets are useless once the key rotates.
  if (Math.random() < 0.02) await env.DB.prepare(`DELETE FROM rate_limit WHERE bucket < ?1`).bind(d).run();
  return json({ ok: true, stored: evs.length });
}

function median(xs: number[]) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** The PRD's five success metrics over the last `days` days. Read-only. */
export async function adminSummary(env: Env, url: URL) {
  const days = Math.max(1, Math.min(60, Number(url.searchParams.get("days")) || 7));
  const since = day(Date.now() - (days - 1) * 86_400_000);
  const q = (sql: string, ...a: unknown[]) => env.DB.prepare(sql).bind(...a);
  const [ends, firsts, t5, starts, shares, visits, gal] = await env.DB.batch([
    q(`SELECT mode, value FROM events WHERE kind = 'session_end' AND day >= ?1 LIMIT 20000`, since),
    q(`SELECT COUNT(DISTINCT session) AS n FROM events WHERE kind = 'session_start' AND value = 1 AND day >= ?1`, since),
    q(
      `SELECT COUNT(DISTINCT t.session) AS n FROM events t JOIN events s ON s.session = t.session AND s.kind = 'session_start' AND s.value = 1
       WHERE t.kind = 'tier' AND t.value >= 5 AND t.day >= ?1`,
      since,
    ),
    q(`SELECT COUNT(*) AS n FROM events WHERE kind = 'session_start' AND day >= ?1`, since),
    q(`SELECT COUNT(*) AS n FROM events WHERE kind = 'share' AND day >= ?1`, since),
    q(`SELECT DISTINCT anon, day FROM events WHERE kind = 'session_start' LIMIT 100000`),
    q(`SELECT COUNT(*) AS total, SUM(CASE WHEN hidden = 1 THEN 1 ELSE 0 END) AS reported, SUM(CASE WHEN hidden = 2 THEN 1 ELSE 0 END) AS admin_hidden FROM gallery`),
  ]);
  const endRows = ends.results as { mode: string; value: number }[];
  const total = endRows.reduce((a, r) => a + r.value, 0);
  const zen = endRows.filter((r) => r.mode === "zen").reduce((a, r) => a + r.value, 0);
  // Day-N return: of players first seen at least N days ago (within the window), the share who started a session exactly N days later.
  const seen = new Map<string, Set<string>>();
  for (const v of visits.results as { anon: string; day: string }[]) {
    const set = seen.get(v.anon) ?? new Set<string>();
    set.add(v.day);
    seen.set(v.anon, set);
  }
  const ret = (n: number) => {
    const last = day(Date.now() - n * 86_400_000);
    let cohort = 0;
    let back = 0;
    for (const days of seen.values()) {
      const first = [...days].sort()[0];
      if (first < since || first > last) continue;
      cohort++;
      if (days.has(day(Date.parse(first) + n * 86_400_000))) back++;
    }
    return { cohort, rate: cohort ? back / cohort : null };
  };
  const nStarts = (starts.results[0] as { n: number }).n;
  const nFirst = (firsts.results[0] as { n: number }).n;
  return json({
    since,
    days,
    sessions: nStarts,
    medianSessionS: median(endRows.map((r) => r.value)),
    firstSessionTier5Share: nFirst ? (t5.results[0] as { n: number }).n / nFirst : null,
    day1Return: ret(1),
    day7Return: ret(7),
    zenShareOfPlayTime: total ? zen / total : null,
    sharesPer100Sessions: nStarts ? ((shares.results[0] as { n: number }).n / nStarts) * 100 : null,
    gallery: gal.results[0],
  });
}

export async function adminGallery(env: Env, id: string, action: "hide" | "show" | "delete") {
  if (action === "delete") {
    await env.DB.batch([env.DB.prepare(`DELETE FROM gallery_reports WHERE drawing_id = ?1`).bind(id), env.DB.prepare(`DELETE FROM gallery WHERE id = ?1`).bind(id)]);
    return json({ ok: true, deleted: id });
  }
  const r = await env.DB.prepare(`UPDATE gallery SET hidden = ?2 WHERE id = ?1`)
    .bind(id, action === "hide" ? 2 : 0)
    .run();
  return r.meta.changes ? json({ ok: true, id, hidden: action === "hide" }) : json({ error: "not found" }, 404);
}

export async function adminReported(env: Env) {
  const { results } = await env.DB.prepare(`SELECT id, created_at, name, reports, hidden FROM gallery WHERE reports > 0 OR hidden > 0 ORDER BY created_at DESC LIMIT 100`).all();
  return json({ items: results });
}
