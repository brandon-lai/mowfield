import { describe, expect, it } from "vitest";
import { isAdmin, clientKey, allowedOrigin } from "../src/guard";
import { validGrid } from "../src/api";
import type { Env } from "../src/env";

const env = { ADMIN_SECRET: "s3cret-value", SALT_SECRET: "salt", WEB_ORIGIN: "https://mowfield.vercel.app" } as unknown as Env;
const req = (h: Record<string, string>) => new Request("https://x/api/admin/summary", { headers: h });

async function deflate(bytes: Uint8Array) {
  const s = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));

describe("guards", () => {
  it("admin needs the exact bearer secret", async () => {
    expect(await isAdmin(req({}), env)).toBe(false);
    expect(await isAdmin(req({ authorization: "Bearer wrong" }), env)).toBe(false);
    expect(await isAdmin(req({ authorization: "s3cret-value" }), env)).toBe(false);
    expect(await isAdmin(req({ authorization: "Bearer s3cret-value" }), env)).toBe(true);
    expect(await isAdmin(req({ authorization: "Bearer s3cret-value" }), { ...env, ADMIN_SECRET: undefined })).toBe(false);
  });

  it("client keys are salted, rotate daily and never contain the address", async () => {
    const r = req({ "cf-connecting-ip": "203.0.113.7" });
    const a = await clientKey(r, env, Date.parse("2026-12-10T12:00:00Z"));
    const b = await clientKey(r, env, Date.parse("2026-12-10T20:00:00Z"));
    const c = await clientKey(r, env, Date.parse("2026-12-11T01:00:00Z"));
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).not.toContain("203");
    expect(a).toMatch(/^[0-9a-f]{32}$/);
  });

  it("CORS only for the site and local dev ports", () => {
    expect(allowedOrigin("https://mowfield.vercel.app", env)).toBeTruthy();
    expect(allowedOrigin("http://localhost:5250", env)).toBeTruthy();
    expect(allowedOrigin("http://localhost:5240", env)).toBeNull();
    expect(allowedOrigin("https://evil.example", env)).toBeNull();
  });

  it("a drawing must inflate to exactly w*h*2 bytes with something mowed", async () => {
    const w = 72;
    const h = 44;
    const raw = new Uint8Array(w * h * 2);
    for (let i = 0; i < 200; i++) raw[i * 2] = 0x80 | (i & 127);
    expect(await validGrid(w, h, b64(await deflate(raw)))).toBe(true);
    expect(await validGrid(w, h + 1, b64(await deflate(raw)))).toBe(false);
    expect(await validGrid(w, h, b64(await deflate(new Uint8Array(w * h * 2))))).toBe(false);
    expect(await validGrid(w, h, "not base64!")).toBe(false);
    // A zip bomb: tiny upload that inflates far past the grid size.
    expect(await validGrid(w, h, b64(await deflate(new Uint8Array(5_000_000).fill(0x80))))).toBe(false);
    expect(await validGrid(4000, 4000, "AAAA")).toBe(false);
  });
});
