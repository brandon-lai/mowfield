// The PRD's tables, as data. Every value the PRD gives is here verbatim unless a
// TUNING note in tuning.ts says otherwise. Tests in test/tables.test.ts pin them.

export type EraId = 0 | 1 | 2 | 3 | 4 | 5;

export const ERAS = [
  { id: 0, name: "Backyard", sprite: 16 },
  { id: 1, name: "Neighborhood", sprite: 32 },
  { id: 2, name: "Estate", sprite: 64 },
  { id: 3, name: "Farm", sprite: 128 },
  { id: 4, name: "Frontier", sprite: 256 },
  { id: 5, name: "Orbit", sprite: 512 },
] as const;

export interface TierDef {
  tier: number;
  era: EraId;
  name: string;
  short: string;
  unlock: number;
  /** Deck width in tiles of the tier's own era ring (see DESIGN.md, "Scale"). */
  deck: number;
  change: string;
}

export const TIERS: readonly TierDef[] = [
  { tier: 1, era: 0, name: "Push reel mower", short: "Reel", unlock: 0, deck: 1, change: "Clicky blades, tightest turning in the game" },
  { tier: 2, era: 0, name: "Corded electric mower", short: "Corded", unlock: 40, deck: 2, change: "A little orange cord trails behind" },
  { tier: 3, era: 0, name: "Gas push mower", short: "Gas push", unlock: 120, deck: 2, change: "Pull-start puff of smoke and a speed bump" },
  { tier: 4, era: 0, name: "Self-propelled mower", short: "Self-propelled", unlock: 300, deck: 3, change: "Unlocks throttle burst" },
  { tier: 5, era: 1, name: "Riding mower", short: "Riding", unlock: 800, deck: 4, change: "Can cut tall grass" },
  { tier: 6, era: 1, name: "Zero-turn mower", short: "Zero-turn", unlock: 2000, deck: 5, change: "Spins in place; turns no longer reset the stripe bonus" },
  { tier: 7, era: 1, name: "Lawn tractor with bagger", short: "Bagger", unlock: 5000, deck: 6, change: "Pulls in clippings piles from twice the range" },
  { tier: 8, era: 1, name: "Robot mower", short: "Robot", unlock: 12000, deck: 6, change: "Cruise: holds a straight line when you let go" },
  { tier: 9, era: 2, name: "Fairway mower", short: "Fairway", unlock: 25000, deck: 9, change: "Stripe bonus cap rises to 2x" },
  { tier: 10, era: 2, name: "Stadium striper", short: "Striper", unlock: 50000, deck: 10, change: "Its own stripes act as speed lanes for it" },
  { tier: 11, era: 2, name: "Flail tractor", short: "Flail", unlock: 100000, deck: 12, change: "Breaks rocks with no mass penalty" },
  { tier: 12, era: 3, name: "Disc mower conditioner", short: "Disc", unlock: 200000, deck: 16, change: "Leaves hay rows that slow mowers behind it" },
  { tier: 13, era: 3, name: "Combine harvester", short: "Combine", unlock: 400000, deck: 20, change: "Can cut wheat; its header pulls small mowers in" },
  { tier: 14, era: 3, name: "Combine with grain cart", short: "Grain cart", unlock: 800000, deck: 24, change: "The towed cart also mows (two-part body)" },
  { tier: 15, era: 4, name: "Land train", short: "Land train", unlock: 1600000, deck: 30, change: "A chain of linked decks that moves like a snake" },
  { tier: 16, era: 4, name: "Mowing zeppelin", short: "Zeppelin", unlock: 3200000, deck: 40, change: "Floats over hedges and rocks" },
  { tier: 17, era: 4, name: "Terraformer", short: "Terraformer", unlock: 6400000, deck: 60, change: "Slam to mow a whole chunk at once" },
  { tier: 18, era: 5, name: "Orbital mower", short: "Orbital", unlock: 13000000, deck: 90, change: "Mows with a beam from above" },
  { tier: 19, era: 5, name: "Moon barber", short: "Moon barber", unlock: 26000000, deck: 130, change: "Cuts a full crater ring in one pass" },
  { tier: 20, era: 5, name: "Planet barber", short: "Planet barber", unlock: 52000000, deck: 200, change: "Reaching it triggers Re-Seed" },
];

export const MAX_TIER = 20;

export enum Grass {
  Clover = 0,
  Lawn = 1,
  Tall = 2,
  Wildflowers = 3,
  Wheat = 4,
  Giant = 5,
  MoonMoss = 6,
}

export interface GrassDef {
  id: Grass;
  name: string;
  mass: number;
  regrow: number;
  minTier: number;
  /** Crunch pitch multiplier for the audio layer. */
  pitch: number;
}

export const GRASSES: readonly GrassDef[] = [
  { id: Grass.Clover, name: "Clover", mass: 1, regrow: 30, minTier: 1, pitch: 1.25 },
  { id: Grass.Lawn, name: "Lawn grass", mass: 2, regrow: 60, minTier: 1, pitch: 1.0 },
  { id: Grass.Tall, name: "Tall grass", mass: 6, regrow: 90, minTier: 5, pitch: 0.85 },
  { id: Grass.Wildflowers, name: "Wildflowers", mass: 10, regrow: 90, minTier: 9, pitch: 1.1 },
  { id: Grass.Wheat, name: "Wheat", mass: 25, regrow: 120, minTier: 13, pitch: 0.7 },
  { id: Grass.Giant, name: "Giant grass", mass: 80, regrow: 180, minTier: 15, pitch: 0.55 },
  { id: Grass.MoonMoss, name: "Moon moss", mass: 300, regrow: 240, minTier: 18, pitch: 0.45 },
];

export const MAX_REGROW = 240;

/** Terrain features that are not grass. Stored in the same 4-bit cell class as grass. */
export enum Feature {
  FlowerBed = 8,
  Pond = 9,
  Path = 10,
  Hedge = 11,
  Sand = 12,
  Fence = 13,
  River = 14,
  Mesa = 15,
}

export const RINGS = [
  { id: 0, name: "Backyard", grasses: [Grass.Clover, Grass.Lawn], suited: [1, 4] },
  { id: 1, name: "Neighborhood", grasses: [Grass.Lawn, Grass.Tall], suited: [5, 8] },
  { id: 2, name: "Estate", grasses: [Grass.Tall, Grass.Wildflowers], suited: [9, 11] },
  { id: 3, name: "Farm", grasses: [Grass.Wheat], suited: [12, 14] },
  { id: 4, name: "Frontier", grasses: [Grass.Giant], suited: [15, 17] },
  { id: 5, name: "Orbit", grasses: [Grass.MoonMoss], suited: [18, 20] },
] as const;

export type Mode = "classic" | "zen" | "stripes";

export const MODES: Record<Mode, { mowOthers: boolean; label: string }> = {
  classic: { mowOthers: true, label: "Classic" },
  zen: { mowOthers: false, label: "Zen" },
  stripes: { mowOthers: false, label: "Stripes" },
};

export function tierDef(tier: number): TierDef {
  return TIERS[Math.max(1, Math.min(MAX_TIER, tier)) - 1];
}

export function tierForMass(mass: number): number {
  let t = 1;
  for (const d of TIERS) if (mass >= d.unlock) t = d.tier;
  return t;
}

export function eraTile(era: number): number {
  return 1 << era;
}

/**
 * Sprite scale per tier (default 1). The space-age machines' art (the beam
 * rig, the crater ring, the planet barber) reaches well past their decks, so
 * they are drawn smaller: each mower is about as wide as the swath it cuts
 * (visible cross-track width ~1.15x the deck).
 */
export const ART_SCALE: Readonly<Record<number, number>> = { 18: 0.63, 19: 0.6, 20: 0.53 };
export function artScale(tier: number) {
  return ART_SCALE[tier] ?? 1;
}
