import type { Env } from "./env";
import { FIELD_RE, ANON_RE, cors, isAdmin, json } from "./guard";
import { ONLINE_MODES, type OnlineMode } from "./match";
import * as api from "./api";
import { ogImage, sharePage } from "./share";

export { FieldDO } from "./field";
export { RegistryDO } from "./registry";

const ID_RE = /^[a-z0-9]{8}$/;

function registry(env: Env) {
  return env.REGISTRY.get(env.REGISTRY.idFromName("global"));
}

async function health(env: Env) {
  const list = (await (await registry(env).fetch("https://registry/list")).json()) as { id: string }[];
  const fields = await Promise.all(
    list.slice(0, 24).map(async (f) => {
      const stub = env.FIELD.get(env.FIELD.idFromName(f.id));
      return { registry: f, ...((await (await stub.fetch(`https://field/health?field=${f.id}`)).json()) as object) };
    }),
  );
  return json({ sha: env.GIT_SHA, fields: fields.length, players: fields.reduce((a, f) => a + ((f as { players?: number }).players ?? 0), 0), detail: fields });
}

async function route(req: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
  const url = new URL(req.url);
  const p = url.pathname;
  const m = req.method;

  if (p === "/version") return json({ sha: env.GIT_SHA });
  if (p === "/health") return health(env);
  if (p === "/") return json({ name: "mowfield-server", sha: env.GIT_SHA, play: env.WEB_ORIGIN });

  if (p === "/ws") {
    const field = url.searchParams.get("field") ?? "";
    if (!FIELD_RE.test(field)) return json({ error: "field" }, 400);
    if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") return json({ error: "expected a websocket" }, 426);
    const anon = url.searchParams.get("p") ?? "";
    const u = new URL(`https://field/ws?field=${field}`);
    if (ANON_RE.test(anon)) u.searchParams.set("p", anon);
    return env.FIELD.get(env.FIELD.idFromName(field)).fetch(new Request(u, req));
  }

  if (p === "/api/match" && m === "GET") {
    const mode = url.searchParams.get("mode") as OnlineMode;
    if (!ONLINE_MODES.includes(mode)) return json({ error: "mode" }, 400);
    const q = new URLSearchParams({ mode });
    const want = url.searchParams.get("field");
    if (want) q.set("field", want);
    const r = await registry(env).fetch(`https://registry/match?${q}`);
    return json(await r.json(), r.status);
  }

  const og = /^\/og\/([a-z0-9]{8})\.png$/.exec(p);
  if (og && m === "GET") return ogImage(req, env, og[1], ctx);
  const share = /^\/g\/([a-z0-9]{8})$/.exec(p);
  if (share && m === "GET") return sharePage(req, env, share[1]);

  if (p === "/api/boards" && m === "GET") return api.boards(env, url);
  if (p === "/api/events" && m === "POST") return api.eventsPost(req, env);

  if (p === "/api/gallery") {
    if (m === "GET") return api.galleryList(env, url);
    if (m === "POST") return api.galleryPost(req, env);
  }
  const g = /^\/api\/gallery\/([a-z0-9]{8})(\/report|\/share)?$/.exec(p);
  if (g) {
    if (m === "GET" && !g[2]) return api.galleryGet(env, g[1]);
    if (m === "POST" && g[2] === "/report") return api.galleryReport(req, env, g[1]);
    if (m === "POST" && g[2] === "/share") return api.galleryShare(env, g[1]);
  }

  if (p.startsWith("/api/admin/")) {
    if (!(await isAdmin(req, env))) return json({ error: "unauthorized" }, 401, new Headers({ "www-authenticate": 'Bearer realm="mowfield-admin"' }));
    if (p === "/api/admin/summary" && m === "GET") return api.adminSummary(env, url);
    if (p === "/api/admin/gallery" && m === "GET") return api.adminReported(env);
    const a = /^\/api\/admin\/gallery\/([a-z0-9]{8})(?:\/(hide|show))?$/.exec(p);
    if (a && ID_RE.test(a[1])) {
      if (m === "POST" && a[2]) return api.adminGallery(env, a[1], a[2] as "hide" | "show");
      if (m === "DELETE" && !a[2]) return api.adminGallery(env, a[1], "delete");
    }
  }
  return json({ error: "not found" }, 404);
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const isAdminRoute = new URL(req.url).pathname.startsWith("/api/admin/");
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: isAdminRoute ? new Headers() : cors(req, env) });
    let res: Response;
    try {
      res = await route(req, env, ctx);
    } catch (e) {
      console.error("route", (e as Error).message);
      res = json({ error: "server error" }, 500);
    }
    if (res.status === 101 || isAdminRoute) return res;
    const h = new Headers(res.headers);
    cors(req, env, h);
    return new Response(res.body, { status: res.status, headers: h });
  },
} satisfies ExportedHandler<Env>;
