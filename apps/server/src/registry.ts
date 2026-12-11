import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env";
import { pick, report, prune, type FieldInfo, type OnlineMode, ONLINE_MODES } from "./match";
import { randomId, FIELD_RE, json } from "./guard";

/**
 * The matchmaker and field registry: one instance, in place of the Redis the
 * PRD's architecture names. The production soak showed the object is evicted
 * within seconds of going idle (it holds no sockets), which emptied the map
 * between reports, so /health listed no fields and matchmaking opened a new
 * field instead of filling the running one. The map is now one small value in
 * the object's own storage, written once per change (a join, a leave, a
 * match, or a field's one-a-minute heartbeat).
 */
export class RegistryDO extends DurableObject<Env> {
  fields = new Map<string, FieldInfo>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.get<FieldInfo[]>("fields");
      if (saved) for (const f of saved) this.fields.set(f.id, f);
    });
  }

  private save() {
    return this.ctx.storage.put("fields", [...this.fields.values()]);
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const now = Date.now();
    if (url.pathname === "/match") {
      const mode = url.searchParams.get("mode") as OnlineMode;
      if (!ONLINE_MODES.includes(mode)) return json({ error: "mode" }, 400);
      const want = url.searchParams.get("field") ?? undefined;
      if (want && (!FIELD_RE.test(want) || !want.startsWith(mode + "-"))) return json({ error: "field" }, 400);
      const m = pick(this.fields, mode, now, () => randomId(6), want);
      await this.save();
      return json(m);
    }
    if (url.pathname === "/report" && req.method === "POST") {
      const b = (await req.json()) as { id: string; mode: OnlineMode; players: number };
      if (FIELD_RE.test(b.id) && ONLINE_MODES.includes(b.mode)) {
        report(this.fields, b.id, b.mode, b.players | 0, now);
        await this.save();
      }
      return json({ ok: true });
    }
    if (url.pathname === "/list") {
      prune(this.fields, now);
      return json([...this.fields.values()].map((f) => ({ id: f.id, mode: f.mode, players: f.players, pending: f.pending.length, seenAgoMs: now - f.seen })));
    }
    return json({ error: "not found" }, 404);
  }
}
