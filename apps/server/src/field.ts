import { starTokens, type StarTokens } from "./stars";
import { DurableObject } from "cloudflare:workers";
import { hashString } from "./seed";
import type { Env } from "./env";
import { Room } from "./room";
import { ANON_RE, FIELD_RE, day, json, randomId } from "./guard";
import type { OnlineMode } from "./match";

const HEARTBEAT_MS = 60_000;
const FLUSH_MS = 15_000;

interface Rec {
  player: string;
  mode: string;
  name: string;
  tier: number;
  reseeds: number;
}

/**
 * One Durable Object per field: the Cloudflare transport around a Room.
 * WebSockets are accepted directly (not hibernated): a field with players
 * ticks at 30 Hz and is never idle, and a field without players stops its
 * loop and lets the object be evicted. Tile state lives only in memory;
 * grass regrows within minutes, so losing it costs nothing.
 */
export class FieldDO extends DurableObject<Env> {
  room: Room | null = null;
  id = "";
  private nextCid = 1;
  private anon = new Map<number, string>();
  private dirty = new Map<string, Rec>();
  private beat: ReturnType<typeof setInterval> | null = null;
  private flushT: ReturnType<typeof setTimeout> | null = null;
  private blobs = 0;
  private stars: StarTokens | null = null;

  private ensure(id: string) {
    if (this.room) return this.room;
    this.id = id;
    const mode = id.split("-")[0] as OnlineMode;
    this.room = new Room(hashString(id), mode, {
      onPlayers: () => this.report(),
      onRecord: (cid, name, tier, reseed) => this.record(cid, name, tier, reseed),
      stars: this.stars ?? undefined,
    });
    return this.room;
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const id = url.searchParams.get("field") ?? "";
    if (url.pathname === "/health") return json(this.room ? { id: this.id, blobs: this.blobs, ...this.room.health() } : { id, asleep: true });
    if (!FIELD_RE.test(id)) return json({ error: "field" }, 400);
    if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") return json({ error: "expected a websocket" }, 426);
    this.stars ??= await starTokens(this.env.STAR_SECRET);
    const room = this.ensure(id);
    const p = url.searchParams.get("p") ?? "";

    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    server.accept();
    // Newer compatibility dates deliver binary frames as Blob unless asked otherwise.
    (server as unknown as { binaryType: string }).binaryType = "arraybuffer";
    const cid = this.nextCid++;
    if (this.nextCid > 0x7fffffff) this.nextCid = 1;
    this.anon.set(cid, ANON_RE.test(p) ? p : randomId(16));
    room.connect(
      cid,
      (b) => {
        try {
          server.send(b);
        } catch {
          /* closing */
        }
      },
      () => {
        // Reaped by the room for silence: it has already left, so only tidy up here.
        this.anon.delete(cid);
        try {
          server.close(4000, "idle");
        } catch {
          /* already gone */
        }
        if (!room.running) this.sleep();
      },
    );
    server.addEventListener("message", (ev: MessageEvent) => {
      const d = ev.data as unknown;
      if (d instanceof ArrayBuffer) room.message(cid, d);
      else if (d instanceof Blob) {
        this.blobs++;
        d.arrayBuffer().then((ab) => room.message(cid, ab));
      } else room.message(cid, new Uint8Array(0)); // text frames are not part of the protocol
    });
    const gone = () => {
      if (!this.anon.has(cid)) return;
      this.anon.delete(cid);
      room.disconnect(cid);
      if (!room.running) this.sleep();
    };
    server.addEventListener("close", gone);
    server.addEventListener("error", gone);
    if (!this.beat) this.beat = setInterval(() => this.report(), HEARTBEAT_MS);
    return new Response(null, { status: 101, webSocket: client });
  }

  private sleep() {
    if (this.beat) clearInterval(this.beat);
    this.beat = null;
    this.report();
    this.flush();
  }

  private report() {
    if (!this.room) return;
    const reg = this.env.REGISTRY.get(this.env.REGISTRY.idFromName("global"));
    const body = JSON.stringify({ id: this.id, mode: this.room.mode, players: this.room.players });
    this.ctx.waitUntil(reg.fetch("https://registry/report", { method: "POST", body }).then(() => undefined, () => undefined));
  }

  /** Daily boards: best tier and Re-Seeds per player, batched into one D1 write every 15 s. */
  private record(cid: number, name: string, tier: number, reseed: boolean) {
    const player = this.anon.get(cid);
    if (!player || !this.room) return;
    const r = this.dirty.get(player) ?? { player, mode: this.room.mode, name, tier: 0, reseeds: 0 };
    r.name = name;
    r.tier = Math.max(r.tier, tier);
    if (reseed) r.reseeds++;
    this.dirty.set(player, r);
    if (!this.flushT) this.flushT = setTimeout(() => this.flush(), FLUSH_MS);
  }

  private flush() {
    if (this.flushT) clearTimeout(this.flushT);
    this.flushT = null;
    if (!this.dirty.size) return;
    const rows = [...this.dirty.values()];
    this.dirty.clear();
    const d = day();
    const now = Date.now();
    const stmt = this.env.DB.prepare(
      `INSERT INTO daily_board (day, mode, player, name, best_tier, reseeds, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
       ON CONFLICT (day, mode, player) DO UPDATE SET
         name = excluded.name,
         best_tier = CASE WHEN excluded.best_tier > daily_board.best_tier THEN excluded.best_tier ELSE daily_board.best_tier END,
         reseeds = daily_board.reseeds + excluded.reseeds,
         updated_at = excluded.updated_at`,
    );
    this.ctx.waitUntil(
      this.env.DB.batch(rows.map((r) => stmt.bind(d, r.mode, r.player, r.name, r.tier, r.reseeds, now))).then(
        () => undefined,
        () => undefined,
      ),
    );
  }
}
