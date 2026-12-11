import { renderDrawing, type Drawing, type RenderOpts } from "@mowfield/sim";
import { SERVER } from "./server";

/** A gallery drawing as the server lists it: the grid stays packed until it's drawn. */
export interface GalleryItem {
  id: string;
  created_at: number;
  name: string;
  w: number;
  h: number;
  grid: string;
  shares: number;
}

export interface BoardRow {
  name: string;
  best_tier: number;
  reseeds: number;
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream) {
  const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

/** deflate-raw, then base64: the shape the server stores (a few KB per drawing). */
export async function packGrid(grid: Uint8Array) {
  const z = await pipe(grid, new CompressionStream("deflate-raw"));
  let s = "";
  for (let i = 0; i < z.length; i += 0x8000) s += String.fromCharCode(...z.subarray(i, i + 0x8000));
  return btoa(s);
}

export async function unpackGrid(b64: string): Promise<Uint8Array> {
  const bin = atob(b64);
  const z = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) z[i] = bin.charCodeAt(i);
  return pipe(z, new DecompressionStream("deflate-raw"));
}

export async function itemDrawing(it: Pick<GalleryItem, "w" | "h" | "grid">): Promise<Drawing> {
  return { w: it.w, h: it.h, grid: await unpackGrid(it.grid) };
}

/** Paints a drawing into a canvas at its CSS size times the device pixel ratio. */
export function paintDrawing(cv: HTMLCanvasElement, d: Drawing, cssW: number, cssH: number, opts: RenderOpts, dpr = Math.min(2, devicePixelRatio || 1)) {
  const w = Math.max(1, Math.round(cssW * dpr));
  const h = Math.max(1, Math.round(cssH * dpr));
  cv.width = w;
  cv.height = h;
  const px = renderDrawing(d, w, h, opts);
  cv.getContext("2d")!.putImageData(new ImageData(px as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
}

export function drawingLink(id: string) {
  return `${location.origin}/g/${id}`;
}

async function call<T>(path: string, init?: RequestInit, ms = 8000): Promise<{ status: number; body: T | null }> {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(SERVER + path, { ...init, signal: ac.signal });
    let body: T | null = null;
    try {
      body = (await r.json()) as T;
    } catch {
      body = null;
    }
    return { status: r.status, body };
  } finally {
    clearTimeout(t);
  }
}

export type PostResult = { ok: true; id: string; name: string } | { ok: false; reason: "slow" | "bad" | "down" };

export async function postDrawing(name: string, d: Drawing): Promise<PostResult> {
  try {
    const grid = await packGrid(d.grid);
    const r = await call<{ id: string; name: string }>("/api/gallery", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, w: d.w, h: d.h, grid }),
    });
    if (r.status === 201 && r.body) return { ok: true, id: r.body.id, name: r.body.name };
    if (r.status === 429) return { ok: false, reason: "slow" };
    if (r.status === 400) return { ok: false, reason: "bad" };
    return { ok: false, reason: "down" };
  } catch {
    return { ok: false, reason: "down" };
  }
}

export async function listGallery(tab: "featured" | "new", before?: number) {
  const q = new URLSearchParams({ tab });
  if (before) q.set("before", String(before));
  const r = await call<{ items: GalleryItem[]; featureDelayMs: number }>(`/api/gallery?${q}`);
  if (r.status !== 200 || !r.body) throw new Error(`HTTP ${r.status}`);
  return r.body;
}

export async function getDrawing(id: string) {
  const r = await call<GalleryItem>(`/api/gallery/${id}`);
  if (r.status === 404) return null;
  if (r.status !== 200 || !r.body) throw new Error(`HTTP ${r.status}`);
  return r.body;
}

export async function reportDrawing(id: string) {
  const r = await call(`/api/gallery/${id}/report`, { method: "POST" });
  return r.status === 200;
}

export async function shareDrawing(id: string) {
  await call(`/api/gallery/${id}/share`, { method: "POST" }).catch(() => null);
}

export async function getBoards(mode: "classic" | "zen") {
  const r = await call<{ day: string; mode: string; tier: BoardRow[]; reseeds: BoardRow[] }>(`/api/boards?mode=${mode}`);
  if (r.status !== 200 || !r.body) throw new Error(`HTTP ${r.status}`);
  return r.body;
}

/** Saves a drawing as a PNG, rendered from its tiles at 1440 px wide. */
export async function downloadDrawing(d: Drawing, name: string, dark: boolean) {
  const cv = document.createElement("canvas");
  paintDrawing(cv, d, 1440, Math.round((1440 * d.h) / d.w) + 160, { dark }, 1);
  const blob = await new Promise<Blob | null>((r) => cv.toBlob(r, "image/png"));
  if (!blob) return;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `mowfield-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "stripes"}.png`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
