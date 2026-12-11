import { afterEach, describe, expect, it, vi } from "vitest";
import { encodeJoin, encodeInput, C2S, W } from "@mowfield/sim";
import { Room } from "../src/room";

afterEach(() => vi.useRealTimers());

describe("room", () => {
  it("ticks only while someone is connected, and catches up from timestamps on wake", () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const counts: number[] = [];
    const r = new Room(42, "classic", { onPlayers: (n) => counts.push(n) });
    const got: number[] = [];
    r.connect(1, (b) => got.push(b[0]));
    r.message(1, encodeJoin("Pat", 0, 1600, ""));
    expect(counts).toEqual([1]);
    vi.advanceTimersByTime(1000);
    const t1 = r.host.field.tick;
    expect(t1).toBeGreaterThanOrEqual(29);
    expect(got.length).toBeGreaterThan(10);
    r.disconnect(1);
    expect(r.running).toBe(false);
    vi.advanceTimersByTime(60_000);
    expect(r.host.field.tick).toBe(t1); // asleep: no ticks
    r.connect(2, () => undefined);
    expect(r.host.field.tick).toBeGreaterThanOrEqual(t1 + 30 * 60 - 1); // the clock jumped a minute
    expect(r.running).toBe(true);
    r.disconnect(2);
  });

  it("a field asleep past every regrowth starts fresh", () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const r = new Room(42, "classic");
    r.connect(1, () => undefined);
    r.message(1, encodeJoin("Pat", 0, 1600, ""));
    vi.advanceTimersByTime(2000);
    const old = r.host;
    r.disconnect(1);
    vi.advanceTimersByTime(10 * 60_000);
    r.connect(2, () => undefined);
    expect(r.host).not.toBe(old);
    r.disconnect(2);
  });

  it("refuses oversize frames and client claims, and only steering moves the mower", () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const r = new Room(42, "classic");
    r.connect(1, () => undefined);
    r.message(1, encodeJoin("Pat", 0, 1600, ""));
    const s = r.host.sessions.get(1)!;
    const m = r.host.field.mowers.get(s.mowerId)!;
    const mass = m.mass;
    const rej = r.host.counters.rejected;
    r.message(1, new Uint8Array(1024));
    r.message(1, new W(32).u8w(C2S.Input).u16(0).u8w(255).u8w(0).u8w(0).f32(1e9).u8w(20).done());
    r.message(1, new W(16).u8w(99).f32(1e9).done());
    expect(r.host.counters.rejected - rej).toBe(3);
    r.message(1, encodeInput(0, 1, 0, 0));
    vi.advanceTimersByTime(100);
    expect(m.mass).toBeLessThan(mass * 2);
    expect(m.tier).toBe(1);
    r.disconnect(1);
  });
});
