import { project, unproject, type ViewCam as Cam } from "@mowfield/sim";

/** Re-Seed layers: same rules, a new setting each time (the shader's uLayer). */
export const LAYERS = ["Backyard", "Golf course", "Palace garden", "Moss garden", "Prairie"] as const;

// Read once: the game rewrites the URL to its party link when play starts.
const forced = typeof location === "undefined" ? null : new URLSearchParams(location.search).get("layer");
const FORCED = forced !== null && /^[0-4]$/.test(forced) ? Number(forced) : null;

export function layerOf(stars: number) {
  return FORCED ?? stars % LAYERS.length;
}

const SHRINK = 1.8;
const FADE_AT = 3.6;
const END = 5.6;
const REDUCED_END = 1.2;

const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);

/**
 * The Re-Seed pull-back. The last frame of the old world is cut out as a
 * planet ball that shrinks into a marble sitting on the new, bigger lawn while
 * the camera springs in on the fresh reel mower. Under reduced motion it is a
 * plain cross-fade from the old frame to the new.
 */
export class ReseedFx {
  private cv: HTMLCanvasElement;
  private snap: HTMLCanvasElement | null = null;
  private t0 = 0;
  private reduced = false;
  private anchor: { x: number; y: number; r: number } | null = null;

  constructor(after: HTMLElement) {
    this.cv = document.createElement("canvas");
    this.cv.setAttribute("aria-hidden", "true");
    this.cv.className = "pointer-events-none absolute inset-0 size-full";
    this.cv.style.display = "none";
    after.after(this.cv);
  }

  get active() {
    return !!this.snap;
  }

  /** Call right after the old world was drawn, in the same task, so the GL buffers are intact. */
  start(sources: HTMLCanvasElement[], w: number, h: number, dpr: number, reduced: boolean, now: number) {
    const snap = document.createElement("canvas");
    snap.width = Math.round(w * dpr);
    snap.height = Math.round(h * dpr);
    const c = snap.getContext("2d")!;
    for (const s of sources) c.drawImage(s, 0, 0, snap.width, snap.height);
    this.snap = snap;
    this.t0 = now;
    this.reduced = reduced;
    this.anchor = null;
    this.cv.width = snap.width;
    this.cv.height = snap.height;
    this.cv.style.display = "";
  }

  /** Seconds the camera should hold its far zoom before springing in. */
  static readonly HOLD = SHRINK;

  draw(now: number, cam: Cam, dpr: number) {
    const snap = this.snap;
    if (!snap) return;
    const t = (now - this.t0) / 1000;
    const W = cam.width;
    const H = cam.height;
    if (this.cv.width !== Math.round(W * dpr) || this.cv.height !== Math.round(H * dpr)) {
      this.cv.width = Math.round(W * dpr);
      this.cv.height = Math.round(H * dpr);
    }
    const c = this.cv.getContext("2d")!;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.cv.width, this.cv.height);
    if (t >= (this.reduced ? REDUCED_END : END)) {
      this.stop();
      return;
    }
    c.scale(dpr, dpr);
    if (this.reduced) {
      c.globalAlpha = 1 - t / REDUCED_END;
      c.drawImage(snap, 0, 0, W, H);
      return;
    }
    const R0 = Math.hypot(W, H) / 2;
    const R1 = Math.max(34, Math.min(W, H) * 0.085);
    const endX = W * 0.68;
    const endY = H * 0.34;
    let cx: number;
    let cy: number;
    let r: number;
    let p: number;
    if (t < SHRINK) {
      p = ease(t / SHRINK);
      cx = W / 2 + (endX - W / 2) * p;
      cy = H / 2 + (endY - H / 2) * p;
      r = R0 * (R1 / R0) ** p;
    } else {
      // From here the marble sits on the new lawn and the camera moves past it.
      if (!this.anchor) {
        const g = unproject(cam, endX, endY);
        this.anchor = { x: g[0], y: g[1], r: R1 * cam.wpp };
      }
      const s = project(cam, this.anchor.x, this.anchor.y);
      cx = s[0];
      cy = s[1];
      r = this.anchor.r / cam.wpp;
      p = 1;
    }
    c.globalAlpha = t < FADE_AT ? 1 : 1 - (t - FADE_AT) / (END - FADE_AT);
    if (r < R0 * 0.98) {
      // Contact shadow on the lawn, down-left (the light is top right).
      const sh = c.createRadialGradient(cx - r * 0.18, cy + r * 0.24, r * 0.6, cx - r * 0.18, cy + r * 0.24, r * 1.2);
      sh.addColorStop(0, `rgba(20, 30, 10, ${0.32 * p})`);
      sh.addColorStop(1, "rgba(20, 30, 10, 0)");
      c.fillStyle = sh;
      c.fillRect(cx - r * 1.5, cy - r * 1.2, r * 3, r * 3);
    }
    c.save();
    c.beginPath();
    c.arc(cx, cy, r, 0, Math.PI * 2);
    c.clip();
    // The old view shrinks with the ball, so the pull-back reads as distance.
    const k = r / R0;
    // The frame is a rectangle inside a round ball: under it, the same frame
    // scaled to cover the disc fills the corners with the old world's colours.
    const kc = (2 * r) / Math.min(W, H);
    if (kc > k) c.drawImage(snap, cx - (W / 2) * kc, cy - (H / 2) * kc, W * kc, H * kc);
    // and the frame itself eases to cover scale while the disc is still big, so no seam is left.
    const q = Math.min(1, p * 2);
    const kk = kc > k ? k + (kc - k) * q * q * (3 - 2 * q) : k;
    c.drawImage(snap, cx - (W / 2) * kk, cy - (H / 2) * kk, W * kk, H * kk);
    // Limb darkening, lit from the top right, growing in as it becomes a planet.
    const lim = c.createRadialGradient(cx + r * 0.3, cy - r * 0.3, r * 0.1, cx, cy, r);
    lim.addColorStop(0, "rgba(255, 250, 230, 0.10)");
    lim.addColorStop(0.6, "rgba(20, 24, 40, 0)");
    lim.addColorStop(1, `rgba(16, 20, 40, ${0.55 * p})`);
    c.fillStyle = lim;
    c.fillRect(cx - r, cy - r, r * 2, r * 2);
    c.restore();
    // A thin airy rim.
    c.beginPath();
    c.arc(cx, cy, r, 0, Math.PI * 2);
    c.lineWidth = Math.max(1.5, r * 0.05);
    c.strokeStyle = `rgba(214, 233, 245, ${0.7 * p})`;
    c.stroke();
  }

  stop() {
    this.snap = null;
    this.anchor = null;
    this.cv.style.display = "none";
  }

  dispose() {
    this.cv.remove();
  }
}
