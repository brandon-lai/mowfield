import { describe, expect, it } from "vitest";
import { Host } from "../src/host";
import { C2S, S2C, MF, R, W, encodeInput, encodeJoin, rle, unrle, ANGLE_Q } from "../src/protocol";
import { T } from "../src/tuning";
import { cleanName, NAME_MAX } from "../src/names";
import { viewWidth, bodyWidth, deckWidth } from "../src/field";
import { TIERS, ERAS, artScale } from "../src/tables";
import { footprint, project, unproject, TILT_ZOOM, VIEW_KEYSTONE, TILT, groundInView, lawnLevel } from "../src/view";
import { SEED } from "./helpers";

function host(mode: "classic" | "zen" | "stripes" = "classic") {
  const inbox = new Map<number, Uint8Array[]>();
  const h = new Host({ seed: SEED, mode, send: (cid, b) => (inbox.get(cid) ?? inbox.set(cid, []).get(cid)!).push(b) });
  return { h, inbox };
}
const MODE = { classic: 0, zen: 1, stripes: 2 };

/** Pull out the snapshots a client received and decode the mower list. */
function snapshots(msgs: Uint8Array[]) {
  const out: { tick: number; me: number; mowers: { id: number; x: number; y: number; mass: number; tier: number; flags: number }[] }[] = [];
  for (const b of msgs) {
    const r = new R(b);
    while (r.left > 0) {
      const t = r.u8r();
      if (t === S2C.Snapshot) {
        const tick = r.u32();
        const me = r.u16();
        r.f32(); r.u8r(); r.u32(); r.u8r();
        const n = r.u16();
        const mowers = [];
        for (let i = 0; i < n; i++) {
          const id = r.u16();
          const x = r.i32() / 16;
          const y = r.i32() / 16;
          r.u16();
          const mass = r.f32();
          const tier = r.u8r();
          const flags = r.u8r();
          r.u8r(); r.u8r();
          const cars = r.u8r();
          for (let c = 0; c < cars; c++) { r.i32(); r.i32(); r.u16(); }
          mowers.push({ id, x, y, mass, tier, flags });
        }
        out.push({ tick, me, mowers });
        break; // strokes/piles/events follow; not needed here
      } else if (t === S2C.Info) { r.u16(); r.u8r(); r.u8r(); r.u8r(); r.str(); }
      else if (t === S2C.Chunk) { r.u8r(); r.i16(); r.i16(); r.u32(); const n = r.u32(); r.bytes(n); }
      else if (t === S2C.Drop) { r.u8r(); r.i16(); r.i16(); }
      else break;
    }
  }
  return out;
}

describe("server host", () => {
  it("bots fill a field to at least 30 and leave as players join", () => {
    const { h } = host();
    const bots = () => [...h.field.mowers.values()].filter((m) => m.bot).length;
    expect(bots()).toBe(30);
    for (let i = 1; i <= 12; i++) h.onMessage(i, encodeJoin("p" + i, MODE.classic, 1.6, ""));
    expect(h.players).toBe(12);
    expect(bots()).toBe(18);
    expect(h.field.mowers.size).toBeGreaterThanOrEqual(30);
    for (let i = 13; i <= 40; i++) h.onMessage(i, encodeJoin("p" + i, MODE.classic, 1.6, ""));
    expect(bots()).toBe(0);
    for (let i = 1; i <= 35; i++) h.leave(i);
    expect(bots()).toBe(25);
  });

  it("a party-link joiner spawns beside the friend, never beside a bot", () => {
    const { h } = host();
    const find = (n: string) => [...h.field.mowers.values()].find((m) => m.name === n)!;
    h.onMessage(1, encodeJoin("Ann", MODE.classic, 1.6, ""));
    const ann = find("Ann");
    h.onMessage(2, encodeJoin("Bea", MODE.classic, 1.6, "", ann.id));
    const d = Math.hypot(find("Bea").x - ann.x, find("Bea").y - ann.y);
    expect(d).toBeGreaterThan(T.PARTY_SPAWN_DIST);
    expect(d).toBeLessThan(viewWidth(T.START_MASS, 1) / 2);
    const bot = [...h.field.mowers.values()].filter((m) => m.bot).pop()!;
    const [bx, by, br] = [bot.x, bot.y, bodyWidth(bot.mass)];
    h.onMessage(3, encodeJoin("Cid", MODE.classic, 1.6, "", bot.id));
    expect(Math.hypot(find("Cid").x - bx, find("Cid").y - by)).toBeGreaterThan(T.PARTY_SPAWN_DIST * 1.5 + br + 1);
  });

  it("names are unique per field, for bots and for players who pick the same name", () => {
    const { h } = host();
    // Churn bots through several balance cycles so the name hash has many chances to clash.
    for (let i = 1; i <= 40; i++) h.onMessage(i, encodeJoin(i % 3 ? "Bob" : "Clover Stripe", MODE.classic, 1.6, ""));
    for (let i = 1; i <= 40; i++) h.leave(i);
    for (let i = 41; i <= 60; i++) h.onMessage(i, encodeJoin("Bob", MODE.classic, 1.6, ""));
    const names = [...h.field.mowers.values()].map((m) => m.name.toLowerCase());
    expect(names.length).toBeGreaterThanOrEqual(30);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toContain("bob");
    expect(names).toContain("bob 2");
    for (const n of names) expect([...n].length).toBeLessThanOrEqual(NAME_MAX);
  });

  it("caps a field at 80 players", () => {
    const { h, inbox } = host();
    for (let i = 1; i <= 81; i++) h.onMessage(i, encodeJoin("p", MODE.classic, 1.6, ""));
    expect(h.players).toBe(80);
    const last = inbox.get(81)![0];
    expect(last[0]).toBe(S2C.Notice);
    expect(h.counters.rejected).toBe(1);
  });

  it("bots wear a thread tag", () => {
    const { h, inbox } = host();
    h.onMessage(1, encodeJoin("me", MODE.classic, 1.6, ""));
    for (let i = 0; i < 30; i++) h.tick();
    const tags = new Map<number, number>();
    for (const b of inbox.get(1)!) {
      const r = new R(b);
      while (r.left > 0) {
        const t = r.u8r();
        if (t === S2C.Info) {
          const id = r.u16(); r.u8r(); r.u8r();
          tags.set(id, r.u8r());
          r.str();
        } else if (t === S2C.Chunk) { r.u8r(); r.i16(); r.i16(); r.u32(); r.bytes(r.u32()); }
        else if (t === S2C.Drop) { r.u8r(); r.i16(); r.i16(); }
        else break;
      }
    }
    const me = snapshots(inbox.get(1)!)[0].me;
    for (const [id, tag] of tags) expect(tag).toBe(h.field.mowers.get(id)!.bot ? 1 : 0);
    expect(tags.get(me)).toBe(0);
    const snap = snapshots(inbox.get(1)!).at(-1)!;
    for (const m of snap.mowers) expect(!!(m.flags & MF.Bot)).toBe(h.field.mowers.get(m.id)!.bot);
  });

  it("the sim runs at 30 Hz and each client gets 20 snapshots a second", () => {
    const { h, inbox } = host();
    h.onMessage(1, encodeJoin("me", MODE.classic, 1.6, ""));
    inbox.get(1)!.length = 0;
    for (let i = 0; i < T.TICK_HZ * 3; i++) h.tick();
    expect(h.field.now).toBeCloseTo(3);
    const snaps = snapshots(inbox.get(1)!);
    expect(snaps.length).toBe(60);
    const gaps = snaps.slice(1).map((s, i) => s.tick - snaps[i].tick);
    expect(Math.min(...gaps)).toBe(1);
    expect(Math.max(...gaps)).toBe(2);
  });

  it("each player gets only what's in view plus a margin", () => {
    const { h, inbox } = host("zen");
    h.onMessage(1, encodeJoin("me", MODE.zen, 1.6, ""));
    const me = h.field.mowers.get(h.sessions.get(1)!.mowerId)!;
    const near = h.field.spawn("near", { x: me.x + 5, y: me.y });
    const far = h.field.spawn("far", { x: me.x + 500, y: me.y });
    h.tick();
    h.tick();
    const snap = snapshots(inbox.get(1)!).at(-1)!;
    const ids = snap.mowers.map((m) => m.id);
    expect(ids).toContain(near.id);
    expect(ids).not.toContain(far.id);
    const vw = viewWidth(me.mass, me.tier);
    for (const m of snap.mowers) expect(Math.abs(m.x - me.x)).toBeLessThan(vw * 0.8 + 5);
  });

  it("the tilted camera: round-trips, keeps lines straight, and the far edge sees more ground", () => {
    const cam = { cx: 120, cy: -40, wpp: 0.07, width: 1440, height: 900 };
    for (const [x, y] of [[0, 0], [700, 10], [1440, 900], [300, 640]]) {
      const [wx, wy] = unproject(cam, x, y);
      const [sx, sy] = project(cam, wx, wy);
      expect(Math.hypot(sx - x, sy - y)).toBeLessThan(1e-6);
    }
    // A straight ground line projects to a straight screen line.
    const pts = [0, 0.3, 0.7, 1].map((t) => project(cam, 100 + 40 * t, -60 + 25 * t));
    const [a, , , d] = pts;
    for (const p of pts) expect(Math.abs((d[0] - a[0]) * (p[1] - a[1]) - (d[1] - a[1]) * (p[0] - a[0]))).toBeLessThan(1e-6);
    // Top edge sees 1/(1-K) of the centre width, bottom 1/(1+K); depth is foreshortened by cos(pitch).
    const w = (sy: number) => unproject(cam, 1440, sy)[0] - unproject(cam, 0, sy)[0];
    expect(w(0) / (1440 * cam.wpp)).toBeCloseTo(1 / (1 - VIEW_KEYSTONE), 6);
    expect(w(900) / (1440 * cam.wpp)).toBeCloseTo(1 / (1 + VIEW_KEYSTONE), 6);
    expect((unproject(cam, 720, 451)[1] - unproject(cam, 720, 449)[1]) / (2 * cam.wpp)).toBeCloseTo(1 / TILT.c, 3);
    const fp = footprint(720, 450);
    expect(unproject(cam, 0, 0)[1]).toBeCloseTo(cam.cy - fp.up * cam.wpp, 6);
    expect(unproject(cam, 0, 900)[1]).toBeCloseTo(cam.cy + fp.down * cam.wpp, 6);
    expect(TILT_ZOOM).toBeLessThan(1);
  });

  // Visible art span (the longer of its length and width, in units of
  // max(body, deck)) measured from the drawn sprites with tools/extent.js.
  const ART_SPAN = [1.722, 1.609, 1.671, 1.722, 1.125, 1.266, 1.383, 1.156, 1.766, 1.32, 1.344, 1.398, 1.484, 1.617, 1.234, 1.969, 1.516, 1.828, 1.922, 2.183];

  it("every tier's mower is 6-14% of the view width, and the lawn never draws more than ~40,000 tiles, even at Orbit", () => {
    const shares: number[] = [];
    for (const d of TIERS) {
      const lo = d.tier === 1 ? T.START_MASS : d.unlock;
      const hi = TIERS[d.tier]?.unlock ?? lo * 2;
      for (const mass of [lo, (lo + hi) / 2, hi * 0.999]) {
        const vw = viewWidth(mass, d.tier);
        const reach = Math.max(bodyWidth(mass), deckWidth(d.tier));
        const share = (ART_SPAN[d.tier - 1] * artScale(d.tier) * reach) / (vw * TILT_ZOOM);
        shares.push(share);
        expect(share, `T${d.tier} @ ${mass}`).toBeGreaterThanOrEqual(0.06);
        expect(share, `T${d.tier} @ ${mass}`).toBeLessThanOrEqual(0.14);
        expect(vw).toBeGreaterThan(bodyWidth(mass) * 3);
        // The client's camera at 16:9 and on a portrait phone: the lawn's texels
        // (each one tile, or a block of tiles past the tier's ring) stay under 40k.
        for (const [w, h] of [[1920, 1080], [1440, 900], [390, 844], [768, 1024]]) {
          const wpp = (vw / Math.max(w, h)) * TILT_ZOOM;
          const g = groundInView(w, h, wpp);
          // From fine to coarse, as the camera zooms out (hysteresis only ever holds a coarser level).
          const S = 2 ** lawnLevel(g.long);
          const ringTile = 2 ** d.era;
          expect(g.area / (S * S), `T${d.tier} ${w}x${h}`).toBeLessThanOrEqual(40000);
          expect(g.area / Math.max(S, ringTile) ** 2).toBeLessThanOrEqual(40000);
        }
      }
    }
    expect(Math.min(...shares)).toBeGreaterThan(0.062);
    expect(ERAS.map((e) => e.sprite)).toEqual([16, 32, 64, 128, 256, 512]);
  });

  it("clients send only steering and buttons: anything else is refused", () => {
    const { h } = host();
    h.onMessage(1, encodeJoin("me", MODE.classic, 1.6, ""));
    const m = h.field.mowers.get(h.sessions.get(1)!.mowerId)!;
    const mass = m.mass;
    const x = m.x;
    const rej = h.counters.rejected;
    // An "input" padded with a claimed mass, tier and position.
    const claim = new W(32).u8w(C2S.Input).u16(0).u8w(255).u8w(0).u8w(0).f32(1e9).u8w(20).f32(5000).f32(5000).done();
    h.onMessage(1, claim);
    // Unknown message types (a "set mass" / "set score" / "set tier" that doesn't exist).
    for (let t = 0; t < 256; t++) if (![C2S.Join, C2S.Input, C2S.Ping, C2S.Leave].includes(t as 1)) h.onMessage(1, new W(16).u8w(t).f32(1e9).u8w(20).done());
    // Reserved button bits, out-of-range emote, truncated input, a second join.
    h.onMessage(1, new W(8).u8w(C2S.Input).u16(0).u8w(255).u8w(0xfc).u8w(0).done());
    h.onMessage(1, new W(8).u8w(C2S.Input).u16(0).u8w(255).u8w(0).u8w(9).done());
    h.onMessage(1, new Uint8Array([C2S.Input, 1, 2]));
    h.onMessage(1, encodeJoin("again", MODE.classic, 1.6, ""));
    // Input from a socket that never joined.
    h.onMessage(99, encodeInput(0, 1, 0, 0));
    h.onMessage(1, new Uint8Array(0));
    expect(h.counters.rejected - rej).toBe(1 + 252 + 3 + 1 + 1 + 1);
    expect(m.mass).toBe(mass);
    expect(m.x).toBe(x);
    expect(m.tier).toBe(1);
    expect(h.players).toBe(1);
    // A real input only steers.
    h.onMessage(1, encodeInput(1.0, 1, 0, 0));
    expect(m.input.angle).toBeCloseTo(1.0, 3);
    expect(m.input.throttle).toBe(1);
    expect(m.mass).toBe(mass);
  });

  it("joins for the wrong mode are refused, and input is rate-limited", () => {
    const { h } = host("zen");
    h.onMessage(1, encodeJoin("me", MODE.classic, 1.6, ""));
    expect(h.players).toBe(0);
    h.onMessage(1, encodeJoin("me", MODE.zen, 1.6, ""));
    expect(h.players).toBe(1);
    const rej = h.counters.rejected;
    for (let i = 0; i < 100; i++) h.onMessage(1, encodeInput(i / 100, 1, 0, 0));
    expect(h.counters.rejected - rej).toBe(100 - 40);
  });

  it("zen refuses a mow", () => {
    const { h } = host("zen");
    const a = h.field.spawn("big", { x: 300, y: 0, mass: 5000, shieldUntil: 0 });
    const b = h.field.spawn("small", { x: 300.5, y: 0, mass: 30, shieldUntil: 0 });
    for (let i = 0; i < 10; i++) h.tick();
    expect(h.field.mowers.get(b.id)!.spawnedAt).toBe(0);
    expect(a.mass).toBeLessThan(5100);
  });

  it("names: capped, cleaned, and refused names become mower names", () => {
    expect([...cleanName("A very long name that goes on", 1)].length).toBeLessThanOrEqual(NAME_MAX);
    expect(cleanName("  Sam\u200b\u202e  ", 1)).toBe("Sam");
    const fallback = cleanName("fuck you", 3);
    expect(fallback).not.toMatch(/fuck/i);
    expect(fallback).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/);
    expect(cleanName("f.u.c.k", 3)).not.toMatch(/f\.u/);
    expect(cleanName("", 9)).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/);
    expect(cleanName("Scunthorpe", 1)).toBe("Scunthorpe");
    expect(cleanName("Grassington", 1)).toBe("Grassington");
    const { h } = host();
    h.onMessage(1, encodeJoin("n1gger", MODE.classic, 1.6, ""));
    expect(h.field.mowers.get(h.sessions.get(1)!.mowerId)!.name).not.toMatch(/n1g/i);
  });

  it("chunk snapshots survive RLE", () => {
    const a = new Uint8Array(64 * 64 * 3);
    for (let i = 0; i < 500; i++) a[(i * 37) % a.length] = (i * 13) & 255;
    const z = rle(a);
    expect(z.length).toBeLessThan(a.length / 2);
    expect(unrle(z, a.length)).toEqual(a);
    expect(ANGLE_Q).toBeGreaterThan(0);
  });

  it("health reports counters", () => {
    const { h } = host();
    h.onMessage(1, encodeJoin("me", MODE.classic, 1.6, ""));
    h.onMessage(1, new Uint8Array([200]));
    for (let i = 0; i < 30; i++) h.tick();
    const s = h.health();
    expect(s).toMatchObject({ players: 1, bots: 29, packetsReceived: 2, rejected: 1, applied: 1 });
    expect(s.tickMsP99).toBeGreaterThan(0);
  });
});

describe("client mirror", () => {
  it("re-rasterizes the server's strokes tile for tile", async () => {
    const { ClientMirror } = await import("../src/client");
    const c = new ClientMirror(() => 0);
    const h = new Host({ seed: SEED, mode: "classic", send: (_cid, b) => c.onMessage(b) });
    h.onMessage(1, encodeJoin("me", MODE.classic, 1.6, ""));
    let a = 0;
    for (let i = 0; i < 30 * 40; i++) {
      if (i % 90 === 0) h.onMessage(1, encodeInput((a += 1.9), 1, 0, 0));
      h.tick();
    }
    let compared = 0;
    let mismatched = 0;
    let mowed = 0;
    // Every chunk the client was sent (blank ones hold no tiles until first cut).
    const zero = { data: new Uint8Array(4096 * 3) };
    for (const key of (c as unknown as { chunkAt: Map<number, number> }).chunkAt.keys()) {
      const cc = c.tiles.chunks.get(key) ?? zero;
      const sc = h.field.tiles.chunks.get(key);
      for (let i = 0; i < cc.data.length; i += 3) {
        compared++;
        const sm = sc ? sc.data[i + 2] : 0;
        if (cc.data[i + 2] & 0x80) mowed++;
        if ((cc.data[i + 2] & 0x80) !== (sm & 0x80) || ((sm & 0x80) && (cc.data[i] !== sc!.data[i] || cc.data[i + 1] !== sc!.data[i + 1] || cc.data[i + 2] !== sm))) mismatched++;
      }
    }
    expect(compared).toBeGreaterThanOrEqual(4096 * 2);
    expect(mowed).toBeGreaterThan(30); // the player's own cuts plus any bots in its view
    expect(mismatched).toBe(0);
    expect(c.me()).not.toBeNull();
    expect(c.board.length).toBeGreaterThan(0);
    expect(c.tilesCut).toBe(h.field.mowers.get(c.myId)!.tilesCut);
  });
  it("an Orbit-sized view still mirrors its own ring, so the Moon barber sees its stripes", async () => {
    const { ClientMirror } = await import("../src/client");
    const c = new ClientMirror(() => 0);
    let bytes = 0;
    const h = new Host({
      seed: SEED,
      mode: "classic",
      send: (_cid, b) => {
        bytes += b.byteLength;
        c.onMessage(b);
      },
    });
    h.onMessage(1, encodeJoin("me", MODE.classic, 16 / 9, ""));
    const m = h.field.mowers.get(h.sessions.get(1)!.mowerId)!;
    // The widest view anyone plays (reaching Tier 20 re-seeds at once).
    Object.assign(m, { mass: TIERS[18].unlock * 1.3, tier: 19, bestTier: 19, lifeTier: 19, x: 200000, y: 0, shieldUntil: 1e9 });
    // This test is about the view: its first crater ring can out-grow Tier 20,
    // and a Re-Seed would send the mower home to the Backyard.
    h.field.reseed = () => {};
    h.onMessage(1, encodeInput(0, 1, 0, 0));
    bytes = 0;
    let steady = 0;
    for (let i = 0; i < 30 * 4; i++) {
      m.mass = TIERS[18].unlock * 1.3; // hold it at Tier 19 (it out-grows the tier in seconds out here)
      if (i === 60) steady = bytes;
      h.tick();
    }
    steady = (bytes - steady) / 2;
    expect(m.tier).toBe(19);
    const held = [...(c as unknown as { chunkAt: Map<number, number> }).chunkAt.keys()].filter((k) => Math.floor(k / 4294967296) === 5);
    expect(held.length).toBeGreaterThan(500); // the view is ~40 x 23 ring-5 chunks
    let mine = 0;
    for (const [key, cc] of c.tiles.chunks) if (Math.floor(key / 4294967296) === 5) for (let i = 2; i < cc.data.length; i += 3) if (cc.data[i] & 0x80) mine++;
    expect(mine).toBeGreaterThan(1000); // a 130-tile deck for a few seconds
    // Per second once the view is filled (measured 1.3 KB/s). The first second is a
    // teleport artifact: its crater ring cuts ~90 chunks before the client holds them.
    expect(steady).toBeLessThan(12000);
  });

  it("records each cut tile's stroke line, so a diagonal pass renders as one straight band", async () => {
    const { ClientMirror } = await import("../src/client");
    const { CHUNK } = await import("../src/world");
    const c = new ClientMirror(() => 0);
    const h = new Host({ seed: SEED, mode: "zen", send: (_cid, b) => c.onMessage(b) });
    h.onMessage(1, encodeJoin("me", MODE.zen, 1.6, ""));
    const A = Math.PI / 4;
    h.onMessage(1, encodeInput(A, 1, 0, 0));
    for (let i = 0; i < 45; i++) h.tick(); // settle the turn
    const me = h.field.mowers.get(c.myId)!;
    const p0 = { x: me.x, y: me.y };
    const t0 = Math.round(h.field.now * 10) & 0xffff;
    for (let i = 0; i < 300; i++) h.tick();
    const ux = Math.cos(A), uy = Math.sin(A);
    let checked = 0;
    let worst = 0;
    for (const [key, L] of c.lines) {
      const k = Math.floor(key / 4294967296);
      const cx = Math.floor((key % 4294967296) / 65536) - 32768;
      const cy = (key % 65536) - 32768;
      const s = 1 << k;
      for (let i = 0; i < CHUNK * CHUNK; i++) {
        const o = i * 4;
        if (!L[o + 1]) continue;
        const t = L[o + 2] | (L[o + 3] << 8);
        if (((t - t0 + 65536) % 65536) > 100) continue;
        const tcx = (cx * CHUNK + (i % CHUNK) + 0.5) * s;
        const tcy = (cy * CHUNK + Math.floor(i / CHUNK) + 0.5) * s;
        const dir = h.field.tiles.dir(k, cx * CHUNK + (i % CHUNK), cy * CHUNK + Math.floor(i / CHUNK));
        const a = (dir / 128) * Math.PI * 2;
        const r = (L[o + 1] / 16) * s;
        const off = ((L[o] - 128) / 127) * r;
        // The recorded centre line, at the tile, against the true path line.
        const lx = tcx - Math.sin(a) * off - p0.x;
        const ly = tcy + Math.cos(a) * off - p0.y;
        if (lx * ux + ly * uy < 0) continue;
        const dist = Math.abs(lx * -uy + ly * ux);
        if (dist > 2) continue; // another mower's cut
        checked++;
        worst = Math.max(worst, dist);
        expect(r).toBeCloseTo(TIERS[0].deck / 2, 1);
      }
    }
    expect(checked).toBeGreaterThan(12);
    expect(worst).toBeLessThan(0.08);
  });
  it("every leaderboard row keeps its name after that mower leaves view", async () => {
    const { ClientMirror } = await import("../src/client");
    const c = new ClientMirror(() => 0);
    const h = new Host({ seed: SEED, mode: "classic", send: (_cid, b) => c.onMessage(b) });
    h.onMessage(1, encodeJoin("me", MODE.classic, 1.6, ""));
    for (let i = 0; i < 30 * 20; i++) h.tick();
    expect(c.board.length).toBeGreaterThan(5);
    const outOfView = c.board.filter((r) => !c.mowers.has(r.id));
    expect(outOfView.length).toBeGreaterThan(0);
    for (const r of c.board) expect(c.infos.get(r.id)?.name).toBe(h.field.mowers.get(r.id)!.name);
  });
});
