import { footprint, TILT, CHUNK, chunkKey, classAtTile, ringAt, lawnLevel, type TileStore } from "@mowfield/sim";
import { FRAG, VERT } from "./lawn-shader";

/** Texels per side of the toroidal state texture. */
const N = 512;
/** Aim for at most this many texels across the view, so a full refill stays cheap. */

export interface LawnView {
  /** World point at the centre of the canvas. */
  cx: number;
  cy: number;
  /** World units per CSS pixel. */
  wpp: number;
  /** CSS size of the canvas. */
  width: number;
  height: number;
  /** Server time the tile ages are measured against, seconds. */
  now: number;
  /** Wall-clock seconds, for clouds and water. */
  time: number;
  dark: number;
  reduced: boolean;
  bounds: { w: number; h: number } | null;
  page: [number, number, number];
  /** Multiplies regrow times in the shader only; the start-screen demo keeps its stripes longer. */
  regrow?: number;
  /** 0..1: how far the camera is into Orbit, where the ground curves into a planet. */
  orbit?: number;
  /** Re-Seed layer look (layers.ts). */
  layer?: number;
}

export function webgl2Available() {
  try {
    const c = document.createElement("canvas");
    return !!c.getContext("webgl2");
  } catch {
    return false;
  }
}

/**
 * Draws the lawn from the client's mirror of the tile store. Tile state lives in
 * a 512x512 RGBA8UI texture that scrolls toroidally with the camera; each texel
 * holds one tile (or one sample of finer tiles at the current level):
 *   R,G: mow time (0.1 s units), B: bit 7 mowed + 7-bit direction, A: class | ring << 4.
 * The shader computes regrowth from the mow time, so nothing ticks per tile.
 */
export class Lawn {
  readonly gl: WebGL2RenderingContext;
  private prog!: WebGLProgram;
  private tex!: WebGLTexture;
  private u: Record<string, WebGLUniformLocation | null> = {};
  private cpu = new Uint8Array(N * N * 4);
  private texL!: WebGLTexture;
  /** Per texel: stroke-line offset and half-width of the tile it samples (0 = unknown). */
  private cpuL = new Uint8Array(N * N * 2);
  /** The mirror's stroke-line records (ClientMirror.lines). */
  lines: Map<number, Uint8Array> = new Map();
  private kl = -1;
  /** Texel index range currently filled, inclusive. */
  private win = { x0: 0, y0: 0, x1: -1, y1: -1 };
  private dirty = { u0: N, v0: N, u1: -1, v1: -1 };
  private lost = false;
  dpr = 1;
  lastFillMs = 0;

  constructor(
    readonly canvas: HTMLCanvasElement,
    private seed: number,
    private tiles: TileStore,
  ) {
    const gl = canvas.getContext("webgl2", { premultipliedAlpha: true, alpha: true, antialias: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("WebGL2 unavailable");
    this.gl = gl;
    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.lost = true;
    });
    canvas.addEventListener("webglcontextrestored", () => {
      this.lost = false;
      this.init();
      this.kl = -1;
    });
    this.init();
  }

  private init() {
    const gl = this.gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? "link");
    this.prog = p;
    gl.useProgram(p);
    for (const n of ["uState", "uRes", "uCam", "uWpp", "uTexel", "uNowQ", "uTime", "uWind", "uBladePx", "uViewW", "uBounds", "uDark", "uPage", "uRegrow", "uTiltC", "uTiltB", "uLine", "uSeed", "uOrbit", "uLayer"]) this.u[n] = gl.getUniformLocation(p, n);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(p, "aPos");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    this.tex = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8UI, N, N);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.uniform1i(this.u.uState, 0);
    this.texL = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.texL);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RG8UI, N, N);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.uniform1i(this.u.uLine, 1);
    gl.activeTexture(gl.TEXTURE0);
  }

  /** New field (a new seed or a fresh tile store): forget everything. */
  reset(seed: number, tiles: TileStore) {
    this.seed = seed;
    this.tiles = tiles;
    this.kl = -1;
  }

  private texel(ix: number, iy: number, withClass: boolean) {
    const S = 1 << this.kl;
    const px = (ix + 0.5) * S;
    const py = (iy + 0.5) * S;
    const k = ringAt(px, py);
    const s = 1 << k;
    const tx = Math.floor(px / s);
    const ty = Math.floor(py / s);
    const o = ((iy & (N - 1)) * N + (ix & (N - 1))) * 4;
    const d = this.cpu;
    if (withClass) d[o + 3] = classAtTile(this.seed, k, tx, ty) | (k << 4);
    const cx = Math.floor(tx / CHUNK);
    const cy = Math.floor(ty / CHUNK);
    const c = this.tiles.chunks.get(chunkKey(k, cx, cy));
    if (c && !c.blank) {
      const i = ((ty - cy * CHUNK) * CHUNK + (tx - cx * CHUNK)) * 3;
      d[o] = c.data[i];
      d[o + 1] = c.data[i + 1];
      d[o + 2] = c.data[i + 2];
    } else {
      d[o] = 0;
      d[o + 1] = 0;
      d[o + 2] = 0;
    }
    // The tile's stroke line, if the record is still for its current cut. When
    // the texel is coarser than the tile (Orbit-scale views) it stands for the
    // block, and the shader stretches the line's capsule to the texel.
    const ol = o >> 1;
    this.cpuL[ol] = 0;
    this.cpuL[ol + 1] = 0;
    if (d[o + 2] & 0x80) {
      const L = this.lines.get(chunkKey(k, cx, cy));
      if (L) {
        const j = ((ty - cy * CHUNK) * CHUNK + (tx - cx * CHUNK)) * 4;
        if (L[j + 1] && L[j + 2] === d[o] && L[j + 3] === d[o + 1]) {
          this.cpuL[ol] = L[j];
          this.cpuL[ol + 1] = L[j + 1];
        }
      }
    }
    this.markDirty(ix & (N - 1), iy & (N - 1));
  }

  private markDirty(u: number, v: number) {
    const D = this.dirty;
    if (u < D.u0) D.u0 = u;
    if (u > D.u1) D.u1 = u;
    if (v < D.v0) D.v0 = v;
    if (v > D.v1) D.v1 = v;
  }

  private fill(x0: number, y0: number, x1: number, y1: number, withClass = true) {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.texel(x, y, withClass);
  }

  /** A tile changed in the mirror: refresh the texels it covers. */
  onTile(k: number, tx: number, ty: number) {
    if (this.kl < 0) return;
    const W = this.win;
    if (k >= this.kl) {
      const f = 1 << (k - this.kl);
      const x0 = Math.max(W.x0, tx * f);
      const x1 = Math.min(W.x1, (tx + 1) * f - 1);
      const y0 = Math.max(W.y0, ty * f);
      const y1 = Math.min(W.y1, (ty + 1) * f - 1);
      if (x1 - x0 > 64 || y1 - y0 > 64) return;
      this.fill(x0, y0, x1, y1, false);
    } else {
      const S = 1 << this.kl;
      const s = 1 << k;
      const ix = Math.floor(((tx + 0.5) * s) / S);
      const iy = Math.floor(((ty + 0.5) * s) / S);
      if (ix < W.x0 || ix > W.x1 || iy < W.y0 || iy > W.y1) return;
      // The texel samples the tile under its own centre; only refresh if that is this tile.
      const cx = Math.floor(((ix + 0.5) * S) / s);
      const cy = Math.floor(((iy + 0.5) * S) / s);
      if (cx === tx && cy === ty) this.texel(ix, iy, false);
    }
  }

  /** A whole chunk arrived or was dropped. */
  onChunk(k: number, cx: number, cy: number) {
    if (this.kl < 0) return;
    const S = 1 << this.kl;
    const span = CHUNK << k;
    const W = this.win;
    const x0 = Math.max(W.x0, Math.floor((cx * span) / S));
    const x1 = Math.min(W.x1, Math.floor(((cx + 1) * span - 1e-6) / S));
    const y0 = Math.max(W.y0, Math.floor((cy * span) / S));
    const y1 = Math.min(W.y1, Math.floor(((cy + 1) * span - 1e-6) / S));
    if (x1 < x0 || y1 < y0) return;
    this.fill(x0, y0, x1, y1, false);
  }

  private ensureWindow(v: LawnView, viewW: number) {
    const kl = lawnLevel(viewW, this.kl);
    const S = 1 << kl;
    const m = 6;
    // The ground in view is the tilted camera's trapezoid; cover its bounding box.
    const fp = footprint(v.width / 2, v.height / 2);
    const need = {
      x0: Math.floor((v.cx - fp.hx * v.wpp) / S) - m,
      y0: Math.floor((v.cy - fp.up * v.wpp) / S) - m,
      x1: Math.floor((v.cx + fp.hx * v.wpp) / S) + m,
      y1: Math.floor((v.cy + fp.down * v.wpp) / S) + m,
    };
    const W = this.win;
    if (kl === this.kl && need.x0 >= W.x0 && need.y0 >= W.y0 && need.x1 <= W.x1 && need.y1 <= W.y1) return;
    const t0 = performance.now();
    const pad = 20;
    const nw = { x0: need.x0 - pad, y0: need.y0 - pad, x1: need.x1 + pad, y1: need.y1 + pad };
    // Keep the window inside the texture.
    if (nw.x1 - nw.x0 + 1 > N) {
      nw.x0 = need.x0;
      nw.x1 = Math.min(need.x1, nw.x0 + N - 1);
    }
    if (nw.y1 - nw.y0 + 1 > N) {
      nw.y0 = need.y0;
      nw.y1 = Math.min(need.y1, nw.y0 + N - 1);
    }
    const overlap = kl === this.kl && nw.x0 <= W.x1 && nw.x1 >= W.x0 && nw.y0 <= W.y1 && nw.y1 >= W.y0;
    this.kl = kl;
    if (!overlap) {
      this.fill(nw.x0, nw.y0, nw.x1, nw.y1);
    } else {
      // Fill only the strips that are new.
      for (let y = nw.y0; y <= nw.y1; y++) {
        const rowOld = y >= W.y0 && y <= W.y1;
        for (let x = nw.x0; x <= nw.x1; x++) {
          if (rowOld && x >= W.x0 && x <= W.x1) continue;
          this.texel(x, y, true);
        }
      }
    }
    this.win = nw;
    this.lastFillMs = performance.now() - t0;
  }

  private upload() {
    const D = this.dirty;
    if (D.u1 < 0) return;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, N);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, D.u0);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, D.v0);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, D.u0, D.v0, D.u1 - D.u0 + 1, D.v1 - D.v0 + 1, gl.RGBA_INTEGER, gl.UNSIGNED_BYTE, this.cpu);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.texL);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, D.u0, D.v0, D.u1 - D.u0 + 1, D.v1 - D.v0 + 1, gl.RG_INTEGER, gl.UNSIGNED_BYTE, this.cpuL);
    gl.activeTexture(gl.TEXTURE0);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    D.u0 = N;
    D.v0 = N;
    D.u1 = -1;
    D.v1 = -1;
  }

  render(v: LawnView) {
    if (this.lost) return;
    const gl = this.gl;
    const dpr = this.dpr;
    const bw = Math.max(1, Math.round(v.width * dpr));
    const bh = Math.max(1, Math.round(v.height * dpr));
    if (this.canvas.width !== bw || this.canvas.height !== bh) {
      this.canvas.width = bw;
      this.canvas.height = bh;
    }
    const viewW = v.width * v.wpp;
    // Choose the texel level by the longer side of the ground in view (portrait phones see far up the screen).
    const fp = footprint(v.width / 2, v.height / 2);
    this.ensureWindow(v, Math.max(fp.hx * 2, fp.up + fp.down) * v.wpp);
    this.upload();
    gl.viewport(0, 0, bw, bh);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.prog);
    const u = this.u;
    gl.uniform2f(u.uRes, bw, bh);
    gl.uniform2f(u.uCam, v.cx, v.cy);
    gl.uniform1f(u.uWpp, v.wpp / dpr);
    gl.uniform1f(u.uTexel, 1 << this.kl);
    gl.uniform1f(u.uNowQ, (v.now * 10) % 65536);
    gl.uniform1f(u.uTime, v.time);
    gl.uniform1f(u.uWind, v.reduced ? 0 : 1);
    gl.uniform1f(u.uBladePx, 3 * dpr);
    gl.uniform1f(u.uViewW, viewW);
    gl.uniform2f(u.uBounds, v.bounds ? v.bounds.w / 2 : 0, v.bounds ? v.bounds.h / 2 : 0);
    gl.uniform1f(u.uDark, v.dark);
    gl.uniform1f(u.uRegrow, v.regrow ?? 1);
    gl.uniform1f(u.uTiltC, TILT.c);
    gl.uniform1f(u.uTiltB, (TILT.k * TILT.c) / (bh / 2));
    gl.uniform3f(u.uPage, v.page[0], v.page[1], v.page[2]);
    gl.uniform1ui(u.uSeed, this.seed >>> 0);
    gl.uniform1f(u.uOrbit, v.orbit ?? 0);
    gl.uniform1i(u.uLayer, v.layer ?? 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  dispose() {
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}
