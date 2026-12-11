# Credits

Everything you see and hear in Mowfield was made for Mowfield: the lawn shader, all 20 mowers, the tier badges, the icons, the logo, the sounds and the music. Nothing was downloaded, traced or copied from another game.

## Visual inspiration (inspiration only, no assets used)

- **The Yard** by Sam Dunn (samdunn.org/yard): the look of the lawn, the stripes, the cream cards, the icon style and the logo badge. Colours were picked by eye from our own screenshots of it. None of its images, code, shaders, fonts or sounds were used, and its source was never read.
- **"Lettuce Garden" by @ManZonex** on X: the embroidered-patch look of mowers and tier badges, and the contrast of tall and mowed grass. None of its images were used.
- **agar.io**: the genre (grow by eating, size by the square root of mass).

## Fonts (SIL Open Font License 1.1)

- **Londrina Solid** by Marcelo Magalhães, via `@fontsource/londrina-solid`.
- **Atkinson Hyperlegible** by the Braille Institute of America, via `@fontsource/atkinson-hyperlegible`.
- **Figtree** by Erik Kennedy, via `@fontsource/figtree`, used for digits only (plain zero, tabular figures).

The OFL text ships inside each package.

## Sound and music

Every sound and the music are synthesised live with the Web Audio API in `apps/web/src/game/audio.ts`. No recordings or samples are used, so there's nothing to credit beyond the method: filtered pink-noise snips over a looped, band-limited pink-noise rustle bed for the crunch, and sine and triangle oscillators through a feedback delay for the music.

## Libraries

| Library | Licence |
| --- | --- |
| React, React DOM | MIT |
| PixiJS | MIT |
| Base UI (`@base-ui/react`) | MIT |
| shadcn/ui (copied components and CLI) | MIT |
| Tailwind CSS, tw-animate-css | MIT |
| Sonner | MIT |
| lucide-react | ISC |
| class-variance-authority | Apache-2.0 |
| obscenity (name filter and its English word list) | MIT |
| Vite, TypeScript, Vitest | MIT / Apache-2.0 |
| Cloudflare Workers runtime and Wrangler | MIT / Apache-2.0 |

## Methods

- **Blades from hashed segments** in a cell grid, the standard procedural-grass approach, written from first principles for this shader.
- **Value-noise fractal Brownian motion** (fBm) for cloud shadows and organic patch edges. The method is well known; see Inigo Quilez, "fbm" (iquilezles.org).
- **gokayfem/glsl-studies** (MIT since 30 Nov) was read for the methods behind grass, fur and cloud shadows. No code from it was copied or adapted, so its notice isn't required; it's named here because it informed the approach.
- **Square-root growth** and **mass-ratio eating** follow agar.io's well-known rules, as the PRD asks.
