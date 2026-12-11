import { ringAt, RING_COUNT } from "./world";

export type TileVisit = (k: number, tx: number, ty: number) => void;

/**
 * Visit every tile whose centre lies inside the capsule swept by a deck of
 * width w from (x0,y0) to (x1,y1). Tiles use their own ring's size, so one
 * stroke can cross a ring boundary. Server and clients call this with the same
 * quantised inputs, so they mark exactly the same tiles.
 */
export function rasterStroke(x0: number, y0: number, x1: number, y1: number, w: number, visit: TileVisit) {
  const r = w / 2;
  const minX = Math.min(x0, x1) - r;
  const maxX = Math.max(x0, x1) + r;
  const minY = Math.min(y0, y1) - r;
  const maxY = Math.max(y0, y1) + r;
  let kLo = RING_COUNT;
  let kHi = 0;
  const pts = [minX, minY, maxX, minY, minX, maxY, maxX, maxY, (minX + maxX) / 2, (minY + maxY) / 2];
  for (let i = 0; i < pts.length; i += 2) {
    const k = ringAt(pts[i], pts[i + 1]);
    if (k < kLo) kLo = k;
    if (k > kHi) kHi = k;
  }
  const dx = x1 - x0;
  const dy = y1 - y0;
  const l2 = dx * dx + dy * dy;
  const r2 = r * r;
  for (let k = kLo; k <= kHi; k++) {
    const s = 1 << k;
    const mixed = kLo !== kHi;
    const tx0 = Math.floor(minX / s);
    const tx1 = Math.floor(maxX / s);
    const ty0 = Math.floor(minY / s);
    const ty1 = Math.floor(maxY / s);
    for (let ty = ty0; ty <= ty1; ty++) {
      const cy = (ty + 0.5) * s;
      for (let tx = tx0; tx <= tx1; tx++) {
        const cx = (tx + 0.5) * s;
        let t = l2 > 0 ? ((cx - x0) * dx + (cy - y0) * dy) / l2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = cx - x0 - dx * t;
        const ey = cy - y0 - dy * t;
        if (ex * ex + ey * ey > r2) continue;
        if (mixed && ringAt(cx, cy) !== k) continue;
        visit(k, tx, ty);
      }
    }
  }
}

/** Visit tiles inside an annulus (Moon barber crater ring) or a disc (inner = 0). */
export function rasterRing(x: number, y: number, inner: number, outer: number, visit: TileVisit) {
  const minX = x - outer;
  const maxX = x + outer;
  const minY = y - outer;
  const maxY = y + outer;
  let kLo = RING_COUNT;
  let kHi = 0;
  for (const [px, py] of [[minX, minY], [maxX, minY], [minX, maxY], [maxX, maxY], [x, y]]) {
    const k = ringAt(px, py);
    kLo = Math.min(kLo, k);
    kHi = Math.max(kHi, k);
  }
  const i2 = inner * inner;
  const o2 = outer * outer;
  for (let k = kLo; k <= kHi; k++) {
    const s = 1 << k;
    for (let ty = Math.floor(minY / s); ty <= Math.floor(maxY / s); ty++) {
      const cy = (ty + 0.5) * s - y;
      for (let tx = Math.floor(minX / s); tx <= Math.floor(maxX / s); tx++) {
        const cx = (tx + 0.5) * s - x;
        const d2 = cx * cx + cy * cy;
        if (d2 > o2 || d2 < i2) continue;
        if (kLo !== kHi && ringAt(cx + x, cy + y) !== k) continue;
        visit(k, tx, ty);
      }
    }
  }
}

/** Quantise a world coordinate to the 1/16-unit grid strokes travel on. */
export function q16(v: number) {
  return Math.round(v * 16) / 16;
}
