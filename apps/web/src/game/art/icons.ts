import { ObstacleKind } from "@mowfield/sim";
import { INK, PALETTES } from "./mowers";

type C = CanvasRenderingContext2D;

function canvas(px: number) {
  const cv = document.createElement("canvas");
  cv.width = cv.height = px;
  const c = cv.getContext("2d")!;
  c.lineJoin = "round";
  c.lineCap = "round";
  return { cv, c };
}

function ink(c: C, fill: string, lw: number) {
  c.fillStyle = fill;
  c.fill();
  c.lineWidth = lw;
  c.strokeStyle = INK;
  c.stroke();
}

function blob(c: C, x: number, y: number, r: number, n: number, rough: number, seed: number) {
  c.beginPath();
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const k = 1 + rough * Math.sin(a * 3 + seed) * Math.cos(a * 2 + seed * 1.7);
    const px = x + Math.cos(a) * r * k;
    const py = y + Math.sin(a) * r * k;
    if (i === 0) c.moveTo(px, py);
    else c.lineTo(px, py);
  }
  c.closePath();
}

/** Point obstacles, drawn on a unit disc of radius 1 (the obstacle's radius). */
export function renderObstacle(kind: ObstacleKind, px: number, seed = 1): HTMLCanvasElement {
  const { cv, c } = canvas(px);
  const s = px / 2.6;
  c.translate(px / 2, px / 2);
  c.scale(s, s);
  const lw = Math.max(1.2 / s, 0.06);
  switch (kind) {
    case ObstacleKind.Sprinkler: {
      // A wet ring on the grass, then the head.
      c.beginPath();
      c.arc(0, 0, 1.1, 0, Math.PI * 2);
      c.fillStyle = "rgba(120,170,190,0.25)";
      c.fill();
      c.beginPath();
      c.arc(0, 0, 0.42, 0, Math.PI * 2);
      ink(c, "#8d918b", lw);
      c.beginPath();
      c.arc(0, 0, 0.2, 0, Math.PI * 2);
      ink(c, "#c8402f", lw);
      break;
    }
    case ObstacleKind.Gnome: {
      c.beginPath();
      c.ellipse(0, 0.15, 0.62, 0.52, 0, 0, Math.PI * 2);
      ink(c, "#4f8fc0", lw);
      c.beginPath();
      c.arc(0, 0.1, 0.34, 0, Math.PI * 2);
      ink(c, "#f0e4cf", lw);
      c.beginPath();
      c.moveTo(-0.36, -0.05);
      c.lineTo(0, -0.95);
      c.lineTo(0.36, -0.05);
      c.closePath();
      ink(c, "#c8402f", lw);
      break;
    }
    case ObstacleKind.Rock:
    case ObstacleKind.Boulder: {
      c.save();
      c.filter = `blur(${0.08 * s}px)`;
      blob(c, -0.2, 0.24, 0.92, 9, 0.12, seed);
      c.fillStyle = "rgba(30,28,20,0.3)";
      c.fill();
      c.restore();
      blob(c, 0, 0, 0.92, 9, 0.12, seed);
      ink(c, kind === ObstacleKind.Rock ? "#a59f92" : "#8f877a", lw);
      blob(c, -0.18, -0.2, 0.45, 7, 0.15, seed + 2);
      c.fillStyle = kind === ObstacleKind.Rock ? "#bdb7a9" : "#a69e90";
      c.fill();
      c.strokeStyle = "rgba(46,38,32,0.35)";
      c.lineWidth = lw * 0.8;
      c.beginPath();
      c.moveTo(0.1, 0.2);
      c.lineTo(0.45, 0.35);
      c.stroke();
      break;
    }
    case ObstacleKind.HayBale: {
      // A round bale standing on end: soft shadow thrown down-left, a domed
      // straw face lit from the top right, and the rolled spiral.
      c.save();
      c.filter = `blur(${0.08 * s}px)`;
      c.beginPath();
      c.ellipse(-0.22, 0.26, 0.98, 0.9, 0, 0, Math.PI * 2);
      c.fillStyle = "rgba(40,34,18,0.35)";
      c.fill();
      c.restore();
      const g = c.createRadialGradient(0.3, -0.35, 0.1, 0, 0, 0.98);
      g.addColorStop(0, "#f0d58a");
      g.addColorStop(0.6, "#d8b25a");
      g.addColorStop(1, "#a9823a");
      c.beginPath();
      c.arc(0, 0, 0.92, 0, Math.PI * 2);
      c.fillStyle = g;
      c.fill();
      c.strokeStyle = "#5a4320";
      c.lineWidth = lw;
      c.stroke();
      c.strokeStyle = "rgba(120,86,30,0.85)";
      c.lineWidth = lw * 0.8;
      c.lineCap = "round";
      c.beginPath();
      const turns = 3.2;
      for (let i = 0; i <= 160; i++) {
        const t = i / 160;
        const a = t * turns * Math.PI * 2 + seed;
        const r = 0.08 + t * 0.74;
        const x = Math.cos(a) * r, y = Math.sin(a) * r;
        if (i === 0) c.moveTo(x, y);
        else c.lineTo(x, y);
      }
      c.stroke();
      c.beginPath();
      c.arc(0, 0, 0.8, -2.2, -0.6);
      c.strokeStyle = "rgba(255,240,190,0.55)";
      c.lineWidth = lw * 1.2;
      c.stroke();
      break;
    }
  }
  return cv;
}

/** A clippings pile: a heap of short cut blades. */
export function renderPile(px: number): HTMLCanvasElement {
  const { cv, c } = canvas(px);
  c.translate(px / 2, px / 2);
  const s = px / 2.4;
  c.scale(s, s);
  let h = 7;
  const rnd = () => ((h = (h * 16807) % 2147483647) / 2147483647);
  c.beginPath();
  c.ellipse(0, 0, 0.95, 0.8, 0, 0, Math.PI * 2);
  c.fillStyle = "#79a83a";
  c.fill();
  const cols = ["#a8cb5f", "#8fbb4c", "#c2d978", "#6e9c33"];
  for (let i = 0; i < 70; i++) {
    const a = rnd() * Math.PI * 2;
    const r = Math.sqrt(rnd()) * 0.85;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r * 0.85;
    const t = rnd() * Math.PI;
    c.strokeStyle = cols[i % 4];
    c.lineWidth = 0.07;
    c.lineCap = "round";
    c.beginPath();
    c.moveTo(x - Math.cos(t) * 0.12, y - Math.sin(t) * 0.12);
    c.lineTo(x + Math.cos(t) * 0.12, y + Math.sin(t) * 0.12);
    c.stroke();
  }
  return cv;
}

/** The PRD's preset emotes: 1 wave, 2 heart, 3 "nice stripes". Chunky icons on a cream bubble. */
export const EMOTES = ["Wave", "Heart", "Nice stripes"] as const;

export function renderEmote(n: number, px: number): HTMLCanvasElement {
  const { cv, c } = canvas(px);
  const s = px / 2.4;
  c.translate(px / 2, px / 2);
  c.scale(s, s);
  const lw = Math.max(1.4 / s, 0.07);
  c.lineJoin = "round";
  c.lineCap = "round";
  c.beginPath();
  c.arc(0, 0, 1.05, 0, Math.PI * 2);
  ink(c, "#faf8f1", lw);
  if (n === 1) {
    // An open hand, palm out, tilted mid-wave.
    c.save();
    c.rotate(-0.25);
    c.beginPath();
    c.roundRect(-0.36, -0.05, 0.72, 0.62, 0.22);
    for (const [x, len] of [[-0.27, 0.5], [-0.09, 0.62], [0.09, 0.6], [0.27, 0.48]] as const) {
      c.roundRect(x - 0.08, -0.05 - len, 0.16, len + 0.12, 0.08);
    }
    ink(c, "#e9b07a", lw);
    c.beginPath();
    c.roundRect(-0.62, 0.02, 0.4, 0.16, 0.08);
    ink(c, "#e9b07a", lw);
    c.restore();
    c.beginPath();
    c.arc(0, 0, 0.82, -2.6, -2.0);
    c.lineWidth = lw;
    c.strokeStyle = INK;
    c.stroke();
  } else if (n === 2) {
    c.beginPath();
    c.moveTo(0, 0.55);
    c.bezierCurveTo(-0.9, -0.05, -0.45, -0.75, 0, -0.3);
    c.bezierCurveTo(0.45, -0.75, 0.9, -0.05, 0, 0.55);
    ink(c, "#c8402f", lw);
  } else {
    // A little lawn swatch in two-tone stripes.
    c.save();
    c.beginPath();
    c.roundRect(-0.62, -0.5, 1.24, 1.0, 0.18);
    c.clip();
    for (let i = 0; i < 4; i++) {
      c.fillStyle = i % 2 ? "#7fae3c" : "#b9d36a";
      c.fillRect(-0.62 + i * 0.31, -0.5, 0.31, 1.0);
    }
    c.restore();
    c.beginPath();
    c.roundRect(-0.62, -0.5, 1.24, 1.0, 0.18);
    c.lineWidth = lw;
    c.strokeStyle = INK;
    c.stroke();
  }
  return cv;
}

/**
 * The embroidered patch: a satin-stitched merrowed border, a twill fill with a
 * thread texture, and a dashed running stitch inside the edge. Used for tier
 * badges, the evolution card and the logo label.
 */
export function stitchPatch(c: C, w: number, h: number, r: number, fill: string, edge: string, thread: string, seed = 3, o: { rim?: number; stitch?: number; raised?: boolean } = {}) {
  const u = Math.min(w, h);
  const bw = Math.max(1.5, u * (o.rim ?? 0.07));
  const st = o.stitch ?? 1;
  c.save();
  // Merrowed edge: tight diagonal satin stitches around the outline.
  c.beginPath();
  c.roundRect(0, 0, w, h, r);
  c.fillStyle = edge;
  c.fill();
  c.save();
  c.clip();
  c.strokeStyle = "rgba(255,255,255,0.14)";
  c.lineWidth = Math.max(0.6, u * 0.012);
  for (let i = -h; i < w + h; i += Math.max(1.4, u * 0.03)) {
    c.beginPath();
    c.moveTo(i, 0);
    c.lineTo(i - h * 0.5, h);
    c.stroke();
  }
  c.restore();
  if (o.raised) {
    // A padded rim: lit along the top, shaded along the bottom.
    c.save();
    const ring = new Path2D();
    ring.roundRect(0, 0, w, h, r);
    ring.roundRect(bw, bw, w - bw * 2, h - bw * 2, Math.max(0, r - bw));
    c.clip(ring, "evenodd");
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, "rgba(255,244,222,0.34)");
    g.addColorStop(0.45, "rgba(255,244,222,0)");
    g.addColorStop(0.6, "rgba(0,0,0,0)");
    g.addColorStop(1, "rgba(10,4,2,0.38)");
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    c.restore();
  }
  // Twill fill.
  c.beginPath();
  c.roundRect(bw, bw, w - bw * 2, h - bw * 2, Math.max(0, r - bw));
  c.fillStyle = fill;
  c.fill();
  c.save();
  c.clip();
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  c.lineWidth = Math.max(0.5, u * 0.008);
  for (let i = -h; i < w + h; i += Math.max(1.2, u * 0.022)) {
    c.strokeStyle = rnd() > 0.5 ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.07)";
    c.beginPath();
    c.moveTo(i, 0);
    c.lineTo(i + h * 0.35, h);
    c.stroke();
  }
  if (o.raised) {
    // The fill sits a little below the rim: a soft shade under its top edge.
    const g = c.createLinearGradient(0, bw, 0, bw + u * 0.14);
    g.addColorStop(0, "rgba(8,14,8,0.32)");
    g.addColorStop(1, "rgba(8,14,8,0)");
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
  }
  c.restore();
  // Running stitch.
  const inset = bw + Math.max(1.2, u * 0.045);
  c.beginPath();
  c.roundRect(inset, inset, w - inset * 2, h - inset * 2, Math.max(0, r - inset));
  c.setLineDash([Math.max(2, u * 0.06 * st), Math.max(1.5, u * 0.04 * st)]);
  c.lineWidth = Math.max(0.8, u * 0.025 * st);
  c.strokeStyle = thread;
  c.stroke();
  c.restore();
}

/** A round tier badge: an embroidered patch with the tier's mower stitched in the middle. */
export function renderBadge(tier: number, px: number, drawMower: (c: C, size: number) => void, opts: { locked?: boolean; color?: number } = {}): HTMLCanvasElement {
  const { cv, c } = canvas(px);
  const locked = !!opts.locked;
  stitchPatch(c, px, px, px / 2, locked ? "#d9d3c2" : "#2f4a33", locked ? "#b9b29f" : "#1f3323", locked ? "#a39c88" : "#e9e4d2", tier * 7 + 1, { rim: 0.1, stitch: 1.7, raised: true });
  if (!locked) {
    c.save();
    const inner = px * 0.62;
    c.translate((px - inner) / 2, (px - inner) / 2);
    drawMower(c, inner);
    c.restore();
  } else {
    // A small padlock, stitched.
    const u = px / 10;
    c.save();
    c.translate(px / 2, px / 2);
    c.strokeStyle = "#8a836f";
    c.lineWidth = u * 0.7;
    c.beginPath();
    c.arc(0, -u * 0.6, u * 1.2, Math.PI, 0);
    c.stroke();
    c.fillStyle = "#8a836f";
    c.beginPath();
    c.roundRect(-u * 1.8, -u * 0.6, u * 3.6, u * 2.8, u * 0.5);
    c.fill();
    c.restore();
  }
  return cv;
}

export { PALETTES };
