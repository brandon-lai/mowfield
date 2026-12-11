/**
 * Re-Seed star tokens. Reaching Tier 20 online earns a star; the server hands
 * the client a token for its new count, and the client shows it on its next
 * join. Only the server's secret can mint one, so a client can't claim stars.
 *
 * A token is `<stars>.<hmac>`, with the HMAC over the star count. There are no
 * accounts, so a token is a bearer badge: copying one copies the stars, which
 * at worst gives a growth bonus capped at +50%. The table is precomputed so the
 * 30 Hz loop verifies synchronously.
 */
export const MAX_STARS = 99;

export interface StarTokens {
  sign(stars: number): string | null;
  verify(token: string): number;
}

const NONE: StarTokens = { sign: () => null, verify: () => 0 };

export async function starTokens(secret: string | undefined): Promise<StarTokens> {
  if (!secret) return NONE;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(`mowfield-stars:${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const byStars = new Map<number, string>();
  const byToken = new Map<string, number>();
  for (let n = 1; n <= MAX_STARS; n++) {
    const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`star:${n}`)));
    const tok = `${n}.${[...mac.slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
    byStars.set(n, tok);
    byToken.set(tok, n);
  }
  return {
    sign: (stars) => byStars.get(Math.min(MAX_STARS, Math.floor(stars))) ?? null,
    verify: (token) => (token.length <= 40 ? (byToken.get(token) ?? 0) : 0),
  };
}
