import { renderDrawing, type Drawing } from "@mowfield/sim";
import type { Env } from "./env";

/** og:image size for one drawing. Half of 1200x630 keeps the render inside the free plan's CPU budget (measured 2.5-8.5 ms). */
export const OG_W = 600;
export const OG_H = 315;
const OG_CACHE_S = 3600;

type Row = { id: string; name: string; w: number; h: number; grid: string; created_at: number };

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

async function row(env: Env, id: string) {
  return env.DB.prepare(`SELECT id, name, w, h, grid, created_at FROM gallery WHERE id = ?1 AND hidden = 0`).bind(id).first<Row>();
}

export async function rowDrawing(r: Row): Promise<Drawing | null> {
  const bin = atob(r.grid);
  const z = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) z[i] = bin.charCodeAt(i);
  const grid = await pipe(z, new DecompressionStream("deflate-raw"));
  return grid.length === r.w * r.h * 2 ? { w: r.w, h: r.h, grid } : null;
}

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(b: Uint8Array) {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array) {
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** A plain RGB PNG: filter 0 rows, zlib through the platform's CompressionStream. */
export async function encodePng(rgba: Uint8ClampedArray, w: number, h: number) {
  const raw = new Uint8Array(h * (w * 3 + 1));
  for (let y = 0, o = 0; y < h; y++) {
    raw[o++] = 0;
    for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
      raw[o++] = rgba[i];
      raw[o++] = rgba[i + 1];
      raw[o++] = rgba[i + 2];
    }
  }
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, w);
  v.setUint32(4, h);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", await pipe(raw, new CompressionStream("deflate"))), chunk("IEND", new Uint8Array())];
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) out.set(p, o), (o += p.length);
  return out;
}

export async function ogImage(req: Request, env: Env, id: string, ctx?: ExecutionContext) {
  const cache = (globalThis as { caches?: { default?: Cache } }).caches?.default;
  const key = new Request(new URL(req.url).toString(), { method: "GET" });
  const hit = await cache?.match(key);
  if (hit) return hit;
  const r = await row(env, id);
  const d = r && (await rowDrawing(r));
  if (!d) return new Response("not found", { status: 404, headers: { "content-type": "text/plain" } });
  const png = await encodePng(renderDrawing(d, OG_W, OG_H, {}), OG_W, OG_H);
  const res = new Response(png, { headers: { "content-type": "image/png", "cache-control": `public, max-age=${OG_CACHE_S}` } });
  if (cache) {
    const put = cache.put(key, res.clone());
    if (ctx) ctx.waitUntil(put);
    else await put;
  }
  return res;
}

function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/**
 * The share page: the web app's own index.html with this drawing's og tags, so a pasted /g/:id link
 * unfurls with the drawing. Vercel rewrites /g/:id here; the SPA then renders the page itself.
 */
export async function sharePage(req: Request, env: Env, id: string) {
  const [shell, r] = await Promise.all([fetch(`${env.WEB_ORIGIN}/`, { headers: { accept: "text/html" } }), row(env, id)]);
  if (!shell.ok) return Response.redirect(`${env.WEB_ORIGIN}/g/${id}`, 302);
  const origin = new URL(req.url).origin;
  const tags = r
    ? {
        title: `Stripes by ${r.name} · Mowfield`,
        desc: `A picture mowed into a lawn in three minutes by ${r.name}. Mow your own in Mowfield.`,
        image: `${origin}/og/${id}.png`,
        alt: `A lawn with a picture mowed into it in light and dark stripes, by ${r.name}.`,
        w: OG_W,
        h: OG_H,
      }
    : null;
  const page = tags
    ? new HTMLRewriter()
        .on("title", { element: (e) => void e.setInnerContent(tags.title) })
        .on('meta[property="og:title"]', { element: (e) => void e.setAttribute("content", tags.title) })
        .on('meta[name="description"], meta[property="og:description"]', { element: (e) => void e.setAttribute("content", tags.desc) })
        .on('meta[property="og:image"]', { element: (e) => void e.setAttribute("content", tags.image) })
        .on('meta[property="og:image:width"]', { element: (e) => void e.setAttribute("content", String(tags.w)) })
        .on('meta[property="og:image:height"]', { element: (e) => void e.setAttribute("content", String(tags.h)) })
        .on('meta[property="og:image:alt"]', { element: (e) => void e.setAttribute("content", tags.alt) })
        .on("head", { element: (e) => void e.append(`<meta property="og:url" content="${esc(`${env.WEB_ORIGIN}/g/${id}`)}" />`, { html: true }) })
        .transform(shell)
    : shell;
  const h = new Headers({ "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=60" });
  return new Response(page.body, { status: r ? 200 : 404, headers: h });
}
