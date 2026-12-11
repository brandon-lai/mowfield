import { T } from "@mowfield/sim";

/** Pure matchmaking, kept apart from the registry object so it can be tested. */

export type OnlineMode = "classic" | "zen";
export const ONLINE_MODES: OnlineMode[] = ["classic", "zen"];

export interface FieldInfo {
  id: string;
  mode: OnlineMode;
  players: number;
  /** Wall times of matches handed out but not yet seen as joins. */
  pending: number[];
  seen: number;
}

/** A field that hasn't reported for this long is gone (evicted, or crashed). */
export const STALE_MS = 150_000;
/** A match that hasn't turned into a join within this long is released. */
export const PENDING_MS = 15_000;
/** New players fill a field to here; the rest of MAX_PLAYERS is room for party links. */
export const FILL = 64;

export function load(f: FieldInfo, now: number) {
  f.pending = f.pending.filter((t) => now - t < PENDING_MS);
  return f.players + f.pending.length;
}

export function prune(fields: Map<string, FieldInfo>, now: number) {
  for (const [id, f] of fields) if (now - f.seen > STALE_MS) fields.delete(id);
}

export interface Match {
  field: string;
  partyFull?: boolean;
}

/**
 * Party link: go to that field unless it's full. Otherwise: the fullest field
 * of the mode below FILL, so players meet each other rather than spreading
 * thin; a new field when they're all full.
 */
export function pick(fields: Map<string, FieldInfo>, mode: OnlineMode, now: number, newId: () => string, want?: string): Match {
  prune(fields, now);
  let partyFull = false;
  if (want) {
    const f = fields.get(want);
    if (!f) {
      fields.set(want, { id: want, mode, players: 0, pending: [now], seen: now });
      return { field: want };
    }
    if (load(f, now) < T.MAX_PLAYERS) {
      f.pending.push(now);
      return { field: want };
    }
    partyFull = true;
  }
  let best: FieldInfo | null = null;
  for (const f of fields.values()) {
    if (f.mode !== mode) continue;
    const l = load(f, now);
    if (l >= FILL) continue;
    if (!best || l > load(best, now)) best = f;
  }
  if (!best) {
    const id = `${mode}-${newId()}`;
    best = { id, mode, players: 0, pending: [], seen: now };
    fields.set(id, best);
  }
  best.pending.push(now);
  return partyFull ? { field: best.id, partyFull } : { field: best.id };
}

/** A field reports its player count; joins consume pending matches. */
export function report(fields: Map<string, FieldInfo>, id: string, mode: OnlineMode, players: number, now: number) {
  const f = fields.get(id) ?? { id, mode, players: 0, pending: [], seen: now };
  const joined = Math.max(0, players - f.players);
  f.pending.splice(0, joined);
  f.players = players;
  f.seen = now;
  if (players === 0 && f.pending.length === 0) fields.delete(id);
  else fields.set(id, f);
}
