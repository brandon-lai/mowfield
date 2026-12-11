/**
 * Re-Seed stars kept in this browser: one token for solo (the plain count) and
 * one for online (signed by the server, which ignores anything it didn't sign).
 */
const KEY = { local: "mowfield.stars.solo", online: "mowfield.stars.online" } as const;

export function loadStars(kind: keyof typeof KEY): string {
  try {
    return localStorage.getItem(KEY[kind]) ?? "";
  } catch {
    return "";
  }
}

export function saveStars(kind: keyof typeof KEY, token: string) {
  try {
    localStorage.setItem(KEY[kind], token);
  } catch {
    /* private mode: the star lasts this session only */
  }
}
