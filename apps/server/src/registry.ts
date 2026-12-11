import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env";
import { pick, report, prune, type FieldInfo, type OnlineMode, ONLINE_MODES } from "./match";
import { randomId, FIELD_RE, json } from "./guard";

/**
 * The matchmaker and field registry: one instance, in place of the Redis the
 * PRD's architecture names. Its state is in memory only. Fields re-report
 * every minute while they run, so a restarted registry rebuilds itself, and
 * nothing here is worth a storage write.
 */
export class RegistryDO extends DurableObject<Env> {
  fields = new Map<string, FieldInfo>();

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const now = Date.now();
    if (url.pathname === "/match") {
      const mode = url.searchParams.get("mode") as OnlineMode;
      if (!ONLINE_MODES.includes(mode)) return json({ error: "mode" }, 400);
      const want = url.searchParams.get("field") ?? undefined;
      if (want && (!FIELD_RE.test(want) || !want.startsWith(mode + "-"))) return json({ error: "field" }, 400);
      return json(pick(this.fields, mode, now, () => randomId(6), want));
    }
    if (url.pathname === "/report" && req.method === "POST") {
      const b = (await req.json()) as { id: string; mode: OnlineMode; players: number };
      if (FIELD_RE.test(b.id) && ONLINE_MODES.includes(b.mode)) report(this.fields, b.id, b.mode, b.players | 0, now);
      return json({ ok: true });
    }
    if (url.pathname === "/list") {
      prune(this.fields, now);
      return json([...this.fields.values()].map((f) => ({ id: f.id, mode: f.mode, players: f.players, pending: f.pending.length, seenAgoMs: now - f.seen })));
    }
    return json({ error: "not found" }, 404);
  }
}
