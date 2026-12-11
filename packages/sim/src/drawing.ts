import type { TileStore } from "./tiles";

/**
 * A Stripes drawing is its tile grid, never an image: two bytes per tile,
 * row by row from the top-left of the lawn.
 *   byte 0: bit 7 = mowed, bits 0-6 = mow direction (as stored on the field)
 *   byte 1: seconds between the mow and the end of the round, capped at 255
 * The server stores it deflated (a few KB) and both the gallery and the
 * og:image render the picture from it with `renderDrawing`, so there is
 * nothing to moderate but stripes, and no object storage.
 */
export interface Drawing {
  w: number;
  h: number;
  grid: Uint8Array;
}

/** Stripes mode's lawn, in tiles, and the round length. */
export const STRIPES_LAWN = { w: 72, h: 44 } as const;
export const STRIPES_ROUND_S = 180;

/** Reads a bounded lawn (centred on the origin, ring 0) out of a tile store. */
export function captureDrawing(store: TileStore, w: number, h: number, now: number): Drawing {
  const grid = new Uint8Array(w * h * 2);
  const x0 = -Math.floor(w / 2);
  const y0 = -Math.floor(h / 2);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const age = store.age(0, x0 + i, y0 + j, now);
      if (age === Infinity) continue;
      const o = (j * w + i) * 2;
      grid[o] = 0x80 | (store.dir(0, x0 + i, y0 + j) & 127);
      grid[o + 1] = Math.min(255, Math.round(age));
    }
  }
  return { w, h, grid };
}

export function mowedCount(d: Drawing) {
  let n = 0;
  for (let i = 0; i < d.grid.length; i += 2) if (d.grid[i] & 0x80) n++;
  return n;
}

/** Same two-tone rule as the lawn shader: the tone flips across one diagonal. */
export function toneOf(dir: number) {
  const a = ((dir & 127) / 128) * Math.PI * 2;
  return Math.cos(a + 2.3561945) >= 0 ? 1 : 0;
}

// Lawn grass light ramp (shadowed -> mid -> sunlit), the shader's values.
const LO = [0.155, 0.405, 0.15];
const MID = [0.4, 0.64, 0.16];
const HI = [0.61, 0.79, 0.19];

function ramp(k: number, out: number[]) {
  k = k < 0 ? 0 : k > 1.2 ? 1.2 : k;
  if (k < 0.5) {
    const t = k * 2;
    out[0] = LO[0] + (MID[0] - LO[0]) * t;
    out[1] = LO[1] + (MID[1] - LO[1]) * t;
    out[2] = LO[2] + (MID[2] - LO[2]) * t;
  } else {
    const t = k * 2 - 1;
    out[0] = MID[0] + (HI[0] - MID[0]) * t;
    out[1] = MID[1] + (HI[1] - MID[1]) * t;
    out[2] = MID[2] + (HI[2] - MID[2]) * t;
  }
}

function hash(x: number, y: number) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Length of the positive part of (x, y): the outside distance of a rounded rect. */
function len2(x: number, y: number) {
  x = x > 0 ? x : 0;
  y = y > 0 ? y : 0;
  return Math.sqrt(x * x + y * y);
}

const wx = [0, 0, 0, 0];
const wy = [0, 0, 0, 0];
/** Uniform cubic B-spline weights for taps at -1, 0, 1, 2 around a fraction t. */
function bspline(t: number, w: number[]) {
  const u = 1 - t;
  w[0] = (u * u * u) / 6;
  w[1] = (4 - 6 * t * t + 3 * t * t * t) / 6;
  w[2] = (1 + 3 * t + 3 * t * t - 3 * t * t * t) / 6;
  w[3] = (t * t * t) / 6;
}

function vnoise(x: number, y: number) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy);
  const b = hash(ix + 1, iy);
  const c = hash(ix, iy + 1);
  const d = hash(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

export interface RenderOpts {
  /** Page colour behind the floating lawn, 0-255 RGB. */
  page?: [number, number, number];
  /** Lawn margin as a share of the shorter side. */
  margin?: number;
  /** Dark page around the lawn. */
  dark?: boolean;
  /** Night-grade the lawn itself. */
  night?: boolean;
  /** Transparent page: the lawn and its shadow only, to sit on any surface. */
  clear?: boolean;
}

/**
 * Paints a drawing as a small lawn floating on the page, in the game's own
 * colours: tall turf on a sunlit diagonal ramp, mown stripes lighter and
 * warmer in two tones by direction, fine blade grain, soft stripe edges and a
 * fuzzy outline. Pure arithmetic (no canvas), so the Worker can run it too.
 * Returns RGBA bytes, outW x outH.
 */
// Fixed noise tables, built once: the per-pixel loop only indexes them.
const NT = 64;
let grainTab: Float32Array | null = null;
let mottleTab: Float32Array | null = null;
function tables() {
  if (!grainTab) {
    grainTab = new Float32Array(NT * NT);
    mottleTab = new Float32Array(NT * NT);
    for (let y = 0; y < NT; y++)
      for (let x = 0; x < NT; x++) {
        grainTab[y * NT + x] = hash(x, y) - 0.5;
        mottleTab[y * NT + x] = vnoise(x / 5, y / 5) - 0.5;
      }
  }
  return [grainTab, mottleTab!] as const;
}

export function renderDrawing(d: Drawing, outW: number, outH: number, o: RenderOpts = {}): Uint8ClampedArray {
  const [grainT, mottleT] = tables();
  const page = o.page ?? (o.dark ? [27, 31, 25] : [243, 241, 232]);
  const out = new Uint8ClampedArray(outW * outH * 4);
  const margin = Math.round(Math.min(outW, outH) * (o.margin ?? 0.08));
  // Fit the lawn (aspect w:h) inside the margin.
  const s = Math.min((outW - margin * 2) / d.w, (outH - margin * 2) / d.h);
  const lw = d.w * s;
  const lh = d.h * s;
  const ox = (outW - lw) / 2;
  const oy = (outH - lh) / 2;
  const rad = Math.min(lw, lh) * 0.09;
  const fur = Math.max(1.2, s * 0.35);
  // The drawing stays in daylight on the dark theme too (a night grade hides the
  // stripes); only the page around it changes. `night` is for a dark-lawn still.
  const night = o.night ? [0.4, 0.48, 0.58] : null;
  const tall = [0, 0, 0];
  const cut = [0, 0, 0];
  const g = d.grid;
  const W = d.w;
  const H = d.h;
  // Per tile: mowed (0/1), and the age of the nearest mowed tile, so a
  // stripe's soft edge fades like the stripe beside it.
  const mow = new Uint8Array((W + 2) * (H + 2));
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) mow[(j + 1) * (W + 2) + i + 1] = g[(j * W + i) * 2] >> 7;
  // A mowed tile's own tone (0 on tall grass, so tone blends weight by coverage).
  const tn = new Uint8Array((W + 2) * (H + 2));
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) if (g[(j * W + i) * 2] & 0x80) tn[(j + 1) * (W + 2) + i + 1] = toneOf(g[(j * W + i) * 2]);
  // Padded per-tile code for the pixel loop: 0 tall, 1 or 2 mowed in tone 0 or 1.
  const W2 = W + 2;
  const code = new Uint8Array(W2 * (H + 2));
  for (let q = 0; q < code.length; q++) code[q] = mow[q] ? 1 + tn[q] : 0;
  const tileAge = new Float32Array(W * H);
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      let q = -1;
      if (mow[(j + 1) * (W + 2) + i + 1]) q = (j * W + i) * 2;
      else
        for (let k = 0; k < 8 && q < 0; k++) {
          const ii = i + [1, -1, 0, 0, 1, -1, 1, -1][k];
          const jj = j + [0, 0, 1, -1, 1, 1, -1, -1][k];
          if (ii >= 0 && jj >= 0 && ii < W && jj < H && g[(jj * W + ii) * 2] & 0x80) q = (jj * W + ii) * 2;
        }
      if (q < 0) continue;
      tileAge[j * W + i] = 1 - 0.3 * Math.min(1, g[q + 1] / 255);
    }
  const edge = Math.max(0.5 / s, 0.06);
  const cx = ox + lw / 2;
  const cy = oy + lh / 2;
  // Large-scale mottle on a coarse grid (one sample per 8 px), interpolated.
  const MC = 8;
  const mw = (outW >> 3) + 2;
  const mh = (outH >> 3) + 2;
  const mot = new Float32Array(mw * mh);
  // Wavelength about a sixth of the lawn, so it reads as light on the lawn, not as blotches.
  const ml = Math.max(24, Math.min(lw, lh) / 3);
  for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) mot[y * mw + x] = vnoise((x * MC) / ml, (y * MC) / ml) - 0.5;
  // The contact shadow is the lawn's outline dropped a little.
  const drop = Math.max(2, Math.min(outW, outH) * 0.012);
  for (let py = 0; py < outH; py++) {
    const qy = Math.abs(py + 0.5 - cy) - (lh / 2 - rad);
    const ty = (py + 0.5 - oy) / s - 0.5;
    const j0 = Math.floor(ty);
    const fy = ty - j0;
    const nj = Math.max(0, Math.min(H - 1, Math.round(ty)));
    const jc = Math.max(-1, Math.min(H - 1, j0)) + 1;
    const ly = (py - oy) / lh - 0.5;
    const qys = Math.abs(py + 0.5 - drop - cy) - (lh / 2 - rad);
    const my = Math.min(mh - 2, py >> 3);
    const fmy = (py & 7) / MC;
    for (let px = 0; px < outW; px++) {
      const p = (py * outW + px) * 4;
      // Rounded-rect signed distance, roughened into a fuzzy edge near it.
      const qx = Math.abs(px + 0.5 - cx) - (lw / 2 - rad);
      const sd = (qx > 0 || qy > 0 ? len2(qx, qy) : Math.max(qx, qy)) - rad;
      let a = 1;
      let shadow = 0;
      if (sd > -fur * 3) {
        const rough = grainT[((py >> 1) & 63) * NT + ((px >> 1) & 63)] * fur * 1.6 + mottleT[(py & 63) * NT + (px & 63)] * fur;
        a = Math.max(0, Math.min(1, 0.5 - (sd + rough) / 1.2));
        const sds = (qx > 0 || qys > 0 ? len2(qx, qys) : Math.max(qx, qys)) - rad;
        shadow = Math.max(0, Math.min(1, 0.5 - sds / (fur * 4))) * 0.1;
      }
      let r = page[0] * (1 - shadow);
      let gg = page[1] * (1 - shadow);
      let b = page[2] * (1 - shadow);
      if (a > 0) {
        const tx = (px + 0.5 - ox) / s - 0.5;
        const i0 = Math.floor(tx);
        const fx = tx - i0;
        // Coverage: flat inside a shape; near an edge, a cubic B-spline over the 4x4
        // tiles around, thresholded about a pixel wide, so a mown shape gets smooth
        // contours rather than tile stairs (the live lawn smooths its cuts too).
        // Tone between two stripes gets the same treatment.
        const q00 = jc * W2 + Math.max(-1, Math.min(W - 1, i0)) + 1;
        const c00 = code[q00];
        let m = c00 ? 1 : 0;
        let tone = c00 === 2 ? 1 : 0;
        if (c00 !== code[q00 + 1] || c00 !== code[q00 + W2] || c00 !== code[q00 + W2 + 1]) {
          bspline(fx, wx);
          bspline(fy, wy);
          let cov = 0;
          let tcov = 0;
          // Taps are clamped into the padded grid (one tile of border is all tall).
          for (let b = 0; b < 4; b++) {
            const jj = Math.max(-1, Math.min(H, j0 - 1 + b)) + 1;
            for (let a2 = 0; a2 < 4; a2++) {
              const q = jj * (W + 2) + Math.max(-1, Math.min(W, i0 - 1 + a2)) + 1;
              const wgt = wx[a2] * wy[b];
              cov += mow[q] * wgt;
              tcov += tn[q] * wgt;
            }
          }
          m = Math.max(0, Math.min(1, (cov - 0.4) / edge + 0.5));
          if (cov > 0) tone = Math.max(0, Math.min(1, (tcov / cov - 0.5) / edge + 0.5));
        }
        // Light: deep green bottom-left, sunlit top-right, mottled.
        const lx = (px - ox) / lw - 0.5;
        const mx = Math.min(mw - 2, px >> 3);
        const fmx = (px & 7) / MC;
        const m0 = mot[my * mw + mx] + (mot[my * mw + mx + 1] - mot[my * mw + mx]) * fmx;
        const m1 = mot[(my + 1) * mw + mx] + (mot[(my + 1) * mw + mx + 1] - mot[(my + 1) * mw + mx]) * fmx;
        const k = Math.max(0, Math.min(1, 0.7 + 1.25 * (lx * 0.93 - ly * 0.36) + (m0 + (m1 - m0) * fmy) * 0.14));
        ramp(k, tall);
        let tr = tall[0];
        let tg = tall[1];
        let tb = tall[2];
        if (m > 0) {
          const t = nj * W + Math.max(0, Math.min(W - 1, Math.round(tx)));
          // Older stripes are a touch softer, as they are on the field.
          const soft = tileAge[t];
          ramp(k + (0.11 + 0.11 * tone) * soft, cut);
          const wr = 1 + 0.035 * tone;
          const wb = 0.9 - 0.1 * tone;
          tr += (cut[0] * (1 + (wr - 1) * soft) - tr) * m;
          tg += (cut[1] - tg) * m;
          tb += (cut[2] * (1 + (wb - 1) * soft) - tb) * m;
        }
        // Blade grain: short streaks, finer and flatter on mown grass.
        const sh =
          1 + grainT[((py >> 1) & 63) * NT + (px & 63)] * 0.1 * (1 - 0.5 * m) + grainT[((py >> 2) & 63) * NT + (((px >> 1) + 17) & 63)] * 0.06;
        tr *= sh;
        tg *= sh;
        tb *= sh;
        if (night) {
          tr = tr * night[0] + 0.01;
          tg = tg * night[1] + 0.02;
          tb = tb * night[2] + 0.04;
        }
        r += (tr * 255 - r) * a;
        gg += (tg * 255 - gg) * a;
        b += (tb * 255 - b) * a;
      }
      if (o.clear) {
        // Lawn over a black shadow of strength `shadow`, unpremultiplied.
        const al = a + (1 - a) * shadow;
        if (al > 0) {
          const k2 = a / al;
          const lr = a > 0 ? (r - page[0] * (1 - shadow) * (1 - a)) / a : 0;
          const lg = a > 0 ? (gg - page[1] * (1 - shadow) * (1 - a)) / a : 0;
          const lb = a > 0 ? (b - page[2] * (1 - shadow) * (1 - a)) / a : 0;
          out[p] = lr * k2;
          out[p + 1] = lg * k2;
          out[p + 2] = lb * k2;
        }
        out[p + 3] = al * 255;
        continue;
      }
      out[p] = r;
      out[p + 1] = gg;
      out[p + 2] = b;
      out[p + 3] = 255;
    }
  }
  return out;
}
