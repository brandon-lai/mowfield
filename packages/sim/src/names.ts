import { RegExpMatcher, englishDataset, englishRecommendedTransformers } from "obscenity";
import { hash2 } from "./rng";

/**
 * Player names are public (leaderboards, daily boards, gallery). They are
 * capped, stripped of control and zero-width characters, and checked against
 * obscenity's English dataset (MIT) with its leetspeak/confusable transforms,
 * plus a short list of abuse it doesn't cover. A refused name becomes a
 * generated mower name rather than an error, so play never stops.
 */
export const NAME_MAX = 16;

let matcher: RegExpMatcher | null = null;
function m() {
  return (matcher ??= new RegExpMatcher({ ...englishDataset.build(), ...englishRecommendedTransformers }));
}

const EXTRA = ["hitler", "nazi", "kys", "killyourself", "rape", "isis", "1488", "heil"];

const ADJ = ["Sunny", "Quiet", "Mossy", "Dewy", "Lazy", "Tidy", "Breezy", "Golden", "Gentle", "Clover", "Misty", "Sleepy", "Neat", "Humble", "Bright", "Stripy"];
const NOUN = ["Mower", "Trimmer", "Clipper", "Striper", "Edger", "Baler", "Sprout", "Verge", "Lawn", "Meadow", "Furrow", "Sward"];

export function mowerName(n: number) {
  const h = hash2(0x4a3e, n | 0, 7);
  return `${ADJ[h % ADJ.length]} ${NOUN[(h >>> 8) % NOUN.length]}`;
}

export function isClean(name: string) {
  const flat = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (EXTRA.some((w) => flat.includes(w))) return false;
  // Check the raw name and the punctuation-stripped one, so "f.u.c.k" is caught too.
  return !m().hasMatch(name) && !m().hasMatch(flat);
}

/** Returns a safe display name. `n` seeds the fallback. */
export function cleanName(raw: string, n: number): string {
  let s = (raw ?? "")
    .normalize("NFKC")
    // control, format (zero-width, bidi) and private-use characters
    .replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cs}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  s = [...s].slice(0, NAME_MAX).join("").trim();
  if (!s || !isClean(s)) return mowerName(n);
  return s;
}
