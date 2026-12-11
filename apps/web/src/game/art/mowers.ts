// Original top-down mower illustrations, drawn in code. One unit is the mower's
// body width; the mower faces +x. Every piece is drawn here, from flat fills,
// a dark warm outline and one soft highlight, so the twenty read as one set.

export interface MowerPalette {
  body: string;
  shade: string;
  lite: string;
  trim: string;
  /** Merrowed border thread: a deep shade of the body. */
  edge: string;
}

/** Player colours. Single-colour bodies with cream or grey trim; no colour pair imitates a real maker's livery. */
export const PALETTES: MowerPalette[] = [
  { body: "#c8402f", shade: "#9a2d22", lite: "#e2664f", trim: "#efe4c8", edge: "#6b1d17" }, // tomato
  { body: "#e58a2b", shade: "#b0631a", lite: "#f3a955", trim: "#f3ead2", edge: "#7a420f" }, // marigold
  { body: "#4f8fc0", shade: "#356c95", lite: "#77afd6", trim: "#f1ead6", edge: "#23496a" }, // sky
  { body: "#d9a93a", shade: "#a87e22", lite: "#ecc663", trim: "#f6efd9", edge: "#6d5013" }, // mustard
  { body: "#8a4f7d", shade: "#64355a", lite: "#a9709b", trim: "#f0e2e6", edge: "#43203b" }, // plum
  { body: "#2f8c84", shade: "#1f6660", lite: "#4fada4", trim: "#f2ead3", edge: "#12443f" }, // teal
  { body: "#e9dfc4", shade: "#c4b994", lite: "#f8f2df", trim: "#c8402f", edge: "#776a45" }, // cream
  { body: "#e07a6b", shade: "#b45a4d", lite: "#f09d8f", trim: "#f6ecd9", edge: "#7c372d" }, // coral
];

/**
 * Each tier wears its own livery (the contact sheets, the badges and play all
 * use this), so a mower's colour tells you what machine it is. Names, the
 * threat outline and its arrow tell players apart.
 */
export function tierColor(tier: number) {
  return (tier - 1) % PALETTES.length;
}

export const INK = "#2e2620";

/**
 * Re-Seed stars re-thread the merrow border; the body keeps its tier livery.
 * 1 star gold, 2 silver, 3 copper, 4 rose gold, then gold again.
 */
export const STAR_THREADS = ["#b8862a", "#8f9aa3", "#a65f2e", "#b36a6a"];

/** The texture colour index for a tier's livery with a Re-Seed thread. */
export function mowerColor(tier: number, stars: number) {
  return tierColor(tier) + (stars > 0 ? 8 * (1 + ((stars - 1) % STAR_THREADS.length)) : 0);
}

function palette(color: number): MowerPalette {
  const pal = PALETTES[color % PALETTES.length];
  const star = Math.floor(color / PALETTES.length);
  return star > 0 ? { ...pal, edge: STAR_THREADS[(star - 1) % STAR_THREADS.length] } : pal;
}
const METAL = "#a3a6a0";
const METAL_D = "#6f736d";
const TYRE = "#2b2826";
const SEAT = "#3b332e";
const GLASS = "#a9cdd6";
const CORD = "#e58a2b";
const ACCENT = "#f2c14e";

type C = CanvasRenderingContext2D;

function rr(c: C, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath();
  c.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
}

function shape(c: C, fill: string, lw: number) {
  c.fillStyle = fill;
  c.fill();
  c.lineWidth = lw;
  c.strokeStyle = INK;
  c.stroke();
}

/**
 * The raised-patch bevel: a light band along each part's top edge and a
 * shaded band along its bottom (inside the part, minus itself shifted), so
 * every piece reads as padded satin stitching rather than a flat fill.
 */
function bevel(c: C, P: Path2D, d: number) {
  c.save();
  c.clip(P);
  const lite = new Path2D();
  lite.rect(-9, -9, 18, 18);
  lite.addPath(P, new DOMMatrix().translate(d * 0.35, d));
  c.fillStyle = "rgba(255,244,222,0.34)";
  c.fill(lite, "evenodd");
  const dark = new Path2D();
  dark.rect(-9, -9, 18, 18);
  dark.addPath(P, new DOMMatrix().translate(-d * 0.35, -d * 1.3));
  c.fillStyle = "rgba(42,16,8,0.3)";
  c.fill(dark, "evenodd");
  c.restore();
}

type Part = { x: number; y: number; w: number; h: number; round?: boolean };

/**
 * Satin stitch and puff inside one part: threads laid across the part's short
 * axis (as satin is sewn), alternating sheen and shade, over a cushion that is
 * lighter in the middle and darker toward the edges.
 */
function satin(c: C, P: Path2D, g: Part, lw: number) {
  c.save();
  c.clip(P);
  const along = g.round ? Math.PI / 4 : g.w >= g.h ? 0 : Math.PI / 2;
  const half = Math.max(g.w, g.h) / 2 + lw * 4;
  const short = g.round ? g.w : Math.min(g.w, g.h);
  // Puff: a cushion across the short axis (or a dome on round parts).
  let grad: CanvasGradient;
  if (g.round) {
    grad = c.createRadialGradient(g.x - g.w * 0.12, g.y - g.w * 0.16, 0, g.x, g.y, g.w * 0.55);
  } else {
    const nx = -Math.sin(along), ny = Math.cos(along);
    grad = c.createLinearGradient(g.x - nx * short / 2, g.y - ny * short / 2, g.x + nx * short / 2, g.y + ny * short / 2);
  }
  if (g.round) {
    grad.addColorStop(0, "rgba(255,246,226,0.30)");
    grad.addColorStop(0.55, "rgba(255,246,226,0)");
    grad.addColorStop(1, "rgba(40,16,8,0.32)");
  } else {
    grad.addColorStop(0, "rgba(40,16,8,0.30)");
    grad.addColorStop(0.32, "rgba(255,246,226,0.16)");
    grad.addColorStop(0.5, "rgba(255,246,226,0.24)");
    grad.addColorStop(0.75, "rgba(40,16,8,0.04)");
    grad.addColorStop(1, "rgba(40,16,8,0.34)");
  }
  c.fillStyle = grad;
  c.fillRect(g.x - half, g.y - half, half * 2, half * 2);
  // Threads: fine parallel strokes across the short axis, slightly slanted.
  const gap = lw * 1.25;
  const th = along + Math.PI / 2 + 0.22;
  const ux = Math.cos(th), uy = Math.sin(th);
  const vx = -uy, vy = ux;
  c.lineWidth = gap * 0.5;
  c.lineCap = "round";
  let k = 0;
  for (let t = -half; t <= half; t += gap, k++) {
    c.strokeStyle = k % 2 ? "rgba(255,248,230,0.20)" : "rgba(36,16,8,0.16)";
    c.beginPath();
    c.moveTo(g.x + vx * t - ux * half, g.y + vy * t - uy * half);
    c.lineTo(g.x + vx * t + ux * half, g.y + vy * t + uy * half);
    c.stroke();
  }
  c.restore();
}

function finish(c: C, P: Path2D, fill: string, lw: number, g?: Part) {
  c.fillStyle = fill;
  c.fill(P);
  if (g) satin(c, P, g, lw);
  bevel(c, P, lw * 1.9);
  c.lineWidth = lw;
  c.strokeStyle = INK;
  c.stroke(P);
}

function box(c: C, x: number, y: number, w: number, h: number, r: number, fill: string, lw: number) {
  rr(c, x - w / 2, y - h / 2, w, h, r);
  const P = new Path2D();
  P.roundRect(x - w / 2, y - h / 2, w, h, Math.min(r, w / 2, h / 2));
  finish(c, P, fill, lw, { x, y, w, h });
}

function disc(c: C, x: number, y: number, r: number, fill: string, lw: number) {
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  const P = new Path2D();
  P.arc(x, y, r, 0, Math.PI * 2);
  finish(c, P, fill, lw, { x, y, w: r * 2, h: r * 2, round: true });
}

function wheel(c: C, x: number, y: number, len: number, wid: number, lw: number) {
  box(c, x, y, len, wid, wid * 0.35, TYRE, lw);
  c.strokeStyle = "#57504a";
  c.lineWidth = lw * 0.6;
  for (let i = -1; i <= 1; i++) {
    c.beginPath();
    c.moveTo(x + (i * len) / 4, y - wid * 0.32);
    c.lineTo(x + (i * len) / 4, y + wid * 0.32);
    c.stroke();
  }
}

/** A soft top-left highlight inside the current path region. */
function gleam(c: C, x: number, y: number, w: number, h: number, r: number, col: string) {
  c.save();
  c.globalAlpha = 0.55;
  rr(c, x - w / 2 + w * 0.12, y - h / 2 + h * 0.12, w * 0.5, h * 0.22, r * 0.6);
  c.fillStyle = col;
  c.fill();
  c.restore();
}

function handle(c: C, x0: number, len: number, span: number, lw: number) {
  c.lineCap = "round";
  c.lineJoin = "round";
  c.strokeStyle = INK;
  c.lineWidth = lw * 3.2;
  c.beginPath();
  c.moveTo(x0, -span / 2);
  c.lineTo(x0 - len, -span / 2.4);
  c.lineTo(x0 - len, span / 2.4);
  c.lineTo(x0, span / 2);
  c.stroke();
  c.strokeStyle = METAL;
  c.lineWidth = lw * 1.6;
  c.stroke();
  // Grip
  c.strokeStyle = INK;
  c.lineWidth = lw * 4.6;
  c.beginPath();
  c.moveTo(x0 - len, -span / 3);
  c.lineTo(x0 - len, span / 3);
  c.stroke();
  c.strokeStyle = SEAT;
  c.lineWidth = lw * 2.6;
  c.stroke();
}

function seat(c: C, x: number, y: number, s: number, lw: number) {
  rr(c, x - s * 0.5, y - s * 0.55, s, s * 1.1, s * 0.35);
  shape(c, SEAT, lw);
  rr(c, x - s * 0.62, y - s * 0.5, s * 0.22, s, s * 0.1);
  shape(c, SEAT, lw);
}

function steering(c: C, x: number, y: number, r: number, lw: number) {
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.lineWidth = lw * 2.4;
  c.strokeStyle = INK;
  c.stroke();
  c.lineWidth = lw * 1.1;
  c.strokeStyle = SEAT;
  c.stroke();
}

function tractor(c: C, p: MowerPalette, lw: number, o: { len?: number; wid?: number; cab?: boolean } = {}) {
  const L = o.len ?? 0.95;
  const W = o.wid ?? 0.62;
  wheel(c, -L * 0.28, -W * 0.56, L * 0.34, W * 0.24, lw);
  wheel(c, -L * 0.28, W * 0.56, L * 0.34, W * 0.24, lw);
  wheel(c, L * 0.3, -W * 0.48, L * 0.22, W * 0.18, lw);
  wheel(c, L * 0.3, W * 0.48, L * 0.22, W * 0.18, lw);
  // Hood and fenders
  box(c, L * 0.18, 0, L * 0.62, W * 0.62, W * 0.2, p.body, lw);
  gleam(c, L * 0.18, 0, L * 0.62, W * 0.62, W * 0.2, p.lite);
  box(c, -L * 0.24, 0, L * 0.42, W * 0.92, W * 0.16, p.body, lw);
  if (o.cab) {
    box(c, -L * 0.22, 0, L * 0.4, W * 0.72, W * 0.1, GLASS, lw);
    box(c, -L * 0.22, 0, L * 0.3, W * 0.6, W * 0.08, p.trim, lw);
  } else {
    seat(c, -L * 0.3, 0, W * 0.36, lw);
    steering(c, -L * 0.06, 0, W * 0.13, lw);
  }
  // Grille slats
  c.strokeStyle = p.shade;
  c.lineWidth = lw;
  for (let i = -1; i <= 1; i++) {
    c.beginPath();
    c.moveTo(L * 0.42, (i * W) / 6);
    c.lineTo(L * 0.48, (i * W) / 6);
    c.stroke();
  }
}

function deckUnder(c: C, x: number, wid: number, len: number, p: MowerPalette, lw: number) {
  box(c, x, 0, len, wid, len * 0.45, p.shade, lw);
}

/** A reel cylinder seen from above: a drum with helical blade lines. */
function reel(c: C, x: number, y: number, len: number, wid: number, p: MowerPalette, lw: number, caps = true) {
  box(c, x, y, len, wid, len * 0.35, METAL, lw);
  c.save();
  rr(c, x - len / 2, y - wid / 2, len, wid, len * 0.35);
  c.clip();
  c.strokeStyle = METAL_D;
  c.lineWidth = lw * 0.9;
  for (let i = -6; i <= 6; i++) {
    c.beginPath();
    c.moveTo(x - len / 2, y + (i * wid) / 6);
    c.lineTo(x + len / 2, y + (i * wid) / 6 + wid / 5);
    c.stroke();
  }
  c.restore();
  if (!caps) return;
  box(c, x, y - wid / 2 - len * 0.12, len * 1.15, len * 0.36, len * 0.12, p.body, lw);
  box(c, x, y + wid / 2 + len * 0.12, len * 1.15, len * 0.36, len * 0.12, p.body, lw);
}

/** A reel cylinder across the mower: a drum shaded round, with bold helical blades. */
function reelDrum(c: C, x: number, len: number, wid: number, p: MowerPalette, lw: number) {
  const P = new Path2D();
  P.roundRect(x - len / 2, -wid / 2, len, wid, len * 0.3);
  c.fillStyle = METAL;
  c.fill(P);
  c.save();
  c.clip(P);
  const g = c.createLinearGradient(x - len / 2, 0, x + len / 2, 0);
  g.addColorStop(0, "rgba(40,16,8,0.35)");
  g.addColorStop(0.45, "rgba(255,248,230,0.35)");
  g.addColorStop(1, "rgba(40,16,8,0.4)");
  c.fillStyle = g;
  c.fillRect(x - len / 2, -wid / 2, len, wid);
  c.strokeStyle = INK;
  c.lineWidth = lw * 1.25;
  c.lineCap = "round";
  for (let y = -wid / 2 - len; y <= wid / 2 + len; y += wid / 6) {
    c.beginPath();
    c.moveTo(x - len / 2, y);
    c.lineTo(x + len / 2, y + len * 0.85);
    c.stroke();
  }
  c.restore();
  c.lineWidth = lw;
  c.strokeStyle = INK;
  c.stroke(P);
  for (const s of [-1, 1]) box(c, x, s * (wid / 2 + 0.02), len * 1.1, 0.07, 0.03, p.body, lw);
}

/** A thick power cord through the given points, outlined like every other part. */
function cord(c: C, pts: number[][], lw: number) {
  c.lineCap = "round";
  c.lineJoin = "round";
  c.beginPath();
  c.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
    c.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
  }
  const e = pts[pts.length - 1];
  c.lineTo(e[0], e[1]);
  c.strokeStyle = INK;
  c.lineWidth = lw * 4.2;
  c.stroke();
  c.strokeStyle = CORD;
  c.lineWidth = lw * 2.2;
  c.stroke();
}

export interface DrawOpts {
  /** Line width in units (outline weight scales with the sprite). */
  lw: number;
  /** Animation phase, seconds. */
  t: number;
}

export const DRAW: ((c: C, p: MowerPalette, o: DrawOpts) => void)[] = [
  // 1 Push reel mower: no engine. A spiral reel cylinder across the front
  // between two tall, thin wheels, a roller behind it and a long A-frame
  // handle. The reel's helical blades are the read.
  (c, p, { lw }) => {
    handle(c, -0.2, 0.84, 0.86, lw);
    box(c, -0.3, 0, 0.13, 0.74, 0.06, METAL_D, lw);
    for (const s of [-1, 1]) {
      box(c, 0.1, s * 0.56, 0.66, 0.16, 0.08, TYRE, lw);
      disc(c, 0.1, s * 0.56, 0.085, p.body, lw);
    }
    reelDrum(c, 0.12, 0.38, 0.9, p, lw);
    box(c, -0.12, 0, 0.1, 0.94, 0.04, p.body, lw);
  },
  // 2 Corded electric mower: a smooth plastic deck with a vented motor dome
  // and a thick orange cord clipped along the handle and off the back (in
  // play the cord keeps trailing where the mower has been).
  (c, p, { lw }) => {
    handle(c, -0.3, 0.7, 0.58, lw);
    for (const [x, y] of [[-0.25, -0.44], [-0.25, 0.44], [0.3, -0.44], [0.3, 0.44]]) disc(c, x, y, 0.1, TYRE, lw);
    box(c, 0.03, 0, 0.8, 0.82, 0.3, p.body, lw);
    gleam(c, 0.03, 0, 0.8, 0.82, 0.3, p.lite);
    disc(c, 0.06, 0, 0.23, p.trim, lw);
    c.strokeStyle = INK;
    c.lineWidth = lw * 0.9;
    c.lineCap = "round";
    for (let i = -2; i <= 2; i++) {
      c.beginPath();
      c.moveTo(0.06 + i * 0.07, -0.11);
      c.lineTo(0.06 + i * 0.07, 0.11);
      c.stroke();
    }
    cord(c, [[0.0, 0.2], [-0.3, 0.27], [-0.72, 0.25], [-0.98, 0.22], [-1.14, 0.34], [-1.3, 0.3]], lw);
    box(c, -0.98, 0.22, 0.13, 0.13, 0.04, ACCENT, lw);
  },
  // 3 Gas push mower: a square steel deck with a gas engine on top: a round
  // recoil starter, a yellow fuel cap, a muffler, and the pull cord running
  // back to a T-grip on the handle.
  (c, p, { lw }) => {
    handle(c, -0.32, 0.72, 0.6, lw);
    for (const [x, y] of [[-0.28, -0.46], [-0.28, 0.46], [0.32, -0.46], [0.32, 0.46]]) disc(c, x, y, 0.12, TYRE, lw);
    box(c, 0.02, 0, 0.84, 0.86, 0.16, p.body, lw);
    gleam(c, 0.02, 0, 0.84, 0.86, 0.16, p.lite);
    box(c, 0.32, -0.27, 0.12, 0.24, 0.04, METAL_D, lw);
    disc(c, 0.02, 0, 0.27, METAL_D, lw);
    disc(c, 0.02, 0, 0.18, METAL, lw);
    disc(c, 0.02, 0, 0.06, INK, lw);
    disc(c, 0.26, 0.24, 0.075, ACCENT, lw);
    c.strokeStyle = INK;
    c.lineWidth = lw * 1.6;
    c.beginPath();
    c.moveTo(-0.12, 0.08);
    c.quadraticCurveTo(-0.5, 0.2, -0.86, 0.12);
    c.stroke();
    c.strokeStyle = p.trim;
    c.lineWidth = lw * 0.7;
    c.stroke();
    box(c, -0.86, 0.12, 0.08, 0.2, 0.03, SEAT, lw);
  },
  // 4 Self-propelled mower: the gas mower's engine on a longer deck, with big
  // treaded rear drive wheels, a belt cover between them and a yellow drive
  // bail across the handle that you hold to make it pull.
  (c, p, { lw }) => {
    handle(c, -0.36, 0.7, 0.64, lw);
    for (const s of [-1, 1]) {
      box(c, -0.3, s * 0.5, 0.42, 0.22, 0.08, TYRE, lw);
      c.strokeStyle = "#57504a";
      c.lineWidth = lw * 0.8;
      for (let i = -2; i <= 2; i++) {
        c.beginPath();
        c.moveTo(-0.3 + i * 0.075, s * 0.5 - 0.08);
        c.lineTo(-0.3 + i * 0.075 + 0.03, s * 0.5 + 0.08);
        c.stroke();
      }
      disc(c, 0.36, s * 0.45, 0.1, TYRE, lw);
    }
    box(c, 0.04, 0, 0.92, 0.86, 0.18, p.body, lw);
    gleam(c, 0.04, 0, 0.92, 0.86, 0.18, p.lite);
    box(c, -0.38, 0, 0.16, 0.62, 0.05, p.shade, lw);
    disc(c, 0.1, 0, 0.25, METAL_D, lw);
    disc(c, 0.1, 0, 0.16, p.trim, lw);
    disc(c, 0.1, 0, 0.05, INK, lw);
    disc(c, 0.34, -0.24, 0.07, ACCENT, lw);
    c.lineCap = "round";
    c.strokeStyle = INK;
    c.lineWidth = lw * 3.4;
    c.beginPath();
    c.moveTo(-0.92, -0.3);
    c.lineTo(-0.98, 0);
    c.lineTo(-0.92, 0.3);
    c.stroke();
    c.strokeStyle = ACCENT;
    c.lineWidth = lw * 1.8;
    c.stroke();
  },
  // 5 Riding mower
  (c, p, { lw }) => {
    deckUnder(c, 0.0, 1.0, 0.36, p, lw);
    tractor(c, p, lw, { len: 0.95, wid: 0.66 });
  },
  // 6 Zero-turn mower
  (c, p, { lw }) => {
    box(c, 0.34, 0, 0.36, 1.06, 0.14, p.shade, lw);
    wheel(c, -0.3, -0.46, 0.4, 0.22, lw);
    wheel(c, -0.3, 0.46, 0.4, 0.22, lw);
    disc(c, 0.12, -0.36, 0.07, TYRE, lw);
    disc(c, 0.12, 0.36, 0.07, TYRE, lw);
    box(c, -0.16, 0, 0.62, 0.62, 0.14, p.body, lw);
    gleam(c, -0.16, 0, 0.62, 0.62, 0.14, p.lite);
    seat(c, -0.24, 0, 0.3, lw);
    c.strokeStyle = INK;
    c.lineWidth = lw * 2.2;
    c.lineCap = "round";
    for (const s of [-1, 1]) {
      c.beginPath();
      c.moveTo(0.02, s * 0.12);
      c.lineTo(0.02, s * 0.26);
      c.stroke();
    }
  },
  // 7 Lawn tractor with bagger
  (c, p, { lw }) => {
    box(c, -0.62, 0, 0.36, 0.8, 0.1, METAL_D, lw);
    box(c, -0.64, -0.2, 0.28, 0.32, 0.1, p.trim, lw);
    box(c, -0.64, 0.2, 0.28, 0.32, 0.1, p.trim, lw);
    deckUnder(c, 0.0, 1.0, 0.34, p, lw);
    tractor(c, p, lw, { len: 0.95, wid: 0.66 });
  },
  // 8 Robot mower
  (c, p, { lw }) => {
    disc(c, -0.24, -0.4, 0.12, TYRE, lw);
    disc(c, -0.24, 0.4, 0.12, TYRE, lw);
    c.beginPath();
    c.ellipse(0, 0, 0.52, 0.46, 0, 0, Math.PI * 2);
    shape(c, p.body, lw);
    c.beginPath();
    c.ellipse(-0.04, 0, 0.36, 0.32, 0, 0, Math.PI * 2);
    shape(c, p.trim, lw);
    disc(c, 0.3, 0, 0.06, GLASS, lw);
    c.save();
    c.globalAlpha = 0.5;
    c.beginPath();
    c.ellipse(-0.12, -0.12, 0.16, 0.07, -0.4, 0, Math.PI * 2);
    c.fillStyle = "#fff8e6";
    c.fill();
    c.restore();
  },
  // 9 Fairway mower: five reels ahead of a compact tractor
  (c, p, { lw }) => {
    reel(c, 0.62, -0.42, 0.18, 0.34, p, lw);
    reel(c, 0.62, 0, 0.18, 0.34, p, lw);
    reel(c, 0.62, 0.42, 0.18, 0.34, p, lw);
    reel(c, 0.34, -0.62, 0.18, 0.3, p, lw);
    reel(c, 0.34, 0.62, 0.18, 0.3, p, lw);
    tractor(c, p, lw, { len: 0.8, wid: 0.6 });
  },
  // 10 Stadium striper: a heavy roller behind leaves the stripe
  (c, p, { lw }) => {
    box(c, -0.66, 0, 0.2, 1.08, 0.08, METAL, lw);
    c.strokeStyle = p.trim;
    c.lineWidth = lw * 1.4;
    for (let i = -4; i <= 4; i++) {
      c.beginPath();
      c.moveTo(-0.74, i * 0.12);
      c.lineTo(-0.58, i * 0.12);
      c.stroke();
    }
    deckUnder(c, 0.05, 1.04, 0.36, p, lw);
    tractor(c, p, lw, { len: 0.9, wid: 0.64 });
  },
  // 11 Flail tractor: a hammer flail head in front
  (c, p, { lw }) => {
    tractor(c, p, lw, { len: 0.9, wid: 0.64, cab: true });
    box(c, 0.62, 0, 0.26, 1.1, 0.06, p.shade, lw);
    c.fillStyle = METAL;
    for (let i = -5; i <= 5; i++) {
      rr(c, 0.74, i * 0.095 - 0.03, 0.08, 0.06, 0.02);
      shape(c, METAL, lw * 0.6);
    }
  },
  // 12 Disc mower conditioner: a wide bar of spinning discs, offset to the side
  (c, p, { lw, t }) => {
    // Kept inside the canvas with room for the thread border: the first cut ran off the bottom edge.
    box(c, 0.05, 0.44, 0.28, 0.86, 0.1, p.shade, lw);
    for (let i = 0; i < 5; i++) {
      const y = 0.1 + i * 0.17;
      disc(c, 0.05, y, 0.085, METAL, lw * 0.7);
      c.strokeStyle = INK;
      c.lineWidth = lw * 0.8;
      const a = t * 9 + i;
      c.beginPath();
      c.moveTo(0.05 + Math.cos(a) * 0.075, y + Math.sin(a) * 0.075);
      c.lineTo(0.05 - Math.cos(a) * 0.075, y - Math.sin(a) * 0.075);
      c.stroke();
    }
    tractor(c, p, lw, { len: 0.9, wid: 0.6, cab: true });
  },
  // 13 Combine harvester
  (c, p, { lw, t }) => drawCombine(c, p, lw, t),
  // 14 Combine with grain cart (the cart is drawn as its own car)
  (c, p, { lw, t }) => drawCombine(c, p, lw, t, true),
  // 15 Land train: lead engine (cars drawn separately)
  (c, p, { lw }) => {
    box(c, 0.0, 0, 1.1, 0.9, 0.12, p.shade, lw);
    box(c, 0.08, 0, 0.8, 0.72, 0.14, p.body, lw);
    gleam(c, 0.08, 0, 0.8, 0.72, 0.14, p.lite);
    box(c, -0.18, 0, 0.3, 0.5, 0.08, GLASS, lw);
    box(c, 0.36, 0, 0.18, 0.56, 0.06, p.trim, lw);
    for (const s of [-1, 1]) for (const x of [-0.36, 0.34]) wheel(c, x, s * 0.5, 0.26, 0.12, lw);
  },
  // 16 Mowing zeppelin
  (c, p, { lw }) => {
    for (const s of [-1, 1]) {
      c.beginPath();
      c.moveTo(-0.62, s * 0.12);
      c.lineTo(-0.92, s * 0.42);
      c.lineTo(-0.82, s * 0.08);
      c.closePath();
      shape(c, p.shade, lw);
    }
    c.beginPath();
    c.ellipse(0, 0, 0.92, 0.42, 0, 0, Math.PI * 2);
    shape(c, p.body, lw);
    c.save();
    c.beginPath();
    c.ellipse(0, 0, 0.92, 0.42, 0, 0, Math.PI * 2);
    c.clip();
    c.strokeStyle = p.shade;
    c.lineWidth = lw * 1.1;
    for (let i = -3; i <= 3; i++) {
      c.beginPath();
      c.ellipse(0, 0, 0.92, Math.abs(i) * 0.14 + 0.001, 0, 0, Math.PI * 2);
      c.stroke();
    }
    c.restore();
    c.save();
    c.globalAlpha = 0.5;
    c.beginPath();
    c.ellipse(-0.1, -0.2, 0.5, 0.08, 0, 0, Math.PI * 2);
    c.fillStyle = p.lite;
    c.fill();
    c.restore();
    box(c, 0.1, 0, 0.36, 0.14, 0.05, p.trim, lw);
  },
  // 17 Terraformer: tracked crawler with a giant drum
  (c, p, { lw }) => {
    for (const s of [-1, 1]) {
      box(c, -0.08, s * 0.46, 1.1, 0.22, 0.1, TYRE, lw);
      c.strokeStyle = "#57504a";
      c.lineWidth = lw * 0.8;
      for (let i = -5; i <= 5; i++) {
        c.beginPath();
        c.moveTo(-0.08 + i * 0.1, s * 0.46 - 0.09);
        c.lineTo(-0.08 + i * 0.1, s * 0.46 + 0.09);
        c.stroke();
      }
    }
    box(c, 0.62, 0, 0.3, 1.3, 0.14, METAL, lw);
    c.strokeStyle = METAL_D;
    c.lineWidth = lw;
    for (let i = -6; i <= 6; i++) {
      c.beginPath();
      c.moveTo(0.5, i * 0.1);
      c.lineTo(0.74, i * 0.1 + 0.05);
      c.stroke();
    }
    box(c, -0.1, 0, 0.9, 0.72, 0.14, p.body, lw);
    gleam(c, -0.1, 0, 0.9, 0.72, 0.14, p.lite);
    box(c, -0.26, 0, 0.32, 0.44, 0.08, GLASS, lw);
    disc(c, 0.14, 0, 0.14, p.trim, lw);
  },
  // 18 Orbital mower: a satellite with a mowing beam lens
  (c, p, { lw }) => {
    for (const s of [-1, 1]) {
      box(c, 0, s * 0.62, 0.5, 0.46, 0.04, "#3f5c7a", lw);
      c.strokeStyle = "#7fa3c4";
      c.lineWidth = lw * 0.7;
      for (let i = -1; i <= 1; i++) {
        c.beginPath();
        c.moveTo(-0.25, s * 0.62 + i * 0.12);
        c.lineTo(0.25, s * 0.62 + i * 0.12);
        c.stroke();
      }
      box(c, 0, s * 0.3, 0.08, 0.2, 0.02, METAL, lw);
    }
    disc(c, 0, 0, 0.32, p.body, lw);
    disc(c, 0, 0, 0.2, p.trim, lw);
    disc(c, 0, 0, 0.1, GLASS, lw);
  },
  // 19 Moon barber: a crescent station with a ring of blades
  (c, p, { lw, t }) => {
    c.save();
    c.rotate(t * 0.6);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      c.beginPath();
      c.moveTo(Math.cos(a) * 0.7, Math.sin(a) * 0.7);
      c.lineTo(Math.cos(a + 0.18) * 0.92, Math.sin(a + 0.18) * 0.92);
      c.lineTo(Math.cos(a + 0.3) * 0.72, Math.sin(a + 0.3) * 0.72);
      c.closePath();
      shape(c, METAL, lw * 0.8);
    }
    c.restore();
    c.beginPath();
    c.arc(0, 0, 0.72, 0, Math.PI * 2);
    c.lineWidth = lw * 2;
    c.strokeStyle = INK;
    c.stroke();
    c.beginPath();
    c.arc(0, 0, 0.58, 0, Math.PI * 2);
    c.arc(0.18, -0.1, 0.48, 0, Math.PI * 2, true);
    shape(c, p.body, lw);
    disc(c, -0.3, 0.16, 0.08, p.trim, lw);
    disc(c, -0.36, -0.12, 0.05, p.trim, lw);
  },
  // 20 Planet barber: a ringed comb that grooms worlds
  (c, p, { lw, t }) => {
    c.save();
    c.rotate(-t * 0.25);
    c.beginPath();
    c.ellipse(0, 0, 0.96, 0.96, 0, 0, Math.PI * 2);
    c.ellipse(0, 0, 0.78, 0.78, 0, 0, Math.PI * 2, true);
    shape(c, p.shade, lw);
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      c.beginPath();
      c.moveTo(Math.cos(a) * 0.96, Math.sin(a) * 0.96);
      c.lineTo(Math.cos(a) * 1.04, Math.sin(a) * 1.04);
      c.lineWidth = lw * 1.4;
      c.strokeStyle = INK;
      c.stroke();
    }
    c.restore();
    disc(c, 0, 0, 0.54, p.body, lw);
    c.save();
    c.beginPath();
    c.arc(0, 0, 0.54, 0, Math.PI * 2);
    c.clip();
    c.strokeStyle = p.lite;
    c.lineWidth = lw * 2;
    for (let i = -3; i <= 3; i++) {
      c.beginPath();
      c.moveTo(-0.6, i * 0.14);
      c.lineTo(0.6, i * 0.14 + 0.05);
      c.stroke();
    }
    c.restore();
    disc(c, 0, 0, 0.54, "rgba(0,0,0,0)", lw);
    disc(c, 0.18, -0.16, 0.1, p.trim, lw);
  },
];

function drawCombine(c: C, p: MowerPalette, lw: number, t: number, auger = false) {
  // Header with a turning reel
  box(c, 0.6, 0, 0.3, 1.36, 0.06, p.shade, lw);
  c.save();
  rr(c, 0.46, -0.66, 0.26, 1.32, 0.06);
  c.clip();
  c.strokeStyle = p.trim;
  c.lineWidth = lw * 1.2;
  const ph = (t * 2) % 1;
  for (let i = 0; i < 3; i++) {
    const x = 0.48 + ((i / 3 + ph) % 1) * 0.24;
    c.beginPath();
    c.moveTo(x, -0.66);
    c.lineTo(x, 0.66);
    c.stroke();
  }
  c.restore();
  for (const s of [-1, 1]) wheel(c, 0.18, s * 0.42, 0.3, 0.16, lw);
  for (const s of [-1, 1]) wheel(c, -0.5, s * 0.36, 0.2, 0.12, lw);
  box(c, -0.12, 0, 0.88, 0.66, 0.12, p.body, lw);
  gleam(c, -0.12, 0, 0.88, 0.66, 0.12, p.lite);
  box(c, -0.3, 0, 0.36, 0.42, 0.08, p.shade, lw);
  box(c, 0.2, 0.0, 0.26, 0.4, 0.06, GLASS, lw);
  if (auger) {
    c.lineCap = "round";
    c.strokeStyle = INK;
    c.lineWidth = lw * 4;
    c.beginPath();
    c.moveTo(-0.3, -0.2);
    c.lineTo(-0.1, -0.78);
    c.stroke();
    c.strokeStyle = METAL;
    c.lineWidth = lw * 2.2;
    c.stroke();
  }
}

/** The towed grain cart (T14) and land-train deck cars (T15). */
export function drawCar(c: C, p: MowerPalette, tier: number, lw: number) {
  if (tier === 14) {
    for (const s of [-1, 1]) wheel(c, -0.05, s * 0.44, 0.34, 0.16, lw);
    box(c, 0, 0, 0.8, 0.74, 0.1, p.body, lw);
    box(c, 0, 0, 0.6, 0.54, 0.08, "#d2b46a", lw);
    c.strokeStyle = "#b39550";
    c.lineWidth = lw;
    for (let i = -2; i <= 2; i++) {
      c.beginPath();
      c.moveTo(-0.26, i * 0.1);
      c.lineTo(0.26, i * 0.1 + 0.03);
      c.stroke();
    }
    c.strokeStyle = INK;
    c.lineWidth = lw * 2;
    c.beginPath();
    c.moveTo(0.4, 0);
    c.lineTo(0.62, 0);
    c.stroke();
    return;
  }
  box(c, 0, 0, 0.9, 1.0, 0.1, p.shade, lw);
  box(c, 0, 0, 0.62, 0.74, 0.12, p.body, lw);
  disc(c, 0, 0, 0.16, METAL, lw);
  for (const s of [-1, 1]) wheel(c, 0, s * 0.52, 0.26, 0.12, lw);
  c.strokeStyle = INK;
  c.lineWidth = lw * 2;
  c.beginPath();
  c.moveTo(0.45, 0);
  c.lineTo(0.62, 0);
  c.stroke();
}

/** How far the art reaches from the body centre, in body widths, for sizing its texture. */
export function artExtent(tier: number) {
  if (tier <= 4) return 1.32; // room for the handle and its thread border (1.25 clipped them)
  if (tier === 12 || tier === 13 || tier === 14 || tier === 17) return 1.0;
  if (tier === 20) return 1.1;
  return 1.0;
}

/** Draw a mower into a square canvas of `px` pixels, facing right. */
export function renderMower(tier: number, color: number, px: number, t = 0): HTMLCanvasElement {
  const cv = document.createElement("canvas");
  cv.width = cv.height = px;
  const c = cv.getContext("2d")!;
  const ext = artExtent(tier);
  const s = px / (2 * ext);
  c.translate(px / 2, px / 2);
  c.scale(s, s);
  const lw = Math.max(1.1 / s, 0.022);
  c.lineJoin = "round";
  const pal = palette(color);
  DRAW[tier - 1](c, pal, { lw, t });
  embroider(cv, pal);
  return cv;
}

/**
 * The patch finish shared by every mower: a merrowed thread border in the
 * body's dark shade, so the set reads as embroidered patches sewn onto the
 * lawn. (Each part carries its own satin and puff; see satin().)
 */
export function embroider(cv: HTMLCanvasElement, pal: MowerPalette) {
  const px = cv.width;
  const c = cv.getContext("2d")!;
  c.setTransform(1, 0, 0, 1, 0, 0);
  // Thread border: the silhouette, grown by a few pixels, laid underneath.
  const r = Math.max(1, Math.round(px / 42));
  const sil = document.createElement("canvas");
  sil.width = sil.height = px;
  const sc = sil.getContext("2d")!;
  sc.drawImage(cv, 0, 0);
  sc.globalCompositeOperation = "source-in";
  sc.fillStyle = pal.edge;
  sc.fillRect(0, 0, px, px);
  c.save();
  c.globalCompositeOperation = "destination-over";
  const n = 12;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    c.drawImage(sil, Math.round(Math.cos(a) * r), Math.round(Math.sin(a) * r));
  }
  c.restore();
  // Merrow stitches on the border: short dark ticks, only where there's room to see them.
  if (px >= 64) {
    c.save();
    c.globalCompositeOperation = "source-atop";
    const ring = document.createElement("canvas");
    ring.width = ring.height = px;
    const rc = ring.getContext("2d")!;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      rc.drawImage(sil, Math.round(Math.cos(a) * r), Math.round(Math.sin(a) * r));
    }
    rc.globalCompositeOperation = "destination-out";
    rc.drawImage(cv, 0, 0);
    rc.globalCompositeOperation = "source-atop";
    rc.strokeStyle = "rgba(30,14,8,0.35)";
    rc.lineWidth = Math.max(1, r * 0.35);
    const g = Math.max(3, r * 1.1);
    for (let i = -px; i < px * 2; i += g) {
      rc.beginPath();
      rc.moveTo(i, 0);
      rc.lineTo(i + px * 0.25, px);
      rc.stroke();
    }
    c.globalCompositeOperation = "source-over";
    c.drawImage(ring, 0, 0);
    c.restore();
  }
}

export function renderCar(tier: number, color: number, px: number): HTMLCanvasElement {
  const cv = document.createElement("canvas");
  cv.width = cv.height = px;
  const c = cv.getContext("2d")!;
  const s = px / 2;
  c.translate(px / 2, px / 2);
  c.scale(s, s);
  c.lineJoin = "round";
  drawCar(c, palette(color), tier, Math.max(1.1 / s, 0.022));
  return cv;
}

/** A soft drop shadow from any sprite: silhouette, downsampled and scaled back up. */
export function shadowOf(src: HTMLCanvasElement): HTMLCanvasElement {
  const px = src.width;
  const small = document.createElement("canvas");
  const q = Math.max(4, Math.round(px / 6));
  small.width = small.height = q;
  const sc = small.getContext("2d")!;
  sc.drawImage(src, 0, 0, q, q);
  sc.globalCompositeOperation = "source-in";
  sc.fillStyle = "#1b2a12";
  sc.fillRect(0, 0, q, q);
  const out = document.createElement("canvas");
  out.width = out.height = px;
  const oc = out.getContext("2d")!;
  oc.imageSmoothingEnabled = true;
  oc.imageSmoothingQuality = "high";
  oc.drawImage(small, 0, 0, px, px);
  return out;
}
