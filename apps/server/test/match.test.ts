import { describe, expect, it } from "vitest";
import { pick, report, FILL, STALE_MS, type FieldInfo } from "../src/match";
import { T } from "@mowfield/sim";

let n = 0;
const ids = () => `f${String(++n).padStart(5, "0")}`;

describe("matchmaking", () => {
  it("fills the fullest field below the fill line, then opens a new one", () => {
    const f = new Map<string, FieldInfo>();
    const a = pick(f, "classic", 0, ids).field;
    report(f, a, "classic", 10, 0);
    const b = pick(f, "classic", 1, ids).field;
    expect(b).toBe(a);
    report(f, a, "classic", FILL, 2);
    const c = pick(f, "classic", 3, ids).field;
    expect(c).not.toBe(a);
  });

  it("keeps modes apart", () => {
    const f = new Map<string, FieldInfo>();
    const a = pick(f, "classic", 0, ids).field;
    report(f, a, "classic", 5, 0);
    expect(pick(f, "zen", 1, ids).field.startsWith("zen-")).toBe(true);
  });

  it("party links land on their field until it holds MAX_PLAYERS", () => {
    const f = new Map<string, FieldInfo>();
    expect(pick(f, "classic", 0, ids, "classic-abc123").field).toBe("classic-abc123");
    report(f, "classic-abc123", "classic", FILL + 5, 1);
    expect(pick(f, "classic", 2, ids, "classic-abc123").field).toBe("classic-abc123");
    report(f, "classic-abc123", "classic", T.MAX_PLAYERS, 3);
    const r = pick(f, "classic", 4, ids, "classic-abc123");
    expect(r.field).not.toBe("classic-abc123");
    expect(r.partyFull).toBe(true);
  });

  it("counts handed-out matches so a burst of joins doesn't overfill one field", () => {
    const f = new Map<string, FieldInfo>();
    const seen = new Map<string, number>();
    for (let i = 0; i < 200; i++) {
      const id = pick(f, "classic", i, ids).field;
      seen.set(id, (seen.get(id) ?? 0) + 1);
    }
    for (const c of seen.values()) expect(c).toBeLessThanOrEqual(FILL);
  });

  it("forgets fields that stop reporting", () => {
    const f = new Map<string, FieldInfo>();
    const a = pick(f, "classic", 0, ids).field;
    report(f, a, "classic", 3, 0);
    expect(pick(f, "classic", STALE_MS + 1, ids).field).not.toBe(a);
  });

  it("an emptied field leaves the registry", () => {
    const f = new Map<string, FieldInfo>();
    const a = pick(f, "classic", 0, ids).field;
    report(f, a, "classic", 1, 0);
    report(f, a, "classic", 0, 1);
    expect(f.has(a)).toBe(false);
  });
});
