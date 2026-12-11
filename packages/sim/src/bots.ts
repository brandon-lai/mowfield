import { Field, type Mower, bodyWidth, canMow, reachRadius, wrapAngle, canCut } from "./field";
import { TIERS, tierDef, Grass } from "./tables";
import { T } from "./tuning";
import { classAt, isGrass, ringAt, SOLID, spawnPoint } from "./world";
import { hash2, mulberry32 } from "./rng";

/**
 * Bots (PRD): mow in straight lines, run from bigger mowers, chase smaller ones
 * nearby. They mow back-and-forth lanes, which is also what makes them read as
 * calm lawn-care rather than hunters. They wear a thread tag (Mower.bot) and
 * leave as real players join.
 */
interface BotBrain {
  lane: number;
  legStart: { x: number; y: number };
  legLen: number;
  flip: number;
  turnUntil: number;
  aim: number;
  skill: number;
  nextThink: number;
}

const FIRST = ["Clover", "Daisy", "Thistle", "Moss", "Juniper", "Fern", "Basil", "Willow", "Pepper", "Hazel", "Sorrel", "Bramble", "Tansy", "Yarrow", "Sage", "Poppy", "Rye", "Barley", "Mallow", "Aster"];
const LAST = ["Stripe", "Clip", "Trim", "Furrow", "Row", "Edge", "Patch", "Sprout", "Thatch", "Hedge", "Turf", "Bale", "Mulch", "Verge", "Sward"];

export function botName(n: number) {
  const h = hash2(0xb07, n, 1);
  return `${FIRST[h % FIRST.length]} ${LAST[(h >>> 8) % LAST.length]}`;
}

export class Bots {
  brains = new Map<number, BotBrain>();
  private n = 0;
  rand: () => number;
  constructor(public field: Field, seed = 7) {
    this.rand = mulberry32(seed);
  }

  /** Keep the field at `min` mowers: add bots when short, remove them as players join. */
  balance(players: number, min: number = T.BOT_MIN_FIELD, maxTier = 8) {
    const bots = [...this.field.mowers.values()].filter((m) => m.bot);
    const want = Math.max(0, min - players);
    while (bots.length < want) bots.push(this.add(maxTier));
    while (bots.length > want) {
      // Leave quietly: the smallest bot goes first so leaderboards don't jump.
      bots.sort((a, b) => a.mass - b.mass);
      const b = bots.shift()!;
      this.field.remove(b.id);
      this.brains.delete(b.id);
    }
  }

  add(maxTier = 8): Mower {
    const n = this.n++;
    // A spread of sizes so a new player meets prey and threats right away, weighted small.
    const r = this.rand();
    const tier = Math.max(1, Math.min(maxTier, 1 + Math.floor(Math.pow(r, 1.6) * maxTier)));
    const lo = tier === 1 ? T.START_MASS : TIERS[tier - 1].unlock;
    const hi = TIERS[tier]?.unlock ?? lo * 2;
    const mass = lo + (hi - lo) * this.rand() * 0.8;
    const ring = tierDef(tier).era;
    const p = spawnPoint(this.field.seed, 5000 + n, Math.min(ring, 5));
    // Re-roll a clashing name first; Field.spawn's numeric suffix is only the last resort.
    let name = botName(n);
    for (let k = 1; k < 24 && this.field.nameTaken(name); k++) name = botName(n + k * 7919);
    const m = this.field.spawn(name, { bot: true, mass, x: p.x, y: p.y, shieldUntil: 0 });
    m.tier = tier;
    m.bestTier = tier;
    this.brains.set(m.id, {
      lane: this.rand() * Math.PI,
      legStart: { x: m.x, y: m.y },
      legLen: 14 + this.rand() * 20,
      flip: 0,
      turnUntil: 0,
      aim: m.heading,
      skill: 0.55 + this.rand() * 0.4,
      nextThink: 0,
    });
    return m;
  }

  step() {
    const f = this.field;
    for (const m of f.mowers.values()) {
      if (!m.bot) continue;
      let b = this.brains.get(m.id);
      if (!b) {
        b = { lane: this.rand() * Math.PI, legStart: { x: m.x, y: m.y }, legLen: 18, flip: 0, turnUntil: 0, aim: m.heading, skill: 0.7, nextThink: 0 };
        this.brains.set(m.id, b);
      }
      if (f.now < b.nextThink) continue;
      b.nextThink = f.now + 0.1 + (1 - b.skill) * 0.15;
      this.think(m, b);
    }
  }

  private think(m: Mower, b: BotBrain) {
    const f = this.field;
    const w = bodyWidth(m.mass);
    const reach = reachRadius(m.mass, m.tier);
    let aim = b.aim;
    let throttle = 0.72 + 0.2 * b.skill;
    let burst = false;

    // Threats and prey.
    let flee: Mower | null = null;
    let fleeD = Infinity;
    let prey: Mower | null = null;
    let preyD = Infinity;
    if (f.mowOthers) {
      for (const o of f.mowers.values()) {
        if (o === m) continue;
        const d = Math.hypot(o.x - m.x, o.y - m.y);
        const oReach = reachRadius(o.mass, o.tier);
        if (canMow(o, m) && d < oReach * 3 + w * 4 && d < fleeD) {
          flee = o;
          fleeD = d;
        } else if (canMow(m, o) && f.now >= o.shieldUntil && d < reach * 5 + w * 3 && d < preyD) {
          prey = o;
          preyD = d;
        }
      }
    }

    if (flee) {
      aim = Math.atan2(m.y - flee.y, m.x - flee.x);
      throttle = 1;
      if (fleeD < reachRadius(flee.mass, flee.tier) * 1.6 && m.tier >= T.BURST_TIER && this.rand() < 0.12 * b.skill) burst = true;
      b.legStart = { x: m.x, y: m.y };
    } else if (prey && this.rand() < b.skill) {
      // Lead the target a little.
      const lead = 0.4;
      const tx = prey.x + Math.cos(prey.heading) * prey.speed * lead;
      const ty = prey.y + Math.sin(prey.heading) * prey.speed * lead;
      aim = Math.atan2(ty - m.y, tx - m.x);
      throttle = 1;
      if (preyD < reach * 2.2 && m.tier >= T.BURST_TIER && this.rand() < 0.06 * b.skill) burst = true;
      b.legStart = { x: m.x, y: m.y };
    } else {
      // Mow lanes: straight legs, then turn around one deck over.
      const leg = Math.hypot(m.x - b.legStart.x, m.y - b.legStart.y);
      if (f.now >= b.turnUntil && leg > b.legLen * w) {
        b.flip ^= 1;
        b.turnUntil = f.now + 1.2;
        b.legStart = { x: m.x, y: m.y };
        if (this.rand() < 0.12) b.lane = this.rand() * Math.PI;
      }
      aim = b.lane + (b.flip ? Math.PI : 0);
      // Head home to the ring that suits this tier.
      const ring = ringAt(m.x, m.y);
      const want = tierDef(m.tier).era;
      if (ring !== want && !f.bounds) {
        const home = Math.atan2(-m.y, -m.x) + (ring < want ? Math.PI : 0);
        aim = home + 0.5 * Math.sin(f.now * 0.2 + m.id);
      }
    }

    // Look ahead: steer around solids, flower beds and grass we can't cut.
    const look = Math.max(w * 1.6, m.speed * 0.8);
    for (let i = 0; i < 6; i++) {
      const ang = aim + (i === 0 ? 0 : (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.55);
      const ax = m.x + Math.cos(ang) * look;
      const ay = m.y + Math.sin(ang) * look;
      const c = classAt(f.seed, ax, ay);
      const bad = SOLID.has(c) || c === 8 || (isGrass(c) && !canCut(c, m.tier) && c !== Grass.Clover);
      if (!bad) {
        if (i > 0) {
          aim = ang;
          b.lane = ((ang % Math.PI) + Math.PI) % Math.PI;
        }
        break;
      }
    }
    if (f.bounds) {
      const hw = f.bounds.w / 2 - w * 2;
      const hh = f.bounds.h / 2 - w * 2;
      if (Math.abs(m.x) > hw || Math.abs(m.y) > hh) aim = Math.atan2(-m.y, -m.x);
    }
    b.aim = aim;
    f.setInput(m.id, { angle: wrapAngle(aim + (this.rand() - 0.5) * 0.04 * (1 - b.skill)), throttle, burst });
  }
}
