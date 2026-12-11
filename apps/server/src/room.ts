import { Host, T, type Mode, type FieldEvent } from "@mowfield/sim";

/**
 * One field's game loop, independent of the transport. The Durable Object
 * (field.ts) feeds it sockets; a Node + uWebSockets.js server would feed it
 * the same way, so a move off Workers swaps only the transport layer.
 */

const DT = 1000 / T.TICK_HZ;
/** After this long asleep, every blade has regrown: start a fresh field. */
const FRESH_AFTER_S = 300;
const MAX_MSG = 256;
/**
 * A session we haven't heard from in this long is closed. Clients ping every 2 s; a socket
 * whose close never reached us (a dropped edge connection) would otherwise stay a ghost
 * mower and keep the field awake. Longer than a background tab's worst timer throttling (60 s).
 */
export const IDLE_MS = 75_000;

export interface RoomHooks {
  /** A real player's mower reached a new best tier this session, or Re-Seeded. */
  onRecord?: (cid: number, name: string, tier: number, reseed: boolean) => void;
  onPlayers?: (n: number) => void;
  /** Mints and checks Re-Seed star tokens (stars.ts). Without it, stars are 0 online. */
  stars?: { sign(stars: number): string | null; verify(token: string): number };
}

export class Room {
  host: Host;
  private sends = new Map<number, (b: Uint8Array) => void>();
  private closers = new Map<number, () => void>();
  private heard = new Map<number, number>();
  private reapAt = 0;
  reaped = 0;
  resumed = 0;
  private best = new Map<number, number>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private next = 0;
  private sleptAt = 0;
  private lastLoop = 0;
  private gaps: number[] = [];
  stalls = 0;
  oversize = 0;
  wakes = 0;

  constructor(
    public seed: number,
    public mode: Mode,
    private hooks: RoomHooks = {},
  ) {
    this.host = this.makeHost();
  }

  private makeHost() {
    return new Host({
      seed: this.seed,
      mode: this.mode,
      send: (cid, b) => this.sends.get(cid)?.(b),
      onEvent: (e) => this.event(e),
      verifyToken: this.hooks.stars?.verify,
      signToken: this.hooks.stars?.sign,
      onTakeover: (old, cid) => {
        // The old socket died silently; close it now that its mower has a new connection.
        this.resumed++;
        const best = this.best.get(old);
        if (best) this.best.set(cid, best);
        const close = this.closers.get(old);
        this.sends.delete(old);
        this.closers.delete(old);
        this.heard.delete(old);
        this.best.delete(old);
        close?.();
      },
    });
  }

  private cidOf(mowerId: number) {
    for (const s of this.host.sessions.values()) if (s.mowerId === mowerId) return s.cid;
    return -1;
  }

  private event(e: FieldEvent) {
    if (!this.hooks.onRecord || (e.t !== "evolve" && e.t !== "reseed")) return;
    const cid = this.cidOf(e.id);
    if (cid < 0) return;
    const m = this.host.field.mowers.get(e.id);
    if (!m) return;
    if (e.t === "reseed") return this.hooks.onRecord(cid, m.name, m.tier, true);
    if (e.tier > (this.best.get(cid) ?? 1)) {
      this.best.set(cid, e.tier);
      this.hooks.onRecord(cid, m.name, e.tier, false);
    }
  }

  get players() {
    return this.host.players;
  }

  /** `close` ends the transport; without one, a reaped session is just disconnected. */
  connect(cid: number, send: (b: Uint8Array) => void, close?: () => void) {
    this.sends.set(cid, send);
    if (close) this.closers.set(cid, close);
    this.heard.set(cid, Date.now());
    this.start();
  }

  message(cid: number, data: ArrayBuffer | Uint8Array) {
    this.heard.set(cid, Date.now());
    if (data.byteLength > MAX_MSG) {
      this.oversize++;
      this.host.counters.packetsReceived++;
      this.host.counters.rejected++;
      return;
    }
    const before = this.host.players;
    this.host.onMessage(cid, data);
    if (this.host.players !== before) this.hooks.onPlayers?.(this.host.players);
  }

  disconnect(cid: number) {
    this.sends.delete(cid);
    this.closers.delete(cid);
    this.heard.delete(cid);
    this.best.delete(cid);
    const before = this.host.players;
    this.host.leave(cid);
    if (this.host.players !== before) this.hooks.onPlayers?.(this.host.players);
    if (this.sends.size === 0) this.stop();
  }

  /** Start ticking; a field that slept catches up from timestamps instead of simulating. */
  private start() {
    if (this.timer) return;
    const now = Date.now();
    if (this.sleptAt) {
      const slept = (now - this.sleptAt) / 1000;
      if (slept > FRESH_AFTER_S) {
        const c = this.host.counters;
        this.host = this.makeHost();
        this.host.counters = c;
      } else this.host.field.advance(slept);
      this.wakes++;
      this.sleptAt = 0;
    }
    this.next = now;
    this.lastLoop = now;
    this.timer = setTimeout(this.loop, 0);
  }

  /** No one is connected: stop ticking, so an empty field costs nothing. */
  private stop() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.sleptAt = Date.now();
  }

  get running() {
    return this.timer !== null;
  }

  private loop = () => {
    const now = Date.now();
    this.gaps.push(now - this.lastLoop);
    if (this.gaps.length > 900) this.gaps.splice(0, this.gaps.length - 900);
    this.lastLoop = now;
    let n = 0;
    // Catch up after a stall, but never more than a few ticks at once.
    while (now >= this.next && n < 5) {
      this.host.tick();
      this.next += DT;
      n++;
    }
    if (now >= this.reapAt) {
      this.reapAt = now + 1000;
      for (const [cid, t] of this.heard) {
        if (now - t < IDLE_MS) continue;
        this.reaped++;
        const close = this.closers.get(cid);
        this.disconnect(cid);
        close?.();
      }
      if (!this.running) return;
    }
    if (now - this.next > 250) {
      this.next = now;
      this.stalls++;
    }
    this.timer = setTimeout(this.loop, Math.max(1, this.next - Date.now()));
  };

  health() {
    const g = [...this.gaps].sort((a, b) => a - b);
    const q = (p: number) => (g.length ? g[Math.min(g.length - 1, Math.floor(g.length * p))] : 0);
    return {
      ...this.host.health(),
      running: this.running,
      connections: this.sends.size,
      loopGapMsP50: q(0.5),
      loopGapMsP99: q(0.99),
      stalls: this.stalls,
      oversize: this.oversize,
      reaped: this.reaped,
      resumed: this.resumed,
      wakes: this.wakes,
    };
  }
}
