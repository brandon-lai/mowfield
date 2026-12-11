/**
 * The camera looks down at the lawn from a slight bird's-eye angle rather than
 * straight down: tilted back by VIEW_PITCH, with a mild keystone so the far
 * (top) edge of the screen sees a little more ground than the near edge.
 *
 * All maths is in "centre pixels": world offsets from the camera centre
 * divided by wpp (world units per screen px at the screen centre's width).
 * With pitch c = cos(VIEW_PITCH), keystone K and half screen height hh:
 *   b = K * c / hh,  d = 1 - b * v
 *   screen x = u / d,  screen y = v * c / d          (forward)
 *   v = y / (c + b * y),  u = x * (1 - b * v)         (inverse)
 * so the horizontal scale is exactly 1 + K at the bottom edge and 1 - K at
 * the top, and straight lines on the ground stay straight on screen.
 */
export const VIEW_PITCH = 0.55;
export const VIEW_KEYSTONE = 0.09;
const COS = Math.cos(VIEW_PITCH);

export interface ViewCam {
  cx: number;
  cy: number;
  wpp: number;
  width: number;
  height: number;
}

export interface Tilt {
  /** cos(pitch): vertical squash at the screen centre. */
  c: number;
  /** Keystone strength at the top and bottom screen edges. */
  k: number;
}

export const TILT: Tilt = { c: COS, k: VIEW_KEYSTONE };
export const FLAT: Tilt = { c: 1, k: 0 };

/** World point -> screen px (origin top-left). */
export function project(cam: ViewCam, x: number, y: number, t: Tilt = TILT): [number, number] {
  const hh = cam.height / 2;
  const b = (t.k * t.c) / hh;
  const u = (x - cam.cx) / cam.wpp;
  const v = (y - cam.cy) / cam.wpp;
  const d = Math.max(1e-3, 1 - b * v);
  return [u / d + cam.width / 2, (v * t.c) / d + hh];
}

/** Screen px -> world point on the ground. */
export function unproject(cam: ViewCam, sx: number, sy: number, t: Tilt = TILT): [number, number] {
  const hh = cam.height / 2;
  const b = (t.k * t.c) / hh;
  const xs = sx - cam.width / 2;
  const ys = sy - hh;
  const v = ys / (t.c + b * ys);
  const u = xs * (1 - b * v);
  return [cam.cx + u * cam.wpp, cam.cy + v * cam.wpp];
}

/**
 * The ground a screen of half extents (hw, hh) px sees, in centre px: half
 * width at the far edge (the widest), and the distance up and down from the
 * centre. Multiply by wpp for world units.
 */
export function footprint(hw: number, hh: number, t: Tilt = TILT) {
  return { hx: hw / (1 - t.k), up: hh / (t.c * (1 - t.k)), down: hh / (t.c * (1 + t.k)) };
}

/** Ground area seen through the tilt over the flat view of the same screen. */
export function footprintArea(t: Tilt = TILT) {
  return 1 / (t.c * (1 - t.k * t.k) * (1 - t.k * t.k));
}

/**
 * Zoom factor that keeps the tilted view's ground area equal to the flat
 * view's, so tile counts and what a mower can see stay as tuned.
 */
export const TILT_ZOOM = 1 / Math.sqrt(footprintArea());

/**
 * The lawn draws its state at one texel per 2^level world units. Each level
 * holds the longer side of the ground in view to at most LAWN_MAX_ACROSS
 * texels, so a 16:9 or 16:10 screen draws under ~40,000 texels (and a texel is never
 * finer than a base tile). Past the tier's own ring tile (Orbit-scale views,
 * where a ring tile is under a pixel) a texel stands for a block of tiles:
 * the stroke lines still give it smooth, true cut edges.
 * `prev` adds hysteresis so the level doesn't flicker as the camera breathes.
 */
export const LAWN_MAX_ACROSS = 250;
export const LAWN_MAX_LEVEL = 14;

export function lawnLevel(longSide: number, prev = -1) {
  const across = (l: number) => longSide / (1 << l);
  if (prev >= 0 && across(prev) <= LAWN_MAX_ACROSS && !(prev > 0 && across(prev - 1) < LAWN_MAX_ACROSS * 0.45)) return prev;
  let kl = 0;
  while (kl < LAWN_MAX_LEVEL && across(kl) > LAWN_MAX_ACROSS) kl++;
  return kl;
}

/** The ground a screen sees, in world units: its longer side and its area (the trapezoid). */
export function groundInView(width: number, height: number, wpp: number) {
  const fp = footprint(width / 2, height / 2);
  const top = fp.hx * 2;
  const bottom = (fp.hx * 2 * (1 - TILT.k)) / (1 + TILT.k);
  const depth = fp.up + fp.down;
  return { long: Math.max(top, depth) * wpp, area: ((top + bottom) / 2) * depth * wpp * wpp };
}
