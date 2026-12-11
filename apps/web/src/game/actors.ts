import { Application, Container, Graphics, PerspectiveMesh, RenderTexture, Sprite, Text, Texture } from "pixi.js";
import { artScale, bodyWidth, deckWidth, footprint, project, TILT, MF, obstaclesInBox, threatOf, type ClientMirror, type MowerSample, type Obstacle, T } from "@mowfield/sim";
import { artExtent, mowerColor, renderCar, renderMower, shadowOf } from "./art/mowers";
import { renderEmote, renderObstacle, renderPile } from "./art/icons";

export interface Cam {
  cx: number;
  cy: number;
  wpp: number;
  width: number;
  height: number;
}

export interface ActorFrame {
  mirror: ClientMirror;
  /** Render time for other mowers (interpolated). */
  t: number;
  /** My predicted state, drawn instead of my interpolated one. */
  me: MowerSample | null;
  cam: Cam;
  time: number;
  dt: number;
  reduced: boolean;
  dark: boolean;
  showNames: boolean;
  /** Mower ids whose rock-breaking is in progress, to hide broken rocks. */
  broken: Map<number, number>;
}

const THREAT = 0xc8402f;
const PREY = 0x3d7fb5;
const SHIELD = 0xfaf8f1;
const CORD = 0xe58a2b;

const HAZARD_MIN_PX = 16;

/**
 * Texture sizes come in powers of two at or above the sprite's device pixels,
 * so a mower is never drawn from a smaller texture than it covers (up to a
 * 1024 px sprite: 2560 px wide at DPR 2 with the largest share of the view).
 */
const TEX_MAX = 1024;
function bucket(px: number) {
  let b = 16;
  while (b < px && b < TEX_MAX) b *= 2;
  return b;
}

class TexCache {
  private m = new Map<string, Texture>();
  get(key: string, make: () => HTMLCanvasElement) {
    let t = this.m.get(key);
    if (!t) {
      t = Texture.from(make());
      this.m.set(key, t);
      if (this.m.size > 400) {
        const first = this.m.keys().next().value!;
        this.m.get(first)!.destroy(true);
        this.m.delete(first);
      }
    }
    return t;
  }
}

interface MowerNode {
  root: Container;
  shadow: Sprite;
  body: Sprite;
  ghost: Sprite;
  cars: { shadow: Sprite; body: Sprite }[];
  ring: Graphics;
  emote: Sprite;
  label: Text;
  tag: Sprite | null;
  star: Sprite | null;
  trail: number[];
  seen: number;
  key: string;
}

interface Particle {
  s: Sprite;
  vx: number;
  vy: number;
  life: number;
  age: number;
  grow: number;
  a0: number;
}

/** The actor layer: a transparent Pixi canvas over the lawn. */
export class Actors {
  app = new Application();
  world = new Container();
  under = new Container();
  mowersLayer = new Container();
  fxLayer = new Container();
  labels = new Container();
  private cords = new Graphics();
  private nodes = new Map<number, MowerNode>();
  private tex = new TexCache();
  private piles = new Map<number, Sprite>();
  private obstacles = new Map<number, Sprite>();
  private obsR = new Map<number, number>();
  private obsBox = { x0: 0, y0: 0, x1: -1, y1: -1, wpp: 0 };
  private particles: Particle[] = [];
  /** The world is drawn flat into this texture, then warped onto the tilted ground. */
  private rt: RenderTexture | null = null;
  private warp: PerspectiveMesh | null = null;
  private rtKey = "";
  private soft!: Texture;
  private fleck!: Texture;
  private tagTex!: Texture;
  private starTex!: Texture;
  dpr = 1;
  /** Own mower: screen device px over its texture px (<= 1 means never upscaled). */
  upscale = 0;
  ready = false;

  async init(canvas: HTMLCanvasElement, dpr: number) {
    this.dpr = dpr;
    await this.app.init({ canvas, backgroundAlpha: 0, antialias: false, resolution: dpr, autoDensity: true, autoStart: false, width: canvas.clientWidth || 1, height: canvas.clientHeight || 1, preference: "webgl" });
    this.app.ticker.stop();
    this.world.addChild(this.under, this.cords, this.mowersLayer, this.fxLayer);
    this.app.stage.addChild(this.labels);
    this.soft = Texture.from(softDot(64));
    this.fleck = Texture.from(fleck(32));
    this.tagTex = Texture.from(threadTag(48));
    this.starTex = Texture.from(starMark(48));
    this.ready = true;
  }

  resize(w: number, h: number) {
    if (!this.ready) return;
    this.app.renderer.resize(w, h);
  }

  private mowerTex(tier: number, color: number, px: number) {
    const b = bucket(px * this.dpr);
    return {
      body: this.tex.get(`m${tier}:${color}:${b}`, () => renderMower(tier, color, b)),
      shadow: this.tex.get(`s${tier}:${b}`, () => shadowOf(renderMower(tier, 0, b))),
    };
  }

  private carTex(tier: number, color: number, px: number) {
    const b = bucket(px * this.dpr);
    return {
      body: this.tex.get(`c${tier}:${color}:${b}`, () => renderCar(tier, color, b)),
      shadow: this.tex.get(`cs${tier}:${b}`, () => shadowOf(renderCar(tier, 0, b))),
    };
  }

  private node(id: number): MowerNode {
    let n = this.nodes.get(id);
    if (n) return n;
    const root = new Container();
    const shadow = new Sprite();
    const body = new Sprite();
    const ghost = new Sprite();
    for (const s of [shadow, body, ghost]) s.anchor.set(0.5);
    shadow.alpha = 0.32;
    ghost.visible = false;
    const ring = new Graphics();
    const emote = new Sprite();
    emote.anchor.set(0.5, 1);
    emote.visible = false;
    root.addChild(shadow, body, ghost, ring);
    this.mowersLayer.addChild(root);
    const label = new Text({ text: "", style: { fontFamily: "Mowfield Figures, Atkinson Hyperlegible, system-ui, sans-serif", fontSize: 12, fontWeight: "700", fill: 0x2a3a26, stroke: { color: 0xfaf8f1, width: 3, join: "round" }, align: "center" } });
    label.anchor.set(0.5, 0);
    label.resolution = Math.max(2, this.dpr);
    this.labels.addChild(label);
    this.labels.addChild(emote);
    n = { root, shadow, body, ghost, cars: [], ring, emote, label, tag: null, star: null, trail: [], seen: 0, key: "" };
    this.nodes.set(id, n);
    return n;
  }

  private drop(id: number) {
    const n = this.nodes.get(id);
    if (!n) return;
    n.root.destroy({ children: true });
    n.label.destroy();
    n.emote.destroy();
    n.tag?.destroy();
    n.star?.destroy();
    this.nodes.delete(id);
  }

  /** Soft puff of cream dust (evolution, slam, mowed). */
  puff(x: number, y: number, size: number, n = 14, tint = 0xf3efe0, reduced = false) {
    if (reduced) n = Math.min(n, 5);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.4;
      const sp = size * (0.6 + Math.random() * 0.6) * (reduced ? 0.2 : 1);
      const s = new Sprite(this.soft);
      s.anchor.set(0.5);
      s.tint = tint;
      s.position.set(x, y);
      s.width = s.height = size * 0.5;
      this.fxLayer.addChild(s);
      this.particles.push({ s, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1.0 + Math.random() * 0.4, age: 0, grow: size * 0.9, a0: 0.55 });
    }
  }

  /** Clippings flying out the side of the deck. */
  clippings(x: number, y: number, h: number, w: number, n: number) {
    if (this.particles.length > 260) return;
    for (let i = 0; i < n; i++) {
      const side = Math.random() < 0.5 ? -1 : 1;
      const a = h + side * (Math.PI / 2 + (Math.random() - 0.5) * 0.9) + Math.PI * 0.15;
      const sp = w * (0.8 + Math.random() * 1.4);
      const s = new Sprite(this.fleck);
      s.anchor.set(0.5);
      s.rotation = Math.random() * Math.PI;
      const px = x + Math.cos(h + Math.PI) * w * 0.1 + Math.cos(h + Math.PI / 2) * side * w * 0.3;
      const py = y + Math.sin(h + Math.PI) * w * 0.1 + Math.sin(h + Math.PI / 2) * side * w * 0.3;
      s.position.set(px, py);
      s.width = s.height = w * 0.16;
      s.tint = [0xa8cb5f, 0x8fbb4c, 0xc2d978][i % 3];
      this.fxLayer.addChild(s);
      this.particles.push({ s, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0.35 + Math.random() * 0.25, age: 0, grow: 0, a0: 0.95 });
    }
  }

  private stepParticles(dt: number) {
    const ps = this.particles;
    for (let i = ps.length - 1; i >= 0; i--) {
      const p = ps[i];
      p.age += dt;
      const u = p.age / p.life;
      if (u >= 1) {
        p.s.destroy();
        ps.splice(i, 1);
        continue;
      }
      const drag = Math.exp(-dt * 4);
      p.vx *= drag;
      p.vy *= drag;
      p.s.x += p.vx * dt;
      p.s.y += p.vy * dt;
      if (p.grow) p.s.width = p.s.height = p.s.width + p.grow * dt;
      p.s.alpha = p.a0 * (1 - u) * (1 - u);
    }
  }

  frame(f: ActorFrame) {
    if (!this.ready) return;
    const { cam, mirror } = f;
    // The ground in view is the tilted camera's trapezoid (view.ts); its
    // bounding box is drawn flat into a texture, which a perspective mesh lays
    // onto the screen. Labels and emotes stay upright in screen space.
    const fp = footprint(cam.width / 2, cam.height / 2);
    const vx0 = cam.cx - fp.hx * cam.wpp;
    const vy0 = cam.cy - fp.up * cam.wpp;
    const vx1 = cam.cx + fp.hx * cam.wpp;
    const vy1 = cam.cy + fp.down * cam.wpp;
    // Texture px per world unit: enough for the magnified near edge.
    // Capped at a 4096 px texture on very large screens.
    const cap = 4096 / this.dpr;
    const kx = Math.min((1 + TILT.k) / cam.wpp, cap / (vx1 - vx0));
    const ky = Math.min((1 + TILT.k) / (TILT.c * cam.wpp), cap / (vy1 - vy0));
    this.world.scale.set(kx, ky);
    this.world.position.set(-vx0 * kx, -vy0 * ky);
    const toScreen = (x: number, y: number) => {
      const [sx, sy] = project(cam, x, y);
      return { x: sx, y: sy };
    };
    const meId = mirror.myId;
    const meS = f.me;
    this.cords.clear();

    const seen = new Set<number>();
    // Name labels compete for space after the loop: yours first, then threats, then bigger mowers.
    const cands: { n: MowerNode; pri: number }[] = [];
    let meBox: Box | null = null;
    for (const m of mirror.mowers.values()) {
      const s = m.id === meId && meS ? meS : mirror.sample(m, f.t);
      if (!s) continue;
      const reach = Math.max(bodyWidth(s.mass), deckWidth(s.tier));
      const ext = artExtent(s.tier);
      const size = reach * ext * 2 * artScale(s.tier);
      if (s.x + size < vx0 || s.x - size > vx1 || s.y + size < vy0 || s.y - size > vy1) {
        if (m.id !== meId) continue;
      }
      seen.add(m.id);
      const n = this.node(m.id);
      const px = size / cam.wpp;
      const tx = this.mowerTex(s.tier, mowerColor(s.tier, m.stars), px);
      n.body.texture = tx.body;
      n.shadow.texture = tx.shadow;
      if (m.id === meId) this.upscale = (px * this.dpr) / tx.body.width;
      n.body.width = n.body.height = size;
      n.shadow.width = n.shadow.height = size * 1.04;
      n.root.position.set(s.x, s.y);
      n.body.rotation = s.h;
      n.shadow.rotation = s.h;
      const flying = s.tier === 16 || s.tier === 18;
      const off = reach * (flying ? 0.45 : 0.11) + 3 * cam.wpp;
      n.shadow.position.set(off * 0.6, off);
      n.shadow.alpha = flying ? 0.22 : 0.4;
      // Evolution: the old machine fades out over the new one growing in (1.2 s, no pause).
      const evolving = (s.flags & MF.Evolving) !== 0 && s.evolveFrom > 0 && s.evolveFrom !== s.tier;
      if (evolving) {
        const g = this.mowerTex(s.evolveFrom, mowerColor(s.evolveFrom, m.stars), px).body;
        n.ghost.texture = g;
        n.ghost.visible = true;
        n.ghost.rotation = s.h;
        n.ghost.width = n.ghost.height = size * 0.9;
        const k = (f.time * 2.2) % 1;
        n.ghost.alpha = 0.55 * (1 - k);
        n.body.alpha = 0.6 + 0.4 * k;
      } else {
        n.ghost.visible = false;
        n.body.alpha = 1;
      }

      // Cord (Tier 2): a client-side trail of where the mower has been.
      if (s.tier === 2) {
        const tr = n.trail;
        const lx = tr[tr.length - 2];
        const ly = tr[tr.length - 1];
        const step = reach * 0.25;
        const gap = lx === undefined ? Infinity : Math.hypot(s.x - lx, s.y - ly);
        // A respawn or Re-Seed teleports the mower: start a fresh cord rather than a straight wire across the lawn.
        if (gap > reach * 8) tr.length = 0;
        if (gap > step) tr.push(s.x, s.y);
        const maxPts = 40;
        if (tr.length > maxPts * 2) tr.splice(0, tr.length - maxPts * 2);
        const bx = s.x - Math.cos(s.h) * reach * 0.95;
        const by = s.y - Math.sin(s.h) * reach * 0.95;
        this.cords.moveTo(bx, by);
        for (let i = tr.length - 2; i >= 0; i -= 2) this.cords.lineTo(tr[i] - Math.cos(s.h) * reach * 0.5, tr[i + 1] - Math.sin(s.h) * reach * 0.5);
        this.cords.stroke({ width: Math.max(reach * 0.06, 1.6 * cam.wpp), color: CORD, cap: "round", join: "round" });
      } else n.trail.length = 0;

      // Towed cars (grain cart, land-train decks).
      while (n.cars.length < s.cars.length) {
        const sh = new Sprite();
        const bd = new Sprite();
        sh.anchor.set(0.5);
        bd.anchor.set(0.5);
        sh.alpha = 0.3;
        this.mowersLayer.addChildAt(sh, 0);
        this.mowersLayer.addChildAt(bd, 1);
        n.cars.push({ shadow: sh, body: bd });
      }
      while (n.cars.length > s.cars.length) {
        const c = n.cars.pop()!;
        c.shadow.destroy();
        c.body.destroy();
      }
      s.cars.forEach((c, i) => {
        const node = n.cars[i];
        const csz = reach * 1.9;
        const ct = this.carTex(s.tier, mowerColor(s.tier, m.stars), csz / cam.wpp);
        node.body.texture = ct.body;
        node.shadow.texture = ct.shadow;
        node.body.width = node.body.height = csz;
        node.shadow.width = node.shadow.height = csz;
        node.body.position.set(c.x, c.y);
        node.shadow.position.set(c.x + off * 0.6, c.y + off);
        node.body.rotation = node.shadow.rotation = c.h;
      });

      let threat = false;
      // Rings: shield (dashed, slowly turning), threat or prey (colour + arrow).
      const r = n.ring;
      r.clear();
      const rr = reach * 0.62;
      const lw = Math.max(2 * cam.wpp, reach * 0.03);
      if (s.flags & MF.Shield) {
        const segs = 18;
        const rot = f.reduced ? 0 : f.time * 0.6;
        for (let i = 0; i < segs; i++) {
          const a0 = rot + (i / segs) * Math.PI * 2;
          r.arc(0, 0, rr, a0, a0 + (Math.PI * 2) / segs / 1.9);
          r.stroke({ width: lw * 1.2, color: SHIELD, alpha: 0.9, cap: "round" });
        }
      } else if (m.id !== meId && meS && mirror.mode !== "zen" && mirror.mode !== "stripes") {
        const th = threatOf(meS, s);
        if (th === "threat") threat = true;
        if (th !== "even") {
          const col = th === "threat" ? THREAT : PREY;
          r.circle(0, 0, rr);
          r.stroke({ width: lw, color: col, alpha: 0.85 });
          // Arrow: up = bigger than you (danger), down = smaller (you can mow it).
          const ay = -rr - lw * 3;
          const aw = Math.max(5 * cam.wpp, reach * 0.09);
          if (th === "threat") r.poly([-aw, ay + aw * 0.4, aw, ay + aw * 0.4, 0, ay - aw * 1.1]);
          else r.poly([-aw, ay - aw * 0.9, aw, ay - aw * 0.9, 0, ay + aw * 0.6]);
          r.fill({ color: col });
          r.stroke({ width: lw * 0.6, color: 0x2e2620, alpha: 0.6 });
        }
      }

      // Labels in screen space.
      const p = toScreen(s.x, s.y);
      const lbl = n.label;
      // A Re-Seed star after the name; the count shows from two.
      const name = m.name ? m.name + (m.stars > 1 ? ` ${m.stars}` : "") : "";
      if (lbl.text !== name) lbl.text = name;
      // Mowers smaller than a fingernail on screen (the Backyard seen from Orbit) go unnamed, or their labels pile up.
      const legible = m.id === meId || size / cam.wpp >= 9;
      lbl.visible = f.showNames && !!name && legible && (m.id !== meId || mirror.mode === "classic" || mirror.mode === "zen");
      const below = toScreen(s.x, s.y + size * 0.42);
      lbl.position.set(p.x + (m.bot ? 8 : 0), below.y + 4);
      if (m.bot) {
        if (!n.tag) {
          n.tag = new Sprite(this.tagTex);
          n.tag.anchor.set(1, 0.5);
          n.tag.width = n.tag.height = 14;
          this.labels.addChild(n.tag);
        }
        n.tag.visible = lbl.visible;
        n.tag.position.set(lbl.x - lbl.width / 2 - 1, lbl.y + lbl.height / 2);
      } else if (n.tag) n.tag.visible = false;
      if (m.stars > 0) {
        if (!n.star) {
          n.star = new Sprite(this.starTex);
          n.star.anchor.set(0, 0.5);
          n.star.width = n.star.height = 15;
          this.labels.addChild(n.star);
        }
        n.star.visible = lbl.visible;
        n.star.position.set(lbl.x + lbl.width / 2 + 1, lbl.y + lbl.height / 2);
      } else if (n.star) n.star.visible = false;
      if (lbl.visible) cands.push({ n, pri: m.id === meId ? Infinity : (threat ? 1e15 : 0) + s.mass });
      if (m.id === meId) {
        const half = (size * 0.4) / cam.wpp;
        meBox = { x0: p.x - half, x1: p.x + half, y0: toScreen(s.x, s.y - size * 0.4).y, y1: below.y };
      }

      const em = n.emote;
      if (s.flags & MF.Emote && s.emote > 0) {
        em.texture = this.tex.get(`e${s.emote}`, () => renderEmote(s.emote, 96));
        em.width = em.height = 34;
        em.position.set(p.x, toScreen(s.x, s.y - size * 0.4).y - 4);
        em.visible = true;
      } else em.visible = false;
    }
    for (const id of [...this.nodes.keys()]) if (!seen.has(id)) this.drop(id);
    declutterLabels(cands, meBox);

    // Clippings piles.
    const pseen = new Set<number>();
    const pileTex = this.tex.get("pile", () => renderPile(128));
    for (const p of mirror.piles) {
      pseen.add(p.id);
      let s = this.piles.get(p.id);
      if (!s) {
        s = new Sprite(pileTex);
        s.anchor.set(0.5);
        s.rotation = (p.id % 17) * 0.37;
        this.under.addChild(s);
        this.piles.set(p.id, s);
      }
      const r = Math.max(T.BODY_K * Math.sqrt(Math.max(p.mass, 1)) * 0.9, 3 * cam.wpp);
      s.width = s.height = r * 2;
      s.position.set(p.x, p.y);
    }
    for (const [id, s] of this.piles) if (!pseen.has(id)) {
      s.destroy();
      this.piles.delete(id);
    }

    this.updateObstacles(f, vx0, vy0, vx1, vy1);
    this.stepParticles(f.dt);
    this.drawWarped(cam, vx0, vy0, vx1, vy1, kx, ky);
    this.app.renderer.render(this.app.stage);
  }

  private drawWarped(cam: Cam, x0: number, y0: number, x1: number, y1: number, kx: number, ky: number) {
    // The texture's size in px depends only on the screen, not the zoom.
    const w = Math.ceil((x1 - x0) * kx - 1e-6);
    const h = Math.ceil((y1 - y0) * ky - 1e-6);
    const key = `${w}x${h}@${this.dpr}`;
    if (key !== this.rtKey) {
      this.rtKey = key;
      this.rt?.destroy(true);
      this.rt = RenderTexture.create({ width: w, height: h, resolution: this.dpr, antialias: false });
      if (this.warp) this.warp.texture = this.rt;
      else {
        this.warp = new PerspectiveMesh({ texture: this.rt, verticesX: 12, verticesY: 12 });
        this.app.stage.addChildAt(this.warp, 0);
      }
    }
    this.app.renderer.render({ container: this.world, target: this.rt!, clear: true });
    // The texture spans whole px, so map its exact world extent.
    x1 = x0 + w / kx;
    y1 = y0 + h / ky;
    const a = project(cam, x0, y0);
    const b = project(cam, x1, y0);
    const c = project(cam, x1, y1);
    const d = project(cam, x0, y1);
    this.warp!.setCorners(a[0], a[1], b[0], b[1], c[0], c[1], d[0], d[1]);
  }

  private updateObstacles(f: ActorFrame, x0: number, y0: number, x1: number, y1: number) {
    const B = this.obsBox;
    const wpp = f.cam.wpp;
    const inside = x0 >= B.x0 && y0 >= B.y0 && x1 <= B.x1 && y1 <= B.y1 && wpp < B.wpp * 1.5 && wpp > B.wpp / 1.5;
    if (!inside) {
      const padX = (x1 - x0) * 0.4;
      const padY = (y1 - y0) * 0.4;
      this.obsBox = { x0: x0 - padX, y0: y0 - padY, x1: x1 + padX, y1: y1 + padY, wpp };
      // Anything that can cost you mass is never culled as too small to see.
      const hz = this.hazardMin(f);
      const list: Obstacle[] = obstaclesInBox(f.mirror.seed, this.obsBox.x0, this.obsBox.y0, this.obsBox.x1, this.obsBox.y1, Math.min(wpp * 4, hz));
      const keep = new Set<number>();
      const b = f.mirror.bounds;
      for (const o of list.slice(0, 600)) {
        if (b && (Math.abs(o.x) > b.w / 2 || Math.abs(o.y) > b.h / 2)) continue;
        keep.add(o.id);
        let s = this.obstacles.get(o.id);
        if (!s) {
          const px = bucket(((o.r * 2.6) / wpp) * this.dpr);
          s = new Sprite(this.tex.get(`o${o.kind}:${px}:${o.id % 5}`, () => renderObstacle(o.kind, px, o.id % 5)));
          s.anchor.set(0.5);
          s.position.set(o.x, o.y);
          s.width = s.height = o.r * 2.6;
          this.obsR.set(o.id, o.r);
          s.rotation = ((o.id % 13) / 13) * Math.PI * 2;
          this.under.addChild(s);
          this.obstacles.set(o.id, s);
        }
      }
      for (const [id, s] of this.obstacles) if (!keep.has(id)) {
        s.destroy();
        this.obstacles.delete(id);
        this.obsR.delete(id);
      }
    }
    const now = f.mirror.serverNow;
    const hz = this.hazardMin(f);
    // A hazard is drawn at least HAZARD_MIN_PX across so a big mower can see it coming.
    const minW = (HAZARD_MIN_PX / 2.6) * wpp;
    for (const [id, s] of this.obstacles) {
      const until = f.broken.get(id);
      s.alpha = until !== undefined && until > now ? 0.15 : 1;
      const r = this.obsR.get(id) ?? 0;
      const w = r >= hz ? Math.max(r, minW) * 2.6 : r * 2.6;
      if (s.width !== w) s.width = s.height = w;
    }
  }

  /** Smallest obstacle radius that can hurt my mower, or Infinity when none can. */
  private hazardMin(f: ActorFrame) {
    const me = f.me;
    if (!me || me.tier < T.OBSTACLE_TIER || me.tier === 16 || me.tier === 18) return Infinity;
    return (bodyWidth(me.mass) / 2) * T.OBSTACLE_MIN_SHARE;
  }

  dispose() {
    this.rt?.destroy(true);
    this.world.destroy({ children: true });
    this.app.destroy(false, { children: true, texture: true });
  }
}

function softDot(px: number) {
  const cv = document.createElement("canvas");
  cv.width = cv.height = px;
  const c = cv.getContext("2d")!;
  const g = c.createRadialGradient(px / 2, px / 2, 0, px / 2, px / 2, px / 2);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.5, "rgba(255,255,255,0.5)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  c.fillStyle = g;
  c.fillRect(0, 0, px, px);
  return cv;
}

function fleck(px: number) {
  const cv = document.createElement("canvas");
  cv.width = cv.height = px;
  const c = cv.getContext("2d")!;
  c.strokeStyle = "#fff";
  c.lineCap = "round";
  c.lineWidth = px * 0.22;
  c.beginPath();
  c.moveTo(px * 0.2, px * 0.5);
  c.lineTo(px * 0.8, px * 0.5);
  c.stroke();
  return cv;
}

/** The Re-Seed star: a chunky hand-inked star with a warm gold fill. */
function starMark(px: number) {
  const cv = document.createElement("canvas");
  cv.width = cv.height = px;
  const c = cv.getContext("2d")!;
  c.translate(px / 2, px / 2 + px * 0.03);
  const R = px * 0.42;
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    // Slightly uneven points, as if inked by hand.
    const r = i % 2 ? R * (0.47 + 0.03 * Math.sin(i * 2.1)) : R * (0.97 + 0.03 * Math.cos(i * 1.3));
    c.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  c.closePath();
  c.lineJoin = "round";
  c.lineWidth = px * 0.1;
  c.strokeStyle = "#faf8f1";
  c.stroke();
  c.fillStyle = "#e8b23a";
  c.fill();
  c.lineWidth = px * 0.055;
  c.strokeStyle = "#2e2620";
  c.stroke();
  return cv;
}

/** Bots wear a little stitched thread tag next to their name. */
function threadTag(px: number) {
  const cv = document.createElement("canvas");
  cv.width = cv.height = px;
  const c = cv.getContext("2d")!;
  const u = px / 10;
  c.translate(px / 2, px / 2);
  c.rotate(-0.5);
  c.beginPath();
  c.moveTo(-3.6 * u, -2 * u);
  c.lineTo(2 * u, -2 * u);
  c.lineTo(4 * u, 0);
  c.lineTo(2 * u, 2 * u);
  c.lineTo(-3.6 * u, 2 * u);
  c.closePath();
  c.fillStyle = "#faf8f1";
  c.fill();
  c.lineWidth = u * 0.7;
  c.strokeStyle = "#2e2620";
  c.stroke();
  c.setLineDash([u * 0.9, u * 0.7]);
  c.lineWidth = u * 0.45;
  c.strokeStyle = "#c8402f";
  c.beginPath();
  c.roundRect(-2.8 * u, -1.2 * u, 4.6 * u, 2.4 * u, u * 0.4);
  c.stroke();
  c.setLineDash([]);
  c.beginPath();
  c.arc(2.3 * u, 0, u * 0.55, 0, Math.PI * 2);
  c.fillStyle = "#2e2620";
  c.fill();
  return cv;
}

type Box = { x0: number; x1: number; y0: number; y1: number };

/** Greedy by priority: a label that would overlap a kept label, or sit on your own mower, is hidden this frame. */
function declutterLabels(cands: { n: MowerNode; pri: number }[], meBox: Box | null) {
  cands.sort((a, b) => b.pri - a.pri);
  const kept: Box[] = [];
  for (const { n, pri } of cands) {
    const l = n.label;
    const x0 = l.x - l.width / 2 - (n.tag?.visible ? 15 : 0);
    const x1 = l.x + l.width / 2 + (n.star?.visible ? 16 : 0);
    const b = { x0: x0 - 2, x1: x1 + 2, y0: l.y - 1, y1: l.y + l.height + 1 };
    const hit = (o: Box) => b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0;
    const clash = kept.some(hit) || (pri !== Infinity && meBox !== null && hit(meBox));
    if (clash) {
      l.visible = false;
      if (n.tag) n.tag.visible = false;
      if (n.star) n.star.visible = false;
    } else kept.push(b);
  }
}
