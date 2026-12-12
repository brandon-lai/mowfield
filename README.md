# Mowfield

**Mow stripes into an endless lawn, and grow from a push reel mower to a planet-sized barber.**

Mowfield is a calm multiplayer .io game in the spirit of agar.io (the genre reference): you grow by mowing grass, size grows with the square root of mass, and bigger mowers can mow smaller ones. The calm way to play (long straight stripes) is also the efficient one.

- Play: https://mowfield.vercel.app
- Design direction: [DESIGN.md](DESIGN.md)
- Credits and licences: [CREDITS.md](CREDITS.md)
- Real names and marks, for legal review: [REAL-NAMES.md](REAL-NAMES.md)

Privacy: Mowfield has no accounts. It keeps a random anonymous ID in your browser to count sessions, and never stores your IP address.

## Run it

```bash
npm install
npm run dev          # web client on http://localhost:5250 (plays solo in a Web Worker)
npm test             # simulation tests (Vitest)
npm run typecheck
```

## How it's built

```
packages/sim    The whole game simulation, shared. Runs in a Web Worker for solo play
                and inside a Cloudflare Durable Object for online fields, behind one Host.
apps/web        Vite + React + TypeScript + PixiJS. A custom WebGL2 lawn shader, Pixi
                for mowers and effects, shadcn/ui (Base UI) for menus and dialogs.
apps/server     Cloudflare Worker + Durable Objects + D1 (Phase 2).
```

The client only ever sends steering and buttons. The simulation is authoritative wherever it runs.

## Decisions (and why)

### The name: Mowfield

This answers the PRD's first open question.

- "Lettuce Garden" is another artist's work, so we can't use it.
- "Stripes.io" is too close to Stripe and other "Stripes" brands.
- The only same-category clash was an iOS game, "Mow Field Grass Cutting Sim". Its store page returns 404 in every store checked, so it's delisted.
- mowfield.com is an unrelated donation page.

### Painterly lawn, stitched things

The PRD calls the field "knitted" once, but its lawn sections ask for dense, soft, painterly blades. So the lawn is painterly grass, and the embroidered-patch look lives in the mowers, tier badges, evolution cards and logo label. The full reasoning is in [DESIGN.md](DESIGN.md#knitted-vs-painterly-how-this-build-reads-the-prd).

### Throttle burst is locked until Tier 4

The ladder unlocks burst at Tier 4, but the controls table gives Space to everyone. We follow the ladder: the key hint shows "Space · from Tier 4" until then, and pressing it says so.

### Tile size, deck width and mass per tile

- Tile size doubles per ring (1, 2, 4, 8, 16, 32 world units).
- Deck widths in the ladder are in tiles of the mower's own ring: deck width in world units = table deck × 2^era. The Moon barber's 130-tile deck is 130 × 32 = 4,160 world units. (An earlier version of this README said world units; the code has always used ring tiles.)
- At 16:9 the 40,000-tile cap allows about 267 tiles across, and a 130-ring-tile deck that is at least 6% of the view needs over 2,000. So from about Tier 14 up, the lawn draws texels coarser than one ring tile (see "The camera keeps the mower 6–14% of the view" below). Every texel still shades from real tile state, and cut edges stay smooth because each stroke is also drawn as a line.
- **Outer tiles give mass scaled by tile edge, not area.** A ring-3 tile (8 units across) gives 8 × its table value. Flat mass per tile would make big mowers starve outward and pull them back in; area-scaled mass (64×) would explode growth. Edge-scaling keeps outer rings richer per pass, which is the outward pull the PRD wants, while growth per tier stays in a playable band.

### Mowing is broadcast as strokes

A mower's path is cut into straight strokes (segment, width, direction, time). Every client rasterises them the same way, so bandwidth grows with mowers, not tiles.

### Tile state is 3 bytes

16 bits of mow time (in 0.1 s, wrapping) and 8 bits of direction plus a mowed flag. A periodic sweep stops the time from wrapping. Regrowth stage is computed from the mow time when needed; nothing ticks per tile.

### The camera looks down at a slight angle

Brandon asked for the reference's slight bird's-eye view instead of straight down. The ground is drawn with a pitch of 0.55 rad (about 31° off vertical) and a gentle keystone (K = 0.09): rows further up the screen are a little smaller, so the lawn reads as a surface you look across. The projection lives in `packages/sim/src/view.ts`, shared by the shader, the sprites, pointer input and the server's view rectangle. `TILT_ZOOM` keeps the ground area on screen equal to the flat view, so the 40,000-tile cap still holds (tested).

### The camera keeps the mower 6–14% of the view

Checkpoint C showed the Orbit mowers filling the screen: the old camera (`VIEW0` 30, exponent 0.82) was capped at 266 ring tiles across, and T16–T20 decks are wider than that cap allows, so they took 19–75% of the view. The cap is gone and the camera has a knee instead:

- view width = 27 × reach^0.8 up to reach 8.5 (in start-mower widths), then × (reach / 8.5)^0.995 beyond it. One curve fitted to all tiers zoomed Tier 1 in by about 40%; the knee keeps Tier 1 within 5% of what checkpoint B accepted.
- The three widest sprites are drawn a little smaller than their deck reach (`ART_SCALE`: T18 0.63, T19 0.60, T20 0.53), because their art (header, train, crater ring) spans about twice the deck.
- The lawn picks a texel level `k` (each texel 2^k base tiles) so it never draws more than 250 texels across or about 40,000 in all (`lawnLevel` in `packages/sim/src/view.ts`, with hysteresis so it doesn't flicker at a boundary).
- The server sends far chunks nearest first, and a chunk with nothing mowed is sent as an empty marker (no tile bytes, at most 160 per snapshot), so an Orbit view of about 2,000 chunks streams in under 2 KB/s once settled.

Tested for every tier at three masses and four screen sizes (`host.test.ts`): the mower is 6.2–11.4% of the view width, and the lawn never draws more than 40,000 texels. Measured in the browser at DPR 2, no mower texture is ever upscaled: the largest ratio of device pixels to texture pixels is 0.99 (Tier 1 at 2560×1440), and textures go up to 1,024 px.

| Tier | Ring tile | Deck (ring tiles → world units) | Body width | Sprite | View width (world units → ring tiles) | Mower share |
| --- | --- | --- | --- | --- | --- | --- |
| 16 Mowing zeppelin | 16 | 40 → 640 | 408 | 1,260 | 11,099 → 694 | 11.4% |
| 17 Terraformer | 16 | 60 → 960 | 577 | 1,455 | 16,615 → 1,038 | 8.8% |
| 18 Orbital mower | 32 | 90 → 2,880 | 822 | 3,317 | 49,571 → 1,549 | 6.7% |
| 19 Moon barber | 32 | 130 → 4,160 | 1,163 | 4,797 | 71,471 → 2,233 | 6.7% |
| 20 Planet barber | 32 | 200 → 6,400 | 1,644 | 7,405 | 109,719 → 3,429 | 6.7% |

(At 1.3 × each tier's unlock mass, view width on the ground after the tilt.) Reaching Tier 20 starts Re-Seed straight away, so Tier 19 is the widest view anyone plays in. At that scale a mower crosses about 26 px of screen in 10 s: bigger is slower, and at Orbit you see the planet turn under you rather than a fresh stripe every second.

### Names are unique per field

Two mowers on one field never share a name: bots re-roll a clashing name, and a player who picks a taken name gets " 2", " 3" and so on, still within the 16-character cap. So a board never shows two rows that look like the same mower.

### Zen is the default mode

This answers the PRD's open question. The start screen opens on Zen ("Nobody can mow you. Just mow."), with Classic one tap away. The PRD's first success metric is whether "people stay because mowing feels good"; Zen protects that for the first session, and Classic is right there for anyone who wants stakes.

### Orbit stays

This answers the PRD's open question about ending the ladder at the Frontier.

- **Tiers 1 to 17 are real mowers and machines.** Orbit (Tiers 18 to 20) arrives only after hours of mowing.
- **It's the payoff.** It's where the camera's long zoom-out pays off: the field curves into a small planet, and the Moon barber cuts crater rings.
- **Re-Seed needs it.** Reaching Tier 20 is what starts Re-Seed, so ending at the Frontier would remove the endless loop's trigger.

The grounded feel is protected where most players spend their time.

### No mass is kept when you're mowed

This answers the PRD's open question about keeping 10%, capped at Tier 3.

- **What happens:** a mowed player respawns at Tier 1, with their best tier kept on the card, 3 s of tailwind and a 5 s spawn shield, as the PRD's own rules table says.
- **Why not keep mass:** a mass carry-over would blunt the one real stake in Classic.
- **Calm is covered elsewhere:** Zen already exists for people who don't want that stake, and Tier 3 comes back in about a minute anyway (see Measurements).

The keep share would be a single constant if playtests say otherwise.

### Monetisation: none now, cosmetic only later

Payments are out of scope, so nothing is sold. If that changes, sell only cosmetics that never touch size or speed:
- merrow thread colours;
- badge patches;
- emote sets.

Never sell body liveries, because the livery is how other players read your size class at a glance.

## Endless and sharing (Phase 4)

### Re-Seed: a new layer is a new look, on the same field

Reaching Tier 20 starts Re-Seed at once: +1 star, +5% growth per star (capped at +50%, `T.RESEED_BONUS` and `T.RESEED_CAP`), and a restart at Tier 1 on fresh Backyard grass, with the usual spawn shield and tailwind.

- **The pull-back.** The camera pulls back for 1.8 s until the lawn you were mowing is a small ball sitting on a much bigger lawn, then settles on the new one. Under reduced motion it's a 1.2 s cross-fade. A chime plays, and a card names the new layer.
- **Layers are a per-player look, not separate servers.** A layer is drawn from your star count (`stars % 5`): Backyard, Golf course, Palace garden, Moss garden, Prairie, then round again. Each has its own grass grade, flowers and paths (Golf has raked bunkers, Palace roses and gravel walks, Moss a deep velvet moss with raked gravel, Prairie wild blues and golds). The rules and the tiles are identical, so a starred player still shares a field and a party link with everyone else. Splitting players by layer would empty fields, and the PRD says "the rules stay the same but the world looks new".
- **The star** shows on your name badge and the mower card. The PRD's "new mower color" is the merrow border thread: each star re-threads the border, while the body keeps its tier livery, because the livery tells other players your size class.
- **Online**, stars are signed by the server (HMAC per count, `STAR_SECRET`) and kept in your browser; the server ignores any star count it didn't sign. Solo stars stay solo.

### Stripes mode: a drawing mower on a fixed lawn

- **The round:** 180 s on a 72 × 44 tile lawn with a fuzzy edge, floating on the page. Nothing regrows until time's up, so the picture holds.
- **The mower is a Tier 3 gas push mower (`T.STRIPES_MASS = 120`) that never grows**, with no burst or eject. Measured coverage of the lawn in one round with a tidy back-and-forth script: Tier 1 10%, Tier 3 42%, Tier 4 59%. Tier 1 can't draw anything in three minutes, and Tier 4's deck is too wide for detail. `test/drawing.test.ts` checks that the mower stays Tier 3 and covers between 35% and 90% of the lawn.
- **Solo only**, in the Web Worker: a drawing is yours, and Stripes uses no server time.
- **At the end:** a preview, a "Signed as" name, Post to gallery, Download PNG, Mow again. Drawings always render in daylight colours, on both themes, so a gallery looks the same to everyone.
- **Smooth edges:** the picture is rendered from its tiles with a B-spline over each tile's neighbours, so diagonal passes and circles have smooth outlines instead of stairs.

### The stripe gallery, without object storage

- **A drawing is its tile grid**: two bytes a tile (direction and mowed flag, age), deflate-compressed and base64-encoded, a few KB in D1. The browser renders thumbnails and the full picture from it. The Worker renders `/og/<id>.png` (600 × 315, PNG encoded in the Worker, cached an hour) and serves `/g/<id>` as the app's own page with that drawing's `og:` tags, so a pasted link unfurls with the picture. Vercel rewrites `/g/<id>` to the Worker.
- **Featured and New tabs.** Featured, the default, shows drawings once they've been up 15 minutes (`FEATURE_DELAY_MS`), so reports land before most people see one. New shows everything at once, newest first, with a line asking people to report anything unkind.
- **Guards:**
  - posting is limited to 4 an hour and 20 a day per client key: sha256 of a secret salt, the UTC day and the address. The raw address is never stored, and the key changes every day;
  - three reports from different client keys hide a drawing until an admin looks (`REPORTS_TO_HIDE`). A reporter's own copy hides at once;
  - `POST /api/admin/gallery/<id>/hide|show`, `DELETE /api/admin/gallery/<id>` and `GET /api/admin/gallery` (reported and hidden) need the admin secret and answer 401 without it;
  - names go through the same filter as player names: capped at 16 characters, slurs and abuse refused, with a generated mower name as the fallback.

### Daily boards

`/boards` shows today's highest tier and most Re-Seeds, for Classic and Zen, top 10 each. The day is UTC, and the page says when it resets. Only online play counts: the server writes the board, so a solo game can't claim a place.

## Online play: changes from the PRD's architecture

The PRD's figure (page 12) has one Node or Bun game server per field on uWebSockets.js, servers in a few regions, and Redis for matchmaking and boards. No Node host is set up for this project, and signing up for one needs a card, so online play runs on Cloudflare instead:

| PRD | Shipped | Why |
| --- | --- | --- |
| One Node/Bun server per field, uWebSockets.js | One **Durable Object per field** (`FieldDO`), WebSockets through the Worker | Each object is single-threaded and runs near the first player, like one process per field. The game loop lives in `apps/server/src/room.ts`, which knows nothing about Cloudflare: a Node + uWebSockets.js server would feed `Room` the same way, so a move swaps only `field.ts` and `index.ts`. |
| Redis for matchmaking and the field list | One **registry Durable Object** (`RegistryDO`) | Fields report their player count on every join and leave and once a minute. The registry keeps that map in its own SQLite-backed storage (one value, one row written per change), because the production soak showed an idle registry is evicted within seconds and an in-memory map vanished with it. |
| Postgres/Redis for boards, the gallery and metrics | **Cloudflare D1** (`mowfield-db`) | Both free Supabase slots are live products, so no new project. The SQL in `apps/server/migrations` is plain SQLite that ports to Postgres (text ids, integer times, no SQLite-only types). |
| Object storage for stripe art | **No object storage.** A drawing is its compact tile grid (direction and mow time per tile, deflate-compressed) in D1; the client and the `og:image` route render the picture from it | R2 would need Brandon to enable it. A drawing is a few KB this way. |
| Servers in a few regions | Cloudflare places each field's object near whoever creates it | No region list to run. |
| Live tile state in memory | Same, and only in memory | Grass regrows within 4 minutes, so losing it on eviction is harmless. A field with nobody connected stops ticking; when someone joins it catches up from timestamps, and after 5 minutes asleep it starts fresh. Only daily boards, the gallery and the play log are persisted. |

Other server decisions:

- **Compatibility date 2026-11-20.** Newer dates deliver binary WebSocket frames as `Blob`, so the field sets `binaryType = "arraybuffer"` after `accept()` and still handles a Blob. `/health` shows per-field counters (players, bots, ticks, packets received, rejected and applied, loop gap, stalls), so a decoding fault shows up in one curl.
- **The address** is the account's workers.dev subdomain: https://mowfield-server.flockfield-server.workers.dev (`/version` serves the deployed commit). The subdomain "flockfield-server" was already the account's; only the `mowfield-server` Worker is ours.
- **Input goes out only when it changes, at most 10 times a second** (`SEND_MIN_MS = 100` in `apps/web/src/game/input.ts`). The sim runs at 30 Hz and snapshots go out at 20 Hz; 10 Hz input still lands a turn within one snapshot, and it keeps incoming messages (the free plan's request budget) down.
- **Clients send only steering and buttons.** Join carries a name, a Re-Seed star token (the server verifies it and ignores anything it didn't sign) and the party friend's id; input carries an angle, throttle and buttons. Any other message, an oversize frame or a value out of range is counted as rejected and ignored (tested in `apps/server/test/room.test.ts` and `packages/sim/test/host.test.ts`).
- **Party links put you next to your friend.** `/?party=<field>&with=<id>` joins that field and spawns you on clear grass 8 units plus the friend's body width away (`T.PARTY_SPAWN_DIST`, backyard ring only), falling back to a normal spawn.
- **Admin secret.** Moderation and the metrics summary need `Authorization: Bearer <ADMIN_SECRET>`. To rotate it: `cd apps/server && openssl rand -hex 32 | npx wrangler@4 secret put ADMIN_SECRET`.
- **Dropped sockets.** Both gate runs saw Cloudflare's edge drop a batch of sockets at once (code 1006): all 22 at about 408 s in run 1, and 9 of 22 at about 506 s in run 2. Three things handle it:
  - the client rejoins the same field by itself, up to 3 times (after 0.4, 1.5 and 4 s), and returns to the start screen only after the third failure;
  - on join the server gives each client a secret 8-byte resume key, and a rejoin that presents it takes over the same mower, keeping its mass, tier and place. A wrong key is just a new player, and the key is never broadcast;
  - the field never heard those sockets close, so run 2 left 9 "ghost" connections holding mowers and keeping the field awake. A session silent for 75 s (`IDLE_MS`; clients ping every 2 s, from a timer, so a hidden tab stays alive) is now closed. `/health` counts `reaped` and `resumed`.
- **Deploys reset fields at once** (`code_update_strategy: immediate`). Cloudflare defers Durable Object code updates until an object hibernates, but a field with players ticks every 33 ms and never does: after one deploy, the old code kept running for over 10 minutes. Tile state regrows anyway, and clients rejoin by themselves (at Tier 1, since the reset field has forgotten them).
- **Deploying the Worker** happens only from a clean tree at a pushed commit: `cd apps/server && npx wrangler@4 deploy --var GIT_SHA:$(git rev-parse HEAD)`, then `curl …/version`. Cloudflare's GitHub app (deploy on push) isn't connected, because that needs Brandon; it's an optional next step.

### Free-plan headroom

Measured on the two Phase 2 gate runs (20 headless clients plus 2 browsers on one field, 7 and 11 minutes; numbers below): the field Durable Object used 2.3 to 3.5 s of CPU per minute (`durableObjectsPeriodicGroups`), its loop ran at about 30 ticks/s with a p50/p99 gap of 32/33 ms and no stalls, and each client received 19.9 snapshots/s at 3 to 4 KB/s (p50) while sending 8.6 input messages/s.

The Workers Free limits that bind, and what fits in them:

| Limit (per day) | What uses it | Fits |
| --- | --- | --- |
| 13,000 GB-s of Durable Object duration | A field with anyone on it stays awake: 128 MB × 3,600 s = 450 GB-s per field-hour | about 29 field-hours |
| 100,000 requests | Incoming WebSocket messages count at 20:1. 8.6 msg/s is about 1,550 requests per player-hour | about 65 player-hours |
| 100,000 D1 rows written | Boards, gallery, events: a few rows per round | not the limit |
| CPU time | The loop is a `setTimeout` chain inside the field object (no alarms, so no extra requests); measured CPU is 4 to 6% of wall time with 30 to 40 mowers | not the limit |

So on Free, about 65 player-hours a day fit (for example, 8 people playing 8 hours, or a busy evening with 20 people for 3 hours), bounded by WebSocket requests first. An empty field stops ticking and is evicted, so idle time costs nothing. Halving input to 5 Hz would roughly double the player-hours, at some cost to turning feel; we kept 10 Hz.

**Workers Paid ($5/month, Brandon's call, not done):** 1M requests and 400,000 GB-s a month are included, then $0.15 per million requests and $12.50 per million GB-s, about half a cent per extra field-hour. There are no daily caps, so a launch spike degrades into a small bill instead of refused connections.

## Tuning log: changes from the PRD's starting values

The PRD says every number is a starting value. These are the ones changed or added, and why. Every rule is covered by a test in `packages/sim/test`.

| Value | PRD | Shipped | Why |
| --- | --- | --- | --- |
| Global grass yield (`GRASS_YIELD`) | 1.0 (implicit) | 0.25 | With the table's masses as written, a scripted average player reached Tier 5 in about 40 s. At 0.25 the median is 4.3 min (see below). Ratios between grasses and tier unlocks are unchanged. |
| Mass per tile in outer rings | per tile | per tile × tile edge | See above. |
| Regrowth stages | about 60 s, three stages | the grass table's own full regrow time; stubble until 40%, short (40% mass) until 100%, then tall | The grass table gives a regrow time per grass, which is more specific than the overview's "about 60 s". |
| Obstacles under a big mower (`OBSTACLE_MIN_SHARE`) | (not given) | an obstacle smaller than 8% of your radius passes under you | A Tier 6 mower was losing 15% to a sprinkler two pixels across that the player couldn't see. 8% (not 12%) keeps the Flail breaking ring-2 rocks. |
| Hazard size on screen | (not given) | at least 16 CSS px | A hazard you can be hurt by must be visible. |
| Eject minimum mass | (not given) | 30 | So a Tier 1 mower can't eject itself to nothing. |
| Flower-bed and obstacle cooldown | (not given) | 1.5 s | So one bed costs 10% once, not 10% per tick. |
| Flower-bed cost per mode (`T.BED_COST`) | 10% | Classic 10%, Zen 0, Stripes 0 | Zen is the calm default, so a bed shouldn't punish anyone there; Stripes' lawn has no beds. One table, so Brandon can change it in one place. |
| Speed | "bigger is slower" | 1.75 body lengths/s at mass 20, × (mass/20)^-0.12, +12% after each evolution | Bigger mowers move fewer body lengths per second but more ground, which keeps the camera feeling steady. |
| Tier 1 head start (`T.T1_SPEED`) | (not given) | Tier 1 is 30% faster at spawn (1.75 to 2.28 tiles/s); the extra fades with the square of Tier 1 progress and is gone at the Tier 2 threshold | Brandon found the first minute too slow. Fading it keeps the +12% bump on evolving to Tier 2, and Tier 2 still starts at least as fast over the ground and mows twice the area per second (tested in `growth.test.ts`). Measured with `RUNS=61 npx tsx packages/sim/scripts/first-minute.ts` (the tune.ts player, median of 61 seeds), solo Classic: ground speed over the first 15 s 1.6 to 1.9 tiles/s; tiles mowed at 15/30/60 s 24/54/166 to 29/72/185; Tier 2 at 23.1 to 18.4 s. Zen and a party of two move the same way; a party mows 339 to 365 tiles together in its first minute in Zen. Stripes (a fixed Tier 3) is unchanged. |
| Turn rate | "wider turns as tiers grow" | 5.2 rad/s at Tier 1 to 1.1 at Tier 20; Zero-turn 8.5 | Inertia time constant from 0.09 s to 0.32 s. |
| Outer-ring feature scale (`FEATURE_SCALE`) | (not given) | feature cells and line widths × 1, 1, 1.5, 2, 3, 4 by ring | The camera widens faster than tiles grow (a Frontier mower sees about 700 ring tiles across, a Neighborhood one about 100), so without this a mesa was a speck to the mowers that live there. |
| Obstacle radius by ring | (not given) | Rock 1.1 / 1.4 tiles, hay bale 2.2, boulder 2.0 / 2.2 | Sized so each reads at the zoom of the tiers suited to its ring. |
| Hedge and driveway width | (not given) | 2.2 and 4 tiles | Wide enough to read as a bush and a driveway with light and shadow. |
| Rivers (`RIVER`) | "rivers" | Frontier only; one long meander per 190 tiles, 8 tiles wide, with dry fords on about a quarter of their length | Endless rivers would wall off north–south travel; the fords keep every part of the ring reachable. Tested in `test/world.test.ts`. |
| Stripes-mode mower (`T.STRIPES_MASS`) | (not given) | Tier 3, fixed mass, no burst or eject | Tier 1 mows only 10% of the Stripes lawn in a round; Tier 3 mows about 42%, enough for a picture with detail. |
| Stripe bonus build | "a long straight line" | 10 body lengths to reach the cap; a turn beyond 40° resets | Long enough to feel earned, short enough to reach on a small lawn. |

## Measurements (Phase 1)

| What | Result | How |
| --- | --- | --- |
| Time to Tier 5 (PRD's first-session metric) | median 4.27 min, 7 of 7 runs; T2 0.42, T3 1.21, T4 2.09, T6 5.57 min | `RUNS=7 MIN=10 npx tsx packages/sim/scripts/tune.ts`, a scripted average player (straight passes, gentle turns, no perfect play). Target 3 to 5 min: the first era change lands in the first half of a short session, as the PRD's 5 to 20 minute sessions need. |
| Contrast (`contrast.mjs`, light and dark, 1440, 768 and 390: start, play HUD, Zen, evolution, Re-Seed card, Stripes round, gallery, boards, drawing page, 404) | 0 failing pairs across 36 game runs and every Operate page; lowest 5.88:1 (`kbd` hint on the mower card, and inactive tabs after moving them from `foreground/60` at 3.57:1 to `muted-foreground`). The ring label over the lawn and the gauge numerals are unmeasured (over canvas or SVG) and were checked by eye in both themes | |
| Sim tick | p50 0.13 ms, p99 0.50 ms | same script, 30 mowers |
| Input to visible turn | p50 9.5 ms, max 15.2 ms over 40 large steering jumps | timed from the pointer event's timestamp to the frame that draws the new heading, on the real GPU. Within one 16.7 ms frame. |
| Crunch | Tier 1 (2 tiles/s): 25 of 25 tiles got their own snip. Tier 7 (208 tiles/s): 14 snips/s at most, the rest in the rustle bed. Tier 8 (339 tiles/s): 13 snips/s. Peak 0.28 (1.0 clips); a tile waits 74 ms at most for its snip | audio stats over 11 s of play (`window.__mow.sound.stats`). Distinct snips are capped at 16 a second and varied in pitch, length and loudness; a soft band-limited rustle bed fades in from 8 tiles/s, so a wide deck sounds full rather than like a hiss. |
| Stripes read as two-tone | tone A luma 153 to 156, tone B 141, uncut 134 | sampled from a capture of back-and-forth passes |
| Frame time on the real GPU (`GPU=1`, M-series, production build) | 60 fps, p95 16.7 to 16.8 ms, no frame over 20 ms, in all six runs: 1920×1080 DPR 1, 1440×900 DPR 2 and 390×844 DPR 3 with 4× CPU throttling, each at Tier 1 and Tier 8 | median of 3 runs each, rAF intervals over 10 s of steady circling after a 2 s warm-up (`files/tools/matrix.sh`). Load averages 3.5 to 5.9, two other headless Chromes running (not tinyslam's), battery 63 to 66% after the charger came off (above the 50% rule). The first pass failed at 1440×900 DPR 2 (40 fps, p95 50 ms): 4× MSAA on the sprite layer's RenderTexture at 5+ Mpx. Sprites are alpha-edged textures, so MSAA is now off; the lawn canvas also gets a 2.6 Mpx budget (1.42× at 1440×900, blades keep their CSS size), plus a 15% step down after 1.5 s of slow frames. Lawn at full DPR 2 still dropped frames, so the budget stays. Uncapped (`--disable-gpu-vsync`), 1080p T1 runs about 110 fps. **Final run (11 December, on the 87 W charger, production build at the final commit):** Tier 1 and Orbit (Tier 19 at x = 33,000 with every bot pulled into view, 30 mowers on screen) at 1920×1080 DPR 1 and 1440×900 DPR 2: 60 fps, p95 16.7 to 16.8 ms. 390×844 DPR 3 with 4× CPU throttling: Tier 1 60 fps; Orbit crowded first measured **8 to 14 fps** (p95 100 to 183 ms). A CPU profile put it on the main thread: the client mirror re-evaluated the world's noise (`classAtTile`) and the chunk map for every tile under 30 decks hundreds of tiles wide. A per-chunk class cache (`ClassCache`, tested equal to the uncached lookup) and a one-entry chunk memo took it to **59.7 fps, p95 16.7 ms** (median of 3; load 3.6 to 5.4, two other builds' headless Chromes running). The server's `Field.applyStroke` uses the same cache. Evidence `files/timing-final.jsonl`. |

## Measurements (Phase 2)

The gate: "20 real players can share a server with no visible lag." Run 2 is the one that counts; run 1 was cut short when the edge dropped every socket at about 408 s, which is what led to the automatic rejoin. Evidence for both runs is in the build's session files (`gate2/run1`, `gate2/run2`: load.json, soak.json, health.jsonl, captures).

**Run 2:** 11 December, 00:20 to 00:32 EST, field `classic-gr0020`, against production (Vercel web, workers.dev server). 20 headless clients (`apps/server/scripts/load.ts`: steer, a 90° turn every 4 to 7 s, ping every 2 s) for 643 s, plus two real Chrome windows on the GPU, joined by party link, for 620 s. The Mac was on its charger; load average 3.8, with another build's two headless Chromes running.

| What | Result |
| --- | --- |
| Server tick (Durable Object) | about 30 ticks/s for the whole run; loop gap p50 32 ms, p99 33 ms; 0 stalls. The Workers runtime freezes `performance.now()` inside a request, so the in-object tick time reads 0. The same code under Node (`npx tsx apps/server/scripts/bench.ts 20 60`, 20 players and 10 bots) takes p50 0.44 ms, p99 1.6 ms of the 33 ms budget, and at the PRD's 80 players p50 1.3 ms, p99 5.0 ms (max 25 ms). |
| CPU | 2.6 to 3.5 s per minute with 22 clients (4 to 6% of one core) |
| Snapshot interval, per client | p50 37 ms, p95 112 ms, p99 145 ms, max 377 ms (n = 255,752; 20 Hz is 50 ms). The spread is the internet path to the edge, not the server, whose loop never gapped past 33 ms at p99. |
| Bytes per client | p50 4.2 KB/s, max 10.3 KB/s (more mowers in view raises it) |
| Ping RTT | p50 33 ms, p95 118 ms, max 328 ms |
| Input to response | from sending a 90° turn to the first snapshot showing the mower turning: p50 127 ms, p95 250 ms, max 413 ms. That is RTT plus the sim's turning inertia plus up to one snapshot. The browser itself turns your own mower at once (client-side prediction; within one frame, see Phase 1). |
| Inputs | 122,493 received, 122,493 applied, 0 rejected |
| Browsers | browser A: frame time p50 and p95 16.7 ms (60 fps) the whole run. A tracked B's mower over 25,018 frames: per-frame step p50 0.15, p99 0.45, max 1.06 units; 34 frames (0.14%) stepped more than 5× the median. The largest is about 7 frames' worth of travel: a catch-up after a late snapshot, not a teleport. |
| Drops | at about 506 s the edge dropped 7 load clients and both browsers at once (1006). All 9 rejoined the same field within seconds. That run exposed the ghost sessions and the Tier 1 restart, both fixed since (above). |

**What only real players can show:** whether 127 ms from turn to seen-turning feels laggy to the person watching you (your own mower turns at once), how often the edge drops sockets on home Wi-Fi and phones, and whether 20 people actually cluster on one field or spread out.

## Out of scope

From the PRD: accounts, logins, payments, native apps, chat and teams. Seasons and the daily community reveal aren't in any phase, so they're next steps.
