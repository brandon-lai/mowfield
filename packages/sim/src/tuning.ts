// Every tunable number that is not a PRD table value. README "Tuning log" lists
// each change from the PRD's starting values and why.

export const T = {
  /** Sim tick (PRD: 30 Hz) and snapshot rate (PRD: 20 Hz). */
  TICK_HZ: 30,
  SNAPSHOT_HZ: 20,

  START_MASS: 20,
  /**
   * Stripes mode's drawing mower: a Tier 3 gas push mower (deck 2) that never
   * grows. A Tier 1 reel (deck 1, ~1.7 tiles/s) mows about a tenth of the
   * 72x44 lawn in a round; this one about half, with lines fine enough to draw.
   */
  STRIPES_MASS: 120,
  /**
   * TUNING: one global multiplier on grass mass. The PRD's per-tile masses and
   * tier unlocks are kept as written (ratios and the visible ladder), but with
   * them as-is a scripted average player reached Tier 5 in ~40 s, far inside the
   * PRD's 5-20 minute sessions. See README "Tuning log".
   */
  GRASS_YIELD: 0.25,
  /** Body width (world units) = BODY_K * sqrt(mass). PRD: size grows with sqrt(mass). */
  BODY_K: 0.2,

  /** Speed in body lengths per second = SPEED_BL0 * (mass/START_MASS)^-SPEED_ALPHA * evolution bump (* Tier 1 head start). */
  SPEED_BL0: 1.75,
  SPEED_ALPHA: 0.12,
  /**
   * Tier 1 head start: speed x this at spawn, fading with the square of Tier 1
   * progress to x1 at the Tier 2 threshold (so the evolution bump into Tier 2
   * is unchanged). Brandon: the first minute felt too slow. Was 1 (none).
   */
  T1_SPEED: 1.3,
  /** Fraction of speed added right after an evolution, fading out across the tier. */
  EVO_BUMP: 0.12,
  /** Speed multiplier inside grass the tier can't cut yet (PRD: "slow down to a crawl"). */
  CRAWL: 0.22,
  SAND_SLOW: 0.55,
  HAY_SLOW: 0.6,
  STRIPER_LANE: 1.3,
  /** Tier 3 (gas push): "a speed bump" on top of the usual evolution bump. */
  GAS_PUSH_SPEED: 1.1,

  /** Max turn rate rad/s at Tier 1 and Tier 20 (bigger tiers turn wider). */
  TURN_T1: 5.2,
  TURN_T20: 1.1,
  ZERO_TURN: 8.5,
  /** Angular inertia time constant (s) at Tier 1 and Tier 20. */
  TURN_TAU_T1: 0.09,
  TURN_TAU_T20: 0.32,
  /** Acceleration time constant for throttle changes (s). */
  ACCEL_TAU: 0.25,

  /** Regrowth stage boundaries as a fraction of the grass's full regrow time. */
  STAGE_SHORT: 0.4,
  STAGE_TALL: 1.0,
  SHORT_MASS: 0.4,

  /** Stripe bonus. PRD: builds to 1.5x on a long straight line; sharp turns reset it. */
  STRIPE_CAP: 1.5,
  STRIPE_CAP_FAIRWAY: 2.0,
  /** Body lengths of straight mowing to reach the cap. */
  STRIPE_BUILD_BL: 10,
  /** A heading change beyond this (radians) from the running line resets the bonus. */
  STRIPE_RESET_ANGLE: (40 * Math.PI) / 180,
  /** The running line follows gentle curves with this time constant (s). */
  STRIPE_LINE_TAU: 1.2,

  /** Mowers vs mowers (PRD). */
  EAT_MASS_RATIO: 0.8,
  EAT_COVER: 0.7,
  EAT_GAIN: 0.8,
  THREAT_RATIO: 0.8,

  BURST_COST: 0.05,
  BURST_TIME: 1.0,
  BURST_SPEED: 2.1,
  BURST_TIER: 4,
  EJECT_COST: 0.02,
  EJECT_SPEED_BL: 6,
  EJECT_MIN_MASS: 30,
  ACTION_COOLDOWN: 0.35,

  OBSTACLE_TIER: 4,
  OBSTACLE_COST: 0.15,
  OBSTACLE_COOLDOWN: 1.5,
  /** Obstacles with a radius under this share of the mower's radius pass under it: too small to see at that zoom. */
  OBSTACLE_MIN_SHARE: 0.08,
  /**
   * Share of mass a flower bed costs, per mode. The PRD gives 10%; Zen is the
   * calm mode and costs nothing (pending Brandon's call); Stripes' lawn has no beds.
   */
  BED_COST: { classic: 0.1, zen: 0, stripes: 0 } as Record<"classic" | "zen" | "stripes", number>,
  BED_COOLDOWN: 1.5,

  SHIELD_TIME: 5,
  /** A party-link joiner spawns this far (world units) beyond the friend's body: a quarter of a Tier 1 view, so each sees the other at once. Not in the PRD. */
  PARTY_SPAWN_DIST: 8,
  RESPAWN_TAILWIND: 3,
  TAILWIND_SPEED: 1.5,
  EVOLVE_TIME: 1.2,

  /** Mass decay above Tier 8 (fraction per second). */
  DECAY_TIER: 9,
  DECAY_RATE: 0.001,

  RESEED_BONUS: 0.05,
  RESEED_CAP: 0.5,

  /** Clippings piles. */
  PILE_PICKUP_BL: 0.6,
  BAGGER_RANGE: 2,
  PILE_LIFETIME: 90,
  /** The mower that made a pile can't collect it for this long (s), so the 20% from a mow is really up for grabs. */
  PILE_OWNER_LOCK: 2,
  TRAIL_PILE_EVERY: 0,

  /** Stroke flushing: a mower's path is cut into straight strokes, flushed at most this many ticks apart. */
  STROKE_MAX_TICKS: 3,
  STROKE_TURN: (5 * Math.PI) / 180,

  /** Bots fill each field to this many mowers and leave as real players join. */
  BOT_MIN_FIELD: 30,
  MAX_PLAYERS: 80,

  /** Tier-specific abilities. */
  CORD_LENGTH_BL: 5,
  HEADER_PULL: 0.6,
  HEADER_MAX_RATIO: 0.35,
  HAY_LIFETIME: 25,
  LANE_LIFETIME: 60,
  /** A striper's lane only speeds it up once it's this old (s), so it can't boost on the lane it is laying. */
  LANE_ARM: 1.5,
  CART_GAP_BL: 1.05,
  TRAIN_CARS: 4,
  TRAIN_GAP_BL: 0.9,
  SLAM_COOLDOWN: 8,
  CRATER_EVERY: 2.5,
  CRATER_INNER: 0.55,
  ROBOT_CRUISE: 1,
  ROCK_BREAK_TIME: 120,

  /**
   * Camera: view width (world units) = VIEW0 * (reach/REACH0)^VIEW_P, reach =
   * max(body, deck x 1.1). Past VIEW_KNEE the view grows as reach^VIEW_P2
   * (about linear) so the mower holds its share of the screen: fitted so
   * every tier, at its lowest, middle and highest mass, draws its mower at
   * 6-14% of the view width (6.3-11.3% measured; host.test "mower is 6-14%").
   * Was 30 / 0.82 with a 266-ring-tile cap, which left T16-T20 at 19-75%.
   */
  VIEW0: 27,
  VIEW_P: 0.8,
  VIEW_KNEE: 8.5,
  VIEW_P2: 0.995,
  VIEW_REACH0: 1,
} as const;
