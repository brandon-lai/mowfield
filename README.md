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
- Deck widths in the ladder are in base (backyard) tiles, that is, world units. This is the only reading where size from the square root of mass, the deck table and the 40,000-tile cap all hold at once.
- **Outer tiles give mass scaled by tile edge, not area.** A ring-3 tile (8 units across) gives 8 × its table value. Flat mass per tile would make big mowers starve outward and pull them back in; area-scaled mass (64×) would explode growth. Edge-scaling keeps outer rings richer per pass, which is the outward pull the PRD wants, while growth per tier stays in a playable band.

### Mowing is broadcast as strokes

A mower's path is cut into straight strokes (segment, width, direction, time). Every client rasterises them the same way, so bandwidth grows with mowers, not tiles.

### Tile state is 3 bytes

16 bits of mow time (in 0.1 s, wrapping) and 8 bits of direction plus a mowed flag. A periodic sweep stops the time from wrapping. Regrowth stage is computed from the mow time when needed; nothing ticks per tile.

### Zen is the default mode

This answers the PRD's open question. The start screen opens on Zen ("Nobody can mow you. Just mow."), with Classic one tap away. The PRD's first success metric is whether "people stay because mowing feels good"; Zen protects that for the first session, and Classic is right there for anyone who wants stakes.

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
| Speed | "bigger is slower" | 1.75 body lengths/s at mass 20, × (mass/20)^-0.12, +12% after each evolution | Bigger mowers move fewer body lengths per second but more ground, which keeps the camera feeling steady. |
| Turn rate | "wider turns as tiers grow" | 5.2 rad/s at Tier 1 to 1.1 at Tier 20; Zero-turn 8.5 | Inertia time constant from 0.09 s to 0.32 s. |
| Stripe bonus build | "a long straight line" | 10 body lengths to reach the cap; a turn beyond 40° resets | Long enough to feel earned, short enough to reach on a small lawn. |

## Measurements (Phase 1)

| What | Result | How |
| --- | --- | --- |
| Time to Tier 5 (PRD's first-session metric) | median 4.27 min, 7 of 7 runs; T2 0.42, T3 1.21, T4 2.09, T6 5.57 min | `RUNS=7 MIN=10 npx tsx packages/sim/scripts/tune.ts`, a scripted average player (straight passes, gentle turns, no perfect play). Target 3 to 5 min: the first era change lands in the first half of a short session, as the PRD's 5 to 20 minute sessions need. |
| Sim tick | p50 0.13 ms, p99 0.50 ms | same script, 30 mowers |
| Input to visible turn | p50 9.5 ms, max 15.2 ms over 40 large steering jumps | timed from the pointer event's timestamp to the frame that draws the new heading, on the real GPU. Within one 16.7 ms frame. |
| Crunch | Tier 1: 41 of 41 tiles got their own grain. Tier 6: 2,129 of 2,509. Tier 8: 2,502 of 6,109, the rest folded into the texture. Peak 0.23 (1.0 clips); scheduler lag 83 ms at most | audio stats over 20 s of play. Below about 100 tiles a second every tile has its own grain; above that, grains are spaced 9 ms apart so a wide deck sounds denser, not louder. |
| Stripes read as two-tone | tone A luma 153 to 156, tone B 141, uncut 134 | sampled from a capture of back-and-forth passes |

## Out of scope

From the PRD: accounts, logins, payments, native apps, chat and teams. Seasons and the daily community reveal aren't in any phase, so they're next steps.
