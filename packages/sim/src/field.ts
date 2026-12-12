import { ERAS, GRASSES, MAX_TIER, MODES, type Mode, TIERS, tierDef, tierForMass, Feature } from "./tables";
import { T } from "./tuning";
import { TileStore, quantDir } from "./tiles";
import { rasterRing, rasterStroke, q16 } from "./raster";
import { ClassCache, PLAIN_SEED, classAt, classAtTile, isGrass, obstaclesInBox, ringAt, SOLID, spawnNear, spawnPoint, type Obstacle, ObstacleKind } from "./world";
import { mulberry32 } from "./rng";
import { NAME_MAX } from "./names";

export interface Input {
  /** Desired heading (radians). */
  angle: number;
  /** 0..1; 0 means "let go". */
  throttle: number;
  burst: boolean;
  eject: boolean;
  emote: number;
}

export interface TrailCar {
  x: number;
  y: number;
  heading: number;
  px: number;
  py: number;
}

export interface Mower {
  id: number;
  name: string;
  bot: boolean;
  color: number;
  stars: number;
  x: number;
  y: number;
  heading: number;
  angVel: number;
  speed: number;
  mass: number;
  tier: number;
  bestTier: number;
  /** Highest tier reached since this mower last spawned; dropping below it and climbing back is quiet. */
  lifeTier: number;
  input: Input;
  shieldUntil: number;
  burstUntil: number;
  tailwindUntil: number;
  evolveUntil: number;
  evolveFrom: number;
  nextAction: number;
  obstacleReady: number;
  bedReady: number;
  slamReady: number;
  craterAt: number;
  stripeLine: number;
  stripeDist: number;
  stripeMult: number;
  /** Stroke being built: start point (quantised), tick count, heading at start. */
  sx: number;
  sy: number;
  sTicks: number;
  sHeading: number;
  sMowing: boolean;
  /** Cord (T2) path points, and trailing cars (T14 cart, T15 train). */
  cord: number[];
  cars: TrailCar[];
  emote: number;
  emoteAt: number;
  spawnedAt: number;
  tilesCut: number;
  lastCut: number;
  crawling: boolean;
  /** Mass gained this tick, for the client's crunch meter. */
  gained: number;
}

export interface Stroke {
  id: number;
  /** 0 = capsule (x0,y0)-(x1,y1) width w; 1 = annulus centre (x0,y0) radii x1..y1 */
  kind: 0 | 1;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  w: number;
  dir: number;
  tick: number;
  /** Tier of the mower when it cut, so clients skip the same uncuttable tiles. */
  tier?: number;
}

export interface Pile {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  mass: number;
  born: number;
  owner: number;
}

export type FieldEvent =
  | { t: "evolve"; id: number; tier: number; from: number }
  | { t: "mowed"; id: number; by: number; mass: number; x: number; y: number }
  | { t: "spawn"; id: number }
  | { t: "obstacle"; id: number; obstacle: number; lost: number }
  | { t: "rockBreak"; id: number; obstacle: number }
  | { t: "bed"; id: number; lost: number }
  | { t: "burst"; id: number }
  | { t: "eject"; id: number }
  | { t: "slam"; id: number }
  | { t: "emote"; id: number; emote: number }
  | { t: "reseed"; id: number; stars: number };

export interface TrailSeg {
  owner: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  w: number;
  born: number;
  until: number;
}

const TAU = Math.PI * 2;

export function wrapAngle(a: number) {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
}

export function bodyWidth(mass: number) {
  return T.BODY_K * Math.sqrt(Math.max(mass, 1));
}

/** Deck width in world units: the table's deck (in tiles of the tier's era ring) times that ring's tile size. */
export function deckWidth(tier: number) {
  const d = tierDef(tier);
  return d.deck * (1 << d.era);
}

export function eraOf(tier: number) {
  return tierDef(tier).era;
}

/** Radius of the disc a mower mows other mowers with. */
export function reachRadius(mass: number, tier: number) {
  return Math.max(bodyWidth(mass), deckWidth(tier)) / 2;
}

export function tierProgress(mass: number, tier: number) {
  if (tier >= MAX_TIER) return 1;
  const a = tier === 1 ? T.START_MASS : TIERS[tier - 1].unlock;
  const b = TIERS[tier].unlock;
  return Math.max(0, Math.min(1, (mass - a) / (b - a)));
}

/** Body lengths per second: falls with mass, plus a bump right after each evolution and a head start at Tier 1. */
export function speedBL(mass: number, tier: number) {
  const base = T.SPEED_BL0 * Math.pow(Math.max(mass, T.START_MASS) / T.START_MASS, -T.SPEED_ALPHA);
  const p = tierProgress(mass, tier);
  // Tier 1's head start is gone by the Tier 2 threshold, so evolving is still a speed bump.
  const t1 = tier === 1 ? 1 + (T.T1_SPEED - 1) * (1 - p * p) : 1;
  return base * (1 + T.EVO_BUMP * (1 - p)) * t1;
}

export function maxSpeed(mass: number, tier: number) {
  return bodyWidth(mass) * speedBL(mass, tier);
}

export function turnRate(tier: number) {
  if (tier === 6) return T.ZERO_TURN;
  const f = (tier - 1) / (MAX_TIER - 1);
  return T.TURN_T1 * Math.pow(T.TURN_T20 / T.TURN_T1, f);
}

export function turnTau(tier: number) {
  if (tier === 6) return T.TURN_TAU_T1;
  const f = (tier - 1) / (MAX_TIER - 1);
  return T.TURN_TAU_T1 + (T.TURN_TAU_T20 - T.TURN_TAU_T1) * f;
}

export function stripeCap(tier: number) {
  return tier === 9 ? T.STRIPE_CAP_FAIRWAY : T.STRIPE_CAP;
}

export function canCut(grass: number, tier: number) {
  return grass < GRASSES.length && GRASSES[grass].minTier <= tier;
}

/** Fraction of a grass tile's mass available at this age (three stages). */
export function stageFactor(age: number, regrow: number) {
  if (age === Infinity || age >= regrow * T.STAGE_TALL) return 1;
  if (age >= regrow * T.STAGE_SHORT) return T.SHORT_MASS;
  return 0;
}

export function stageOf(age: number, regrow: number): 0 | 1 | 2 {
  if (age === Infinity || age >= regrow * T.STAGE_TALL) return 2;
  if (age >= regrow * T.STAGE_SHORT) return 1;
  return 0;
}

/** Mass one tile gives: table mass x (tile edge / the mower's own era tile edge). */
export function tileMass(grass: number, ring: number, tier: number) {
  return GRASSES[grass].mass * T.GRASS_YIELD * Math.pow(2, ring - eraOf(tier));
}

export function growthBonus(stars: number) {
  return 1 + Math.min(T.RESEED_CAP, T.RESEED_BONUS * stars);
}

export function canMow(a: { mass: number }, b: { mass: number }) {
  return b.mass <= a.mass * T.EAT_MASS_RATIO;
}

/** Fraction of circle B's area that lies inside circle A. */
export function circleCover(ax: number, ay: number, ra: number, bx: number, by: number, rb: number) {
  const d = Math.hypot(ax - bx, ay - by);
  if (d >= ra + rb) return 0;
  if (d + rb <= ra) return 1;
  if (d + ra <= rb) return (ra * ra) / (rb * rb);
  const a1 = ra * ra * Math.acos((d * d + ra * ra - rb * rb) / (2 * d * ra));
  const a2 = rb * rb * Math.acos((d * d + rb * rb - ra * ra) / (2 * d * rb));
  const a3 = 0.5 * Math.sqrt((-d + ra + rb) * (d + ra - rb) * (d - ra + rb) * (d + ra + rb));
  return (a1 + a2 - a3) / (Math.PI * rb * rb);
}

export type Threat = "prey" | "even" | "threat";
export function threatOf(me: { mass: number }, other: { mass: number }): Threat {
  if (other.mass <= me.mass * T.THREAT_RATIO) return "prey";
  if (me.mass <= other.mass * T.THREAT_RATIO) return "threat";
  return "even";
}

/**
 * Camera view width in world units: zooms out smoothly with reach, with a knee at VIEW_KNEE so the
 * mower stays 6-14% of the view width at every tier. No tile cap: past ~250 ring tiles across, the
 * lawn draws coarser texels (view.ts lawnLevel) so it never draws more than ~40k (PRD).
 */
export function viewWidth(mass: number, tier: number) {
  const reach = Math.max(bodyWidth(mass), deckWidth(tier) * 1.1) / T.VIEW_REACH0;
  if (reach <= T.VIEW_KNEE) return T.VIEW0 * Math.pow(reach, T.VIEW_P);
  return T.VIEW0 * Math.pow(T.VIEW_KNEE, T.VIEW_P) * Math.pow(reach / T.VIEW_KNEE, T.VIEW_P2);
}

export interface FieldOptions {
  seed: number;
  mode: Mode;
  /** Stripes mode: a bounded lawn of this many tiles (centred on the origin). */
  bounds?: { w: number; h: number } | null;
  bots?: boolean;
  botMin?: number;
  /** Players join at this mass instead of START_MASS (the Stripes drawing mower). */
  startMass?: number;
}

let pileSeq = 1;

export class Field {
  private classes: ClassCache | null = null;
  seed: number;
  startMass: number;
  mode: Mode;
  bounds: { w: number; h: number } | null;
  tick = 0;
  now = 0;
  dt = 1 / T.TICK_HZ;
  tiles = new TileStore();
  mowers = new Map<number, Mower>();
  piles: Pile[] = [];
  broken = new Map<number, number>();
  hay: TrailSeg[] = [];
  lanes: TrailSeg[] = [];
  strokes: Stroke[] = [];
  events: FieldEvent[] = [];
  rand: () => number;
  private nextId = 1;
  private spawnN = 0;
  /** Optional hook so the field can skip mass accounting (client mirrors). */
  authoritative = true;

  constructor(o: FieldOptions) {
    this.bounds = o.bounds ?? null;
    this.seed = (this.bounds ? o.seed | PLAIN_SEED : o.seed & ~PLAIN_SEED) >>> 0;
    this.mode = o.mode;
    this.startMass = o.startMass ?? T.START_MASS;
    this.rand = mulberry32(o.seed ^ 0x5eed);
  }

  get mowOthers() {
    return MODES[this.mode].mowOthers;
  }

  allocId() {
    // Ids travel as u16; a long-lived field wraps and skips ids still in use.
    for (;;) {
      const id = this.nextId;
      this.nextId = id >= 65535 ? 1 : id + 1;
      if (!this.mowers.has(id)) return id;
    }
  }

  /** True when a mower on this field already wears `name` (case-insensitive). */
  nameTaken(name: string) {
    const k = name.toLowerCase();
    for (const m of this.mowers.values()) if (m.name.toLowerCase() === k) return true;
    return false;
  }

  /** Names are unique per field so boards never show two of the same; a clash gets " 2", " 3"… */
  uniqueName(name: string) {
    if (!this.nameTaken(name)) return name;
    for (let i = 2; ; i++) {
      const sfx = ` ${i}`;
      const c = [...name].slice(0, NAME_MAX - sfx.length).join("").trimEnd() + sfx;
      if (!this.nameTaken(c)) return c;
    }
  }

  /** `near`: a player mower to spawn beside (a party link's friend); bots are never a target. */
  spawn(name: string, opts: Partial<Mower> = {}, near = 0): Mower {
    const f = near ? this.mowers.get(near) : undefined;
    const p = this.bounds
      ? { x: 0, y: this.bounds.h * 0.3 }
      : ((f && !f.bot ? spawnNear(this.seed, this.spawnN++, f.x, f.y, T.PARTY_SPAWN_DIST + bodyWidth(f.mass)) : null) ?? spawnPoint(this.seed, this.spawnN++, 0));
    const id = opts.id ?? this.allocId();
    const m: Mower = {
      id,
      name: this.uniqueName(name),
      bot: false,
      // The first mower on a field (you, solo) wears the hero tomato red.
      color: (id + 7) % 8,
      stars: 0,
      x: q16(p.x),
      y: q16(p.y),
      heading: this.rand() * TAU - Math.PI,
      angVel: 0,
      speed: 0,
      mass: this.startMass,
      tier: tierForMass(this.startMass),
      bestTier: tierForMass(this.startMass),
      lifeTier: tierForMass(this.startMass),
      input: { angle: 0, throttle: 0, burst: false, eject: false, emote: 0 },
      shieldUntil: this.now + T.SHIELD_TIME,
      burstUntil: 0,
      tailwindUntil: 0,
      evolveUntil: 0,
      evolveFrom: 0,
      nextAction: 0,
      obstacleReady: 0,
      bedReady: 0,
      slamReady: 0,
      craterAt: 0,
      stripeLine: 0,
      stripeDist: 0,
      stripeMult: 1,
      sx: 0,
      sy: 0,
      sTicks: 0,
      sHeading: 0,
      sMowing: false,
      cord: [],
      cars: [],
      emote: 0,
      emoteAt: -10,
      spawnedAt: this.now,
      tilesCut: 0,
      lastCut: 0,
      crawling: false,
      gained: 0,
      ...opts,
    };
    m.input.angle = m.heading;
    m.stripeLine = m.heading;
    m.sx = m.x;
    m.sy = m.y;
    m.sHeading = m.heading;
    m.tier = tierForMass(m.mass);
    m.bestTier = Math.max(m.bestTier, m.tier);
    m.lifeTier = m.tier;
    this.mowers.set(id, m);
    this.events.push({ t: "spawn", id });
    return m;
  }

  remove(id: number) {
    this.mowers.delete(id);
  }

  setInput(id: number, input: Partial<Input>) {
    const m = this.mowers.get(id);
    if (!m) return;
    Object.assign(m.input, input);
  }

  step() {
    this.tick++;
    this.now = this.tick * this.dt;
    this.strokes.length = 0;
    this.events.length = 0;
    for (const m of this.mowers.values()) m.gained = 0;
    for (const m of this.mowers.values()) this.moveMower(m);
    for (const m of this.mowers.values()) this.cut(m, false);
    if (this.mowOthers) this.mowersVsMowers();
    this.stepPiles();
    for (const m of this.mowers.values()) this.growth(m);
    if (this.tick % (T.TICK_HZ * 10) === 0) this.housekeeping();
  }

  /**
   * Jump the clock forward without simulating, for a field that slept with no
   * players. Regrowth is computed from mow times, so the lawn catches up on
   * its own; nothing moves while no one is watching.
   */
  advance(seconds: number) {
    const n = Math.max(0, Math.round(seconds / this.dt));
    if (!n) return;
    this.tick += n;
    this.now = this.tick * this.dt;
    this.housekeeping();
  }

  private housekeeping() {
    this.tiles.evict(this.now);
    for (const [id, until] of this.broken) if (until < this.now) this.broken.delete(id);
    this.hay = this.hay.filter((h) => h.until > this.now);
    this.lanes = this.lanes.filter((h) => h.until > this.now);
  }

  private speedMods(m: Mower) {
    let mul = 1;
    const k = ringAt(m.x, m.y);
    const s = 1 << k;
    const cls = classAtTile(this.seed, k, Math.floor(m.x / s), Math.floor(m.y / s));
    m.crawling = false;
    if (isGrass(cls) && !canCut(cls, m.tier) && m.tier !== 16 && m.tier !== 18) {
      // Uncuttable grass is a soft wall only if it is still standing.
      const age = this.tiles.age(k, Math.floor(m.x / s), Math.floor(m.y / s), this.now);
      if (stageOf(age, GRASSES[cls].regrow) > 0) {
        mul *= T.CRAWL;
        m.crawling = true;
      }
    }
    if (cls === Feature.Sand && m.tier < 16) mul *= T.SAND_SLOW;
    if (m.tier === 3) mul *= T.GAS_PUSH_SPEED;
    const w = bodyWidth(m.mass);
    if (m.tier !== 12 && this.hay.length && this.nearSeg(this.hay, m.x, m.y, w * 0.3, -1, m.id)) mul *= T.HAY_SLOW;
    if (m.tier === 10 && this.nearSeg(this.lanes, m.x, m.y, w * 0.2, m.id, -1, T.LANE_ARM)) mul *= T.STRIPER_LANE;
    if (this.now < m.burstUntil) mul *= T.BURST_SPEED;
    if (this.now < m.tailwindUntil) mul *= T.TAILWIND_SPEED;
    return mul;
  }

  /** Is the point within `pad` of a live segment owned by `owner` (or not owned by `notOwner`)? */
  nearSeg(segs: TrailSeg[], x: number, y: number, pad: number, owner: number, notOwner: number, arm = 0) {
    for (let i = segs.length - 1; i >= 0; i--) {
      const g = segs[i];
      if (g.until < this.now || this.now - g.born < arm) continue;
      if (owner >= 0 && g.owner !== owner) continue;
      if (notOwner >= 0 && g.owner === notOwner) continue;
      const dx = g.x1 - g.x0;
      const dy = g.y1 - g.y0;
      const l2 = dx * dx + dy * dy || 1;
      let t = ((x - g.x0) * dx + (y - g.y0) * dy) / l2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = x - g.x0 - dx * t;
      const ey = y - g.y0 - dy * t;
      const r = g.w / 2 + pad;
      if (ex * ex + ey * ey < r * r) return true;
    }
    return false;
  }

  private moveMower(m: Mower) {
    const dt = this.dt;
    const inp = m.input;
    let throttle = Math.max(0, Math.min(1, inp.throttle));
    let target = inp.angle;
    // Robot mower: cruise straight when you let go.
    if (m.tier === 8 && throttle < 0.05) {
      throttle = T.ROBOT_CRUISE;
      target = m.heading;
    }
    const diff = wrapAngle(target - m.heading);
    const wmax = turnRate(m.tier);
    const want = Math.max(-wmax, Math.min(wmax, diff / 0.12));
    const tau = turnTau(m.tier);
    m.angVel += (want - m.angVel) * Math.min(1, dt / tau);
    if (m.tier === 6 && Math.abs(diff) > (100 * Math.PI) / 180) {
      // Zero-turn: spin in place toward a target behind you.
      throttle = 0;
      m.speed *= 0.6;
    }
    m.heading = wrapAngle(m.heading + m.angVel * dt);

    // Actions.
    // Stripes is a drawing with a mower that never grows: nothing to spend mass on.
    if (this.mode !== "stripes") {
      if (inp.burst && this.now >= m.nextAction) this.burst(m);
      if (inp.eject && this.now >= m.nextAction) this.eject(m);
    }
    if (inp.emote) {
      m.emote = inp.emote;
      m.emoteAt = this.now;
      this.events.push({ t: "emote", id: m.id, emote: inp.emote });
      inp.emote = 0;
    }
    inp.burst = false;
    inp.eject = false;

    const vmax = maxSpeed(m.mass, m.tier) * this.speedMods(m);
    const vt = vmax * throttle;
    m.speed += (vt - m.speed) * Math.min(1, dt / T.ACCEL_TAU);
    if (this.now < m.burstUntil) m.speed = Math.max(m.speed, vmax * 0.95);

    const nx = m.x + Math.cos(m.heading) * m.speed * dt;
    const ny = m.y + Math.sin(m.heading) * m.speed * dt;
    const floats = m.tier === 16 || m.tier === 18;
    let px = nx;
    let py = ny;
    if (!floats) {
      if (this.blocked(nx, ny, m)) {
        if (!this.blocked(nx, m.y, m)) py = m.y;
        else if (!this.blocked(m.x, ny, m)) px = m.x;
        else {
          px = m.x;
          py = m.y;
          m.speed *= 0.5;
        }
      }
    }
    if (this.bounds) {
      const hw = this.bounds.w / 2 - 0.5;
      const hh = this.bounds.h / 2 - 0.5;
      px = Math.max(-hw, Math.min(hw, px));
      py = Math.max(-hh, Math.min(hh, py));
    }
    m.x = px;
    m.y = py;

    this.obstacles(m, floats);
    this.trailers(m);
  }

  private blocked(x: number, y: number, m: Mower) {
    const r = bodyWidth(m.mass) * 0.35;
    const hx = Math.cos(m.heading) * r;
    const hy = Math.sin(m.heading) * r;
    return SOLID.has(classAt(this.seed, x + hx, y + hy)) || SOLID.has(classAt(this.seed, x, y));
  }

  private obstacles(m: Mower, floats: boolean) {
    // Flower beds: no-mow zones that cost a share of mass (T.BED_COST, per mode).
    const cls = classAt(this.seed, m.x, m.y);
    const bedCost = T.BED_COST[this.mode];
    if (bedCost > 0 && cls === Feature.FlowerBed && this.now >= m.bedReady && !floats && this.now >= m.shieldUntil) {
      const lost = m.mass * bedCost;
      m.mass -= lost;
      m.bedReady = this.now + T.BED_COOLDOWN;
      this.events.push({ t: "bed", id: m.id, lost });
    }
    if (m.tier < T.OBSTACLE_TIER || floats || this.now < m.obstacleReady) return;
    const r = bodyWidth(m.mass) / 2;
    const near = obstaclesInBox(this.seed, m.x - r - 2, m.y - r - 2, m.x + r + 2, m.y + r + 2, r * T.OBSTACLE_MIN_SHARE);
    for (const o of near) {
      if (this.broken.has(o.id) || o.r < r * T.OBSTACLE_MIN_SHARE) continue;
      const d = Math.hypot(o.x - m.x, o.y - m.y);
      if (d > r * 0.8 + o.r) continue;
      if (m.tier === 11 && (o.kind === ObstacleKind.Rock || o.kind === ObstacleKind.Boulder || o.kind === ObstacleKind.HayBale)) {
        this.broken.set(o.id, this.now + T.ROCK_BREAK_TIME);
        this.events.push({ t: "rockBreak", id: m.id, obstacle: o.id });
        continue;
      }
      if (this.now < m.shieldUntil) continue;
      const lost = m.mass * T.OBSTACLE_COST;
      m.mass -= lost;
      m.obstacleReady = this.now + T.OBSTACLE_COOLDOWN;
      // Spilled clippings land behind you; the owner lock stops you re-collecting them on the spot.
      this.dropPile(o.x - Math.cos(m.heading) * (o.r + r * 1.5), o.y - Math.sin(m.heading) * (o.r + r * 1.5), lost, 0, 0, m.id);
      this.events.push({ t: "obstacle", id: m.id, obstacle: o.id, lost });
      m.speed *= 0.3;
      break;
    }
  }

  isBroken(o: Obstacle) {
    return this.broken.has(o.id);
  }

  private trailers(m: Mower) {
    const w = bodyWidth(m.mass);
    // Cord: a polyline following the path (T2).
    if (m.tier === 2) {
      const c = m.cord;
      const seg = w * 0.35;
      if (c.length < 2) c.push(m.x, m.y);
      const lx = c[c.length - 2];
      const ly = c[c.length - 1];
      if (Math.hypot(m.x - lx, m.y - ly) > seg) c.push(m.x, m.y);
      const maxPts = Math.ceil(T.CORD_LENGTH_BL / 0.35) * 2;
      while (c.length > maxPts) c.splice(0, 2);
    } else if (m.cord.length) m.cord.length = 0;

    const n = m.tier === 14 ? 1 : m.tier === 15 ? T.TRAIN_CARS : 0;
    if (m.cars.length !== n) {
      m.cars = [];
      for (let i = 0; i < n; i++) {
        const gap = (m.tier === 14 ? T.CART_GAP_BL : T.TRAIN_GAP_BL) * w * (i + 1);
        const x = m.x - Math.cos(m.heading) * gap;
        const y = m.y - Math.sin(m.heading) * gap;
        m.cars.push({ x, y, heading: m.heading, px: x, py: y });
      }
    }
    // Each car is pulled toward the hitch at the back of the one ahead (a tractrix), so the chain
    // cuts inside corners and snakes like a towed train.
    let hx = m.x;
    let hy = m.y;
    const gap = (m.tier === 14 ? T.CART_GAP_BL : T.TRAIN_GAP_BL) * w;
    for (const car of m.cars) {
      car.px = car.x;
      car.py = car.y;
      const dx = hx - car.x;
      const dy = hy - car.y;
      const d = Math.hypot(dx, dy) || 1;
      if (d > gap) {
        car.x = hx - (dx / d) * gap;
        car.y = hy - (dy / d) * gap;
      }
      car.heading = Math.atan2(dy, dx);
      hx = car.x;
      hy = car.y;
    }
  }

  private burst(m: Mower) {
    if (m.tier === 17) {
      if (this.now < m.slamReady) return;
      m.slamReady = this.now + T.SLAM_COOLDOWN;
      m.nextAction = this.now + T.ACTION_COOLDOWN;
      // Slam: mow the whole chunk you're standing on.
      const k = ringAt(m.x, m.y);
      const span = 64 << k;
      const cx = (Math.floor(m.x / span) + 0.5) * span;
      const cy = (Math.floor(m.y / span) + 0.5) * span;
      const st: Stroke = { id: m.id, kind: 0, x0: cx - span / 2, y0: cy, x1: cx + span / 2, y1: cy, w: span, dir: quantDir(m.heading), tick: this.tick };
      this.applyStroke(m, st, true);
      this.events.push({ t: "slam", id: m.id });
      return;
    }
    if (m.tier < T.BURST_TIER) return;
    const cost = m.mass * T.BURST_COST;
    if (m.mass - cost < T.START_MASS) return;
    m.mass -= cost;
    m.burstUntil = this.now + T.BURST_TIME;
    m.nextAction = this.now + T.BURST_TIME;
    this.events.push({ t: "burst", id: m.id });
  }

  private eject(m: Mower) {
    if (m.mass < T.EJECT_MIN_MASS) return;
    const cost = m.mass * T.EJECT_COST;
    m.mass -= cost;
    m.nextAction = this.now + T.ACTION_COOLDOWN;
    const w = bodyWidth(m.mass);
    const r = reachRadius(m.mass, m.tier);
    const v = w * T.EJECT_SPEED_BL;
    this.dropPile(m.x + Math.cos(m.heading) * (r + w * 0.4), m.y + Math.sin(m.heading) * (r + w * 0.4), cost, Math.cos(m.heading) * v, Math.sin(m.heading) * v, m.id);
    this.events.push({ t: "eject", id: m.id });
  }

  dropPile(x: number, y: number, mass: number, vx: number, vy: number, owner: number) {
    if (mass <= 0) return;
    this.piles.push({ id: pileSeq++, x, y, vx, vy, mass, born: this.now, owner });
  }

  /** Build strokes from each mower's path and mow them. */
  private cut(m: Mower, force: boolean) {
    m.sTicks++;
    const turned = Math.abs(wrapAngle(m.heading - m.sHeading)) > T.STROKE_TURN;
    const moved = Math.hypot(m.x - m.sx, m.y - m.sy);
    if (!(force || m.sTicks >= T.STROKE_MAX_TICKS || turned)) return;
    if (moved > 1e-6) {
      const st: Stroke = { id: m.id, kind: 0, x0: m.sx, y0: m.sy, x1: m.x, y1: m.y, w: deckWidth(m.tier), dir: quantDir(Math.atan2(m.y - m.sy, m.x - m.sx)), tick: this.tick };
      this.applyStroke(m, st, false);
      for (const car of m.cars) {
        if (Math.hypot(car.x - car.px, car.y - car.py) < 1e-6) continue;
        this.applyStroke(m, { ...st, x0: car.px, y0: car.py, x1: car.x, y1: car.y, dir: quantDir(car.heading) }, false);
      }
      if (m.tier === 12) this.hay.push({ owner: m.id, x0: m.sx, y0: m.sy, x1: m.x, y1: m.y, w: st.w * 0.35, born: this.now, until: this.now + T.HAY_LIFETIME });
      if (m.tier === 10) this.lanes.push({ owner: m.id, x0: m.sx, y0: m.sy, x1: m.x, y1: m.y, w: st.w, born: this.now, until: this.now + T.LANE_LIFETIME });
    }
    if (m.tier === 19 && this.now >= m.craterAt) {
      m.craterAt = this.now + T.CRATER_EVERY;
      const R = deckWidth(m.tier) * 0.9;
      this.applyStroke(m, { id: m.id, kind: 1, x0: m.x, y0: m.y, x1: R * T.CRATER_INNER, y1: R, w: 0, dir: quantDir(m.heading), tick: this.tick }, false);
    }
    m.sx = m.x;
    m.sy = m.y;
    m.sTicks = 0;
    m.sHeading = m.heading;
    // Car chain strokes restart from where the cars are now.
    for (const car of m.cars) {
      car.px = car.x;
      car.py = car.y;
    }
  }

  /** Mow a stroke: marks tiles and credits mass. Shared by server and worker. */
  applyStroke(m: Mower, st: Stroke, _slam: boolean) {
    // Strokes travel as float32; round first so every client rasterizes exactly what the server did.
    st.x0 = Math.fround(st.x0);
    st.y0 = Math.fround(st.y0);
    st.x1 = Math.fround(st.x1);
    st.y1 = Math.fround(st.y1);
    st.w = Math.fround(st.w);
    st.tier = m.tier;
    this.strokes.push(st);
    const now = st.tick * this.dt;
    let gain = 0;
    let cut = 0;
    if (this.classes?.seed !== this.seed) this.classes = new ClassCache(this.seed);
    const classes = this.classes;
    const tier = m.tier;
    const tiles = this.tiles;
    const bounds = this.bounds;
    const visit = (k: number, tx: number, ty: number) => {
      if (bounds) {
        const s = 1 << k;
        if (Math.abs((tx + 0.5) * s) > bounds.w / 2 || Math.abs((ty + 0.5) * s) > bounds.h / 2) return;
      }
      const cls = classes.at(k, tx, ty);
      if (!isGrass(cls) || !canCut(cls, tier)) return;
      const prev = tiles.mow(k, tx, ty, now, st.dir);
      const f = stageFactor(prev, GRASSES[cls].regrow);
      if (f > 0) {
        cut++;
        gain += f * tileMass(cls, k, tier);
      }
    };
    if (st.kind === 0) rasterStroke(st.x0, st.y0, st.x1, st.y1, st.w, visit);
    else rasterRing(st.x0, st.y0, st.x1, st.y1, visit);
    if (this.mode === "stripes") gain = 0;
    if (gain > 0) {
      const mult = st.kind === 0 ? m.stripeMult : 1;
      const g = gain * mult * growthBonus(m.stars);
      m.mass += g;
      m.gained += g;
      m.tilesCut += cut;
      m.lastCut = this.now;
    }
  }

  private stripe(m: Mower) {
    const dt = this.dt;
    const w = bodyWidth(m.mass);
    const off = wrapAngle(m.heading - m.stripeLine);
    if (Math.abs(off) > T.STRIPE_RESET_ANGLE && m.tier !== 6) {
      m.stripeDist = 0;
      m.stripeLine = m.heading;
    } else {
      m.stripeLine = wrapAngle(m.stripeLine + off * Math.min(1, dt / T.STRIPE_LINE_TAU));
      if (m.speed > 0.05 * w && this.now - m.lastCut < 0.5) m.stripeDist += (m.speed * dt) / w;
    }
    if (m.tier === 6) m.stripeLine = m.heading;
    const cap = stripeCap(m.tier);
    m.stripeMult = 1 + (cap - 1) * Math.min(1, m.stripeDist / T.STRIPE_BUILD_BL);
  }

  private growth(m: Mower) {
    this.stripe(m);
    if (m.tier >= T.DECAY_TIER) m.mass -= m.mass * T.DECAY_RATE * this.dt;
    if (m.mass < T.START_MASS) m.mass = T.START_MASS;
    const t = tierForMass(m.mass);
    if (t !== m.tier) {
      const from = m.tier;
      m.tier = t;
      // Only a new high for this life evolves (puff, chime, shield). A mower that
      // lost mass and climbs back over a threshold it already passed does not,
      // so hovering at a threshold can't farm evolution shields.
      if (t > m.lifeTier) {
        m.lifeTier = t;
        m.evolveUntil = this.now + T.EVOLVE_TIME;
        m.evolveFrom = from;
        m.shieldUntil = Math.max(m.shieldUntil, this.now + T.EVOLVE_TIME);
        m.bestTier = Math.max(m.bestTier, t);
        this.events.push({ t: "evolve", id: m.id, tier: t, from });
      }
      m.cars = [];
    }
    if (m.tier === MAX_TIER) this.reseed(m);
  }

  /**
   * Planet barber reached: restart at Tier 1 with a star and a growth bonus,
   * back in the Backyard ring (a Tier 1 mower can't cut Orbit's moon grass).
   */
  reseed(m: Mower) {
    m.stars++;
    if (!this.bounds) {
      const p = spawnPoint(this.seed, this.spawnN++, 0);
      m.x = q16(p.x);
      m.y = q16(p.y);
      m.sx = m.x;
      m.sy = m.y;
      m.speed = 0;
      m.cord = [];
      m.stripeDist = 0;
      m.spawnedAt = this.now;
    }
    m.mass = T.START_MASS;
    m.tier = 1;
    m.lifeTier = 1;
    m.shieldUntil = this.now + T.SHIELD_TIME;
    m.tailwindUntil = this.now + T.RESPAWN_TAILWIND;
    m.cars = [];
    this.events.push({ t: "reseed", id: m.id, stars: m.stars });
  }

  private mowersVsMowers() {
    const list = [...this.mowers.values()];
    for (const a of list) {
      const ra = reachRadius(a.mass, a.tier);
      for (const b of list) {
        if (a === b || !this.mowers.has(b.id) || !this.mowers.has(a.id)) continue;
        if (!canMow(a, b) || this.now < b.shieldUntil) continue;
        const rb = bodyWidth(b.mass) / 2;
        if (Math.abs(a.x - b.x) > ra + rb || Math.abs(a.y - b.y) > ra + rb) continue;
        if (circleCover(a.x, a.y, ra, b.x, b.y, rb) < T.EAT_COVER) continue;
        this.mowMower(a, b);
      }
      // Combine header: pull small mowers in front toward the header.
      if (a.tier === 13) {
        const hx = a.x + Math.cos(a.heading) * ra;
        const hy = a.y + Math.sin(a.heading) * ra;
        for (const b of list) {
          if (b === a || b.mass > a.mass * T.HEADER_MAX_RATIO) continue;
          const dx = hx - b.x;
          const dy = hy - b.y;
          const d = Math.hypot(dx, dy);
          if (d > ra * 1.6 || d < 1e-6) continue;
          const pull = Math.min(d, maxSpeed(b.mass, b.tier) * T.HEADER_PULL * this.dt);
          b.x += (dx / d) * pull;
          b.y += (dy / d) * pull;
        }
      }
    }
  }

  mowMower(a: Mower, b: Mower) {
    const gain = b.mass * T.EAT_GAIN;
    a.mass += gain;
    this.dropPile(b.x, b.y, b.mass - gain, 0, 0, a.id);
    this.events.push({ t: "mowed", id: b.id, by: a.id, mass: b.mass, x: b.x, y: b.y });
    this.respawn(b);
  }

  respawn(b: Mower) {
    const p = spawnPoint(this.seed, this.spawnN++, 0);
    b.x = q16(p.x);
    b.y = q16(p.y);
    b.sx = b.x;
    b.sy = b.y;
    b.mass = T.START_MASS;
    b.tier = 1;
    b.lifeTier = 1;
    b.speed = 0;
    b.cars = [];
    b.cord = [];
    b.stripeDist = 0;
    b.shieldUntil = this.now + T.SHIELD_TIME;
    b.tailwindUntil = this.now + T.RESPAWN_TAILWIND;
    b.spawnedAt = this.now;
  }

  private stepPiles() {
    if (!this.piles.length) return;
    const dt = this.dt;
    const keep: Pile[] = [];
    for (const p of this.piles) {
      if (p.vx || p.vy) {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        const damp = Math.exp(-4 * dt);
        p.vx *= damp;
        p.vy *= damp;
        if (Math.abs(p.vx) + Math.abs(p.vy) < 0.05) p.vx = p.vy = 0;
      }
      if (this.now - p.born > T.PILE_LIFETIME) continue;
      let taken = false;
      for (const m of this.mowers.values()) {
        if (p.owner === m.id && this.now - p.born < T.PILE_OWNER_LOCK) continue;
        const range = reachRadius(m.mass, m.tier) * (m.tier === 7 ? T.BAGGER_RANGE : 1) + bodyWidth(m.mass) * T.PILE_PICKUP_BL * 0.2;
        if (Math.abs(p.x - m.x) > range || Math.abs(p.y - m.y) > range) continue;
        if (Math.hypot(p.x - m.x, p.y - m.y) > range) continue;
        // Piles much smaller than the mower are cosmetic for it; it still collects them.
        m.mass += p.mass;
        taken = true;
        break;
      }
      if (!taken) keep.push(p);
    }
    this.piles = keep;
  }

  /** Mass leaderboard, top n. */
  top(n = 10) {
    return [...this.mowers.values()].sort((a, b) => b.mass - a.mass).slice(0, n);
  }

  eraOf(m: Mower) {
    return ERAS[eraOf(m.tier)];
  }
}
