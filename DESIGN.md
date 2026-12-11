---
version: alpha
name: Mowfield
description: A calm multiplayer mowing game. A painterly lawn seen from above, with cream cards and stitched badges floating over it.
colors:
  primary: "#34563b"
  on-primary: "#f9f7ee"
  page: "#f4f1e7"
  card: "#f9f7ee"
  ink: "#233323"
  ink-muted: "#4e5d4b"
  border: "#d8d1bd"
  badge: "#27452d"
  badge-thread: "#e8e3d3"
  threat: "#b8492e"
  gauge: "#e09036"
  prey: "#4a87b1"
  lawn-tall: "#6f9436"
  lawn-mowed: "#b7c86b"
  lawn-deep: "#3d6b32"
  dark-page: "#0f160f"
  dark-card: "#192018"
  dark-ink: "#ece8d9"
  dark-ink-muted: "#b4b2a0"
  dark-primary: "#abca8c"
typography:
  display:
    fontFamily: Londrina Solid
    fontSize: 32px
    fontWeight: 900
    lineHeight: 1.05
    letterSpacing: 0.01em
  label:
    fontFamily: Londrina Solid
    fontSize: 20px
    fontWeight: 900
    lineHeight: 1.05
  body:
    fontFamily: Atkinson Hyperlegible
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.5
  number:
    fontFamily: Figtree
    fontSize: 14px
    fontWeight: 700
    lineHeight: 1.2
rounded:
  control: 12px
  card: 20px
  pill: 999px
spacing:
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 24px
components:
  card-float:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink}"
    rounded: "{rounded.card}"
    padding: 16px
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.control}"
    height: 56px
  icon-button:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    size: 44px
  logo-label:
    backgroundColor: "{colors.badge}"
    textColor: "{colors.badge-thread}"
    rounded: "{rounded.pill}"
---

# Mowfield design

## What it is

Mowfield is a calm .io game: you mow an endless lawn, grow from a push reel mower to a planet-sized barber, and leave two-tone stripes behind you. The lawn is the product. Everything else floats over it and stays small.

## Surface modes

| Surface | Mode | What that means here |
| --- | --- | --- |
| Start screen and play (`/`, `/p/<party>`) | Experience | The lawn fills the screen. The UI is a few cream cards at the edges. Nothing flashes. |
| Stripes round (`/`, mode Stripes) | Experience | The fixed lawn floats on the page with its fuzzy edge; a timer chip and the mower card are the only UI. The end dialog is the one Operate moment. |
| Stripe gallery (`/gallery`) | Operate | A plain grid of drawings rendered from their tile grids, with report and share. |
| One drawing (`/g/<id>`) | Operate, art first | The drawing floats on the page at up to 896 px wide, with no card around it, like the start lawn. Title, share, download and report sit above it. |
| Daily boards (`/boards`) | Operate | Tables, tabular numbers, today's date, a refresh time. |

### The Operate pages share one shell

Gallery, a drawing and the boards use `PageShell`: the stitched logo label (compact under 480 px), Gallery and Boards links with `aria-current` and 44 px targets, the theme button, and a primary Mow button back to the lawn. There's no lawn behind them: these are pages you scan, so they sit on the plain cream page, and the drawings themselves are the colour. A drawing is never boxed twice: thumbnails sit straight on their cream card with their own fuzzy lawn edge (no outline, since the edge is the frame), and the large drawing has no card at all. Drawings render in daylight colours on both themes, so a picture looks the same to everyone.

### Re-Seed layers

Each layer is a grade of the same painterly lawn, not a new art set: Golf course is cool emerald and short with raked sand bunkers, Palace garden a deep blue-leaning green with roses and gravel walks, Moss garden a very short velvet moss with raked gravel, Prairie a long dry gold-green with wild blues and golds. The rings' own grasses (wheat, giant grass, moon moss) keep their colours, so the ring still tells you where you are. The pull-back is the one authored moment of the endless loop (1.8 s); under reduced motion it's a 1.2 s cross-fade.

## Scene sentence

Someone on a sofa or at a desk in the evening, phone or laptop, wanting ten quiet minutes that feel like mowing a real lawn on a Sunday morning: soft daylight, warm paper, no neon.

Light is the default because the reference world (a lawn in daylight on a cream page) is a daylight world. The PRD asks for a dark theme too; it's the same lawn at dusk (deeper greens, a darker page), with its own tokens, not an inverted light theme.

## The world

The PRD pins the look, so it wins outright: a painterly top-down lawn floating on a warm cream page, and embroidered patches for everything that's a "thing you own" (mowers, tier badges, evolution cards, the logo label).

The audience's world, for the details: garden-centre seed packets, sports-ground stripe patterns, iron-on embroidered patches, scout badges, allotment labels and hand-painted shed signs. The embroidered patch carries the mechanism best: you collect tiers like badges.

### Knitted vs painterly: how this build reads the PRD

The overview says "an endless knitted field" and Phase 1 says "stitched field rendering", but the visual-direction and lawn sections say the lawn should be "dense, soft, painterly blades … not hard-edged pixel art", and they give the stitched patch look to the mower sprites, tier badges and evolution cards.

**Reading shipped:** the lawn is painterly grass; the stitch and patch look lives in the mowers, badges, evolution cards and logo label. "Knitted field" is read as the way the stripes knit the lawn together, not as a yarn texture. Reasons:

1. The lawn sections are specific and repeated; the "knitted" word appears once, in the overview.
2. A yarn-textured lawn fights the stripes. Stripes only read when the mown tone is a soft, low-contrast shift of the same blades. A knit texture would add a third pattern at the same scale.
3. The patch look is strongest where it's small and countable (a badge, a sprite), which is where the PRD places it.

Brandon saw this reading at checkpoint A and approved the direction.

## Colour

Posture: **full palette, held to two families.** The lawn carries the greens; the page and cards carry a warm cream neutral; the accents (tomato for threat, sky for prey, marigold for the gauge) appear only where they mean something.

- Neutrals are tinted warm (cream ramp, hue 85 to 97). There's no pure white or black surface.
- The page is `#F4F1E7`, a hair warmer than the PRD's `#F3F1E8` starting point, sampled to sit under the lawn's green without looking grey.
- The lawn hues were sampled from captures of the visual reference (our own screenshots, never its files), then pulled slightly less yellow. The light key runs as a big diagonal from deep green bottom-left to yellow-green top-right.
- Stripes are two tones only: the mown tone is lighter and yellower by 8 to 12% L, and its shade comes from mow direction. Measured on the start lawn: tone A luma 153 to 156, tone B 141, uncut 134.
- Threat outlines use colour **and** an arrow, so they're colourblind-safe.

Primitives live in `apps/web/src/index.css` as OKLCH (`--cream-*`, `--moss-*`, `--night-*`), and semantics are shadcn's role names. Dark tokens are on `[data-theme="dark"]`.

## Type

- **Londrina Solid** (OFL): condensed, bold and hand-drawn, for labels like "PUSH REEL MOWER", the logo and the leaderboard title. Always uppercase, weight 900.
- **Atkinson Hyperlegible** (OFL): a plain, very legible sans for names and body text.
- **Figtree** (OFL), digits only: Atkinson draws a slashed zero in every mode, which reads as "Ø" in a score. A `@font-face` named "Mowfield Figures" with `unicode-range: U+0030-0039` puts Figtree's plain, tabular digits in front of Atkinson, so letters stay Atkinson and numbers line up without slashes.
- One number rule everywhere (`lib/format.ts`): whole numbers with a comma up to 9,999, then one decimal from 10,000 ("10.0k", "1.2M").

## Shape and depth

- Cards: 20 px radius, with a thin warm ring (`--card-ring`) over a transparent border and a soft, low shadow (`--card-shadow`). They float; they're never used as layout.
- Controls: 12 px inside cards (card padding 8 + 12 = 20, concentric). Icon buttons are 44 px circles.
- Patches (mowers, badges, logo) have a thick dark merrow border, a raised rim, a running-stitch line and a soft drop shadow.

## Motion

- Ease-out family only (`--ease-out`); UI motion is 150 to 300 ms.
- The one authored moment is the **evolution**: a 1.2 s puff and chime with a patch card, no pause.
- Camera zoom eases with mass. Clouds drift slowly. Under reduced motion, cloud shadows hold still, the camera snaps gently, puffs become fades, and the Re-Seed pull-back becomes a cross-fade.
- Nothing pulses, shakes or flashes. Being mowed is a soft "fwump" and a fade, not a red flash.

## Signature

**The stripes.** Long straight passes leave lighter, yellower bands whose shade depends on direction, so going back and forth makes the classic two-tone lawn, and old stripes fade as the grass regrows.

## The lawn shader (method)

One full-screen WebGL2 fragment shader over a toroidal tile-state texture (`apps/web/src/game/lawn-shader.ts`), written for Mowfield:

- dense, upright, layered blades from hashed segments in cells about 3 px across, in three layers;
- the mown tone is the same blades laid one way, lighter and yellower, with shade set by mow direction;
- regrowth is computed per pixel from the stored mow time (stubble, short, tall), so old stripes fade without ticking anything;
- the class palette (clover, tall grass and so on) is sampled at a position warped by fBm noise, so patches have organic edges, not tile blocks;
- cloud shadows are value-noise fBm drifting slowly;
- the bounded start lawn and Stripes canvas have a fuzzy, ragged edge drawn with short upright fur;
- **the camera is tilted** (pitch 0.55 rad, keystone 0.09; `packages/sim/src/view.ts`): the shader un-projects each pixel to the ground, sprites are drawn to a texture and warped by the same projection, and labels stay upright;
- **cut edges follow the mower's path, not the tile grid.** A Tier 1 deck is one tile wide, so a threshold over the tile grid can only draw a diagonal as beads. Each cut tile also records the stroke that cut it (its heading and its offset from the stroke's line, 2 bytes, client side only), and the shader draws the union of those capsules over a 3×3 tile neighbourhood, newest on top. The server's 3-byte tiles are unchanged; a chunk that arrives already mown falls back to the smooth tile blend;
- **flower beds are painted clumps**: per clump a mound of overlapping leaves (one ellipse per small cell pointing outward, lit from the top right, with a midrib and a darker rim), then three to five five-petal flowers of one kind and varied size, each with a soft shadow, on mulch. Clumps are sized in the ring's tiles, so a bed keeps its look as the camera zooms out.
- **every other world feature is drawn from its true shape**, not from the tile classes. `apps/web/src/game/world-glsl.ts` is an exact GLSL port of the sim's feature placement (the same integer hash, value noise, ring test and feature cells, with the tables written in from the sim at build time), so the shader knows each hedge's spine, each pond's ellipse and each mesa's outline per pixel and can light it. The tile-class texture smeared these into blobs once the camera was far out. Light comes from the top right; a raised thing of height h is visible at p when its base is at p + (0, h), the same oblique cue the camera uses:
  - **hedges** (2.2 tiles wide) are a clipped bush: a leaf-clump top lit as a dome, a darker near face, and a shadow thrown down-left;
  - **driveways** are poured concrete in slabs with joints and stains, straight-edged;
  - **ponds** have a sandy shore, wet mud, water that darkens with depth, the bank's shadow on the sunny side, a bright edge line and slow drifting reflections;
  - **wildflowers** in Estate grass are camera-relative scattered blooms that only show on tall grass, so mowing clears them;
  - **fences** are two round rails and square posts with sunlit caps, standing up off the ground, with shadows;
  - **hay bales** (a sprite) are domed straw with the rolled spiral and a soft shadow;
  - **rivers** in the Frontier are long east–west meanders (one every 190 tiles) with a pebble bank, mud, flowing streaks and shading; they dry up at fords so you can always cross north–south;
  - **mesas** have a flat shrubby top, a banded cliff on the near side and a long shadow;
  - **Orbit** has moon-dust craters (a lit far wall, a shadowed near wall and a raised lip) and small decorative craters pressed into the moss; as the camera reaches deep into Orbit, the far edge of the view bends into a horizon with a thin atmosphere and stars, so the field reads as a small planet. The horizon is screen-space only; it never hides a mower.

No code was taken from anywhere; the methods are listed in CREDITS.md.

## Icons

Chunky, hand-drawn SVG icons with dark outlines and flat warm fills (sound, theme and menu), drawn for Mowfield in `components/game/HandIcons.tsx`. Mower art (all 20 tiers) is drawn in code in `apps/web/src/game/art/mowers.ts`.

**Each tier wears its own livery.** The tier sets a mower's colours (`tierColor` in `art/mowers.ts`), not the player: a red-and-cream Robot, a blue Gas push. Your eye learns what size class is coming at you from its colour before you can read its shape, and the play sprite, the tier badge, the evolution card and the contact sheet all show the same mower. Before checkpoint C every mower in play was drawn in one cream livery, which hid that. Who's who is carried by the name label under each mower.

## Craft-floor conventions and waivers

- Every colour after the token block is a token.
- Mower art and the shader use literal colours because they're art, not UI. They're listed in the art files, not in components.
- sloplint gate 20 ("no Hallmark stamp") is hallmark bookkeeping, a known false positive.
- sloplint gate 67 (tracked caps): the PRD pins a condensed, bold, all-caps display face for labels like "PUSH MOWER". The class is `display-caps`, it's the display face itself and is tracked 0.01em, which is the gate's own legal case ("a control on a page whose display is itself uppercase, tracked 0.04em or less").
- transitions-agent scores 63 (71 before the gallery and boards added more usage sites). Its five "untransitioned overlay" findings are at the usage sites; the shared `ui/dialog` and `ui/tooltip` wrappers fade and zoom from 0.97 to 0.98 on open, with a faster exit (`--dur-exit` 100 ms, tooltip close `--dur-micro` 80 ms). The scanner doesn't follow the wrapper or read CSS-variable durations. Its "tabs sliding" suggestion is declined on purpose: the Featured/New and Classic/Zen switches are two-tab controls driven by arrow keys as often as by pointer, so the active fill cross-fades in 150 ms rather than sliding.
- The sprite canvas runs without MSAA and the lawn canvas has a pixel budget; see the frame-time row in the README.
- sloplint gate 62 on `[data-starting-style]`/`[data-ending-style]` is a Base UI false positive; those attributes only exist while animating.

- Leaving a run is destructive, so it asks first ("Leave the field?", with "Keep mowing" focused), and the logo is only a label during play, never a link a stray thumb can hit.
- The arrow keys steer (screen direction, full throttle while held), so the game is playable without a pointer.
- Mower name labels never overlap: each frame they're placed greedily (yours, then threats, then bigger mowers), and a label that would collide, or sit on your own mower, hides for that frame.
- The night grade lifts mown grass (tone B a little more) so the signature two-tone survives the dark theme.
- On a portrait screen the Stripes lawn stands upright (44 × 72 tiles instead of 72 × 44), so the drawing fills the phone. Drawings keep their own aspect, and the gallery and og:image fit them.

## Fresh-eyes review

One reviewer with no build history read the PRD, this file, craft.md, the capture matrix and contrast output, and followed better-interface. Verdict: **fix**, for one HIGH (one-tap leave with no confirmation). The whole list was fixed in one batch: the HIGH, four MEDIUMs (keyboard steering, the tiny portrait Stripes lawn, colliding name labels, faint dark-mode stripes) and five LOWs (a stretched boards card, a time value that broke across lines, middle-dot strings, a placeholder that gave an instruction, and a toast that showed an internal code). The fixes were recaptured (`files/shots/final/fix1`) and sent back for a verdict on the fixes only.

Round 2 verdict: **ship**. It found three things the fixes themselves caused, and all three were fixed in 8537b08 without a third review (the review stops at two rounds):
- **MEDIUM:** portrait 44×72 drawings sat in landscape boxes. The end dialog, gallery tiles and drawing page now take their aspect ratio from the drawing.
- **LOW:** arrow keys could steer while focus was in the menu. They now never steer inside a menu, dialog or listbox.
- **LOW:** the name placeholder read like a typed value. It now says "e.g. Clover Reel".

## Measured

Contrast and design-pass results are recorded in the README under "Verification".
