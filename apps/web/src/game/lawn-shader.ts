// The lawn: one full-screen fragment shader over a toroidal tile-state texture.
// Written for Mowfield from first principles (hashed blade segments, value-noise
// fBm for drifting cloud shadows); see CREDITS for the methods it draws on.
import { RIVER } from "@mowfield/sim";
import { WORLD_GLSL } from "./world-glsl";

const RIVER_RING = RIVER.ring;

export const VERT = /* glsl */ `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

export const FRAG = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;

uniform usampler2D uState;
uniform usampler2D uLine;  // per texel: stroke-line offset, half-width (x16); 0 = unknown
uniform vec2 uRes;       // drawing buffer px
uniform vec2 uCam;       // world point at the screen centre
uniform float uWpp;      // world units per drawing-buffer px
uniform float uTexel;    // world units per state texel (2^kl)
uniform float uNowQ;     // now in 0.1 s units, mod 65536
uniform float uTime;     // seconds, for clouds and water
uniform float uWind;     // 0 under reduced motion
uniform float uBladePx;  // blade cell size in drawing-buffer px
uniform float uViewW;    // view width in world units (cloud scale)
uniform vec2 uBounds;    // half extents of a bounded lawn; 0 = endless
uniform float uDark;     // 0 light, 1 dark
uniform vec3 uPage;      // page colour (bounded lawn sits on it)
uniform float uRegrow;   // regrow time multiplier (shader only)
uniform float uTiltC;    // cos(camera pitch): depth foreshortening at the centre
uniform float uTiltB;    // keystone per drawing-buffer px (view.ts: K * c / half height)
uniform float uOrbit;    // 0..1: the camera is out in Orbit, where the ground curves away
uniform int uLayer;      // Re-Seed layer: 0 backyard, 1 golf course, 2 palace garden, 3 moss garden, 4 prairie

out vec4 outColor;

// ---------- hashing and noise ----------
uint hashu(uvec2 v) {
  uint h = v.x * 0x27d4eb2du ^ v.y * 0x165667b1u;
  h = (h ^ (h >> 15u)) * 0x2c1b3c6du;
  h = (h ^ (h >> 12u)) * 0x297a2d39u;
  return h ^ (h >> 15u);
}
float h01(uvec2 v) { return float(hashu(v) & 0xffffffu) / 16777216.0; }
vec2 h2(ivec2 c, uint s) {
  uint a = hashu(uvec2(c) + uvec2(s * 7919u, s * 104729u));
  return vec2(float(a & 0xffffu), float(a >> 16u)) / 65536.0;
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  uvec2 u = uvec2(ivec2(i) + ivec2(1 << 20));
  float a = h01(u), b = h01(u + uvec2(1, 0)), c = h01(u + uvec2(0, 1)), d = h01(u + uvec2(1, 1));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + vec2(17.1, 9.3); a *= 0.5; }
  return s / 0.9375;
}

${WORLD_GLSL}

// ---------- tile state ----------
const float REGROW[8] = float[8](30.0, 60.0, 90.0, 90.0, 120.0, 180.0, 240.0, 60.0);

bool outside(vec2 p) {
  return uBounds.x > 0.0 && (abs(p.x) > uBounds.x || abs(p.y) > uBounds.y);
}

// One texel: class, whether it shows as mowed, how strongly (1 just cut,
// fading to 0 as it regrows), blade height, mow direction and stripe tone.
void texel(ivec2 ti, out int cls, out float cover, out float fade, out float grow, out vec2 dir, out float tone) {
  uvec4 v = texelFetch(uState, ti & ivec2(511), 0);
  cls = int(v.a & 15u);
  cover = 0.0; fade = 0.0; grow = 1.0; dir = vec2(0.0); tone = 0.5;
  if ((v.b & 128u) != 0u && cls < 8) {
    float t = float(v.r | (v.g << 8u));
    float age = mod(uNowQ - t + 65536.0, 65536.0) / 10.0;
    float f = age / (REGROW[cls] * uRegrow);
    if (f < 1.0) {
      // Three stages (stubble, short, tall), eased so regrowth never pops.
      grow = f < 0.4 ? mix(0.2, 0.36, f / 0.4) : mix(0.5, 0.95, (f - 0.4) / 0.6);
      float a = float(v.b & 127u) / 128.0 * 6.2831853;
      dir = vec2(cos(a), sin(a));
      tone = step(0.0, cos(a + 2.3561945)); // two tones only, by direction
      cover = 1.0;
      fade = 1.0 - smoothstep(0.45, 1.0, f);
    }
  }
}

// The state field, bilinearly blended across four texels. Coverage is
// thresholded to a crisp edge about a pixel wide; the bilinear blend makes
// that edge a smooth contour rather than a tile staircase. Tone and fade are
// averaged over the mowed texels only, so a stripe keeps its own shade right
// up to its edge, and the mow direction comes from the strongest mowed texel
// (averaging opposite passes would cancel it out).
struct St { float mowed; float grow; float tone; vec2 dir; float feat; int fcls; float len; float wf; vec3 lo; vec3 mid; vec3 hi; };

void grassPal(int c, out vec3 lo, out vec3 mid, out vec3 hi, out float len);

St smoothState(vec2 p, float edgeNoise, float edgeW) {
  vec2 g = p / uTexel - 0.5;
  ivec2 i0 = ivec2(floor(g));
  vec2 f = fract(g);
  St r;
  r.grow = 0.0; r.tone = 0.0; r.dir = vec2(0.0); r.feat = 0.0; r.fcls = 8; r.len = 0.0; r.wf = 0.0;
  r.lo = vec3(0.0); r.mid = vec3(0.0); r.hi = vec3(0.0);
  float cov = 0.0, fade = 0.0, bestF = 0.0, bestC = 0.0, growM = 0.0;
  for (int k = 0; k < 4; k++) {
    ivec2 o = ivec2(k & 1, k >> 1);
    float w = (o.x == 1 ? f.x : 1.0 - f.x) * (o.y == 1 ? f.y : 1.0 - f.y);
    int cls; float cover, fd, grow, tone; vec2 dir;
    texel(i0 + o, cls, cover, fd, grow, dir, tone);
    // Tiles with a stroke line are drawn by cutAt; this blend covers the rest.
    if (texelFetch(uLine, (i0 + o) & ivec2(511), 0).g != 0u) cover = 0.0;
    if (cls >= 8) {
      r.feat += w;
      if (w > bestF) { bestF = w; r.fcls = cls; }
      cls = 1; cover = 0.0;
    }
    float wc = w * cover;
    cov += wc;
    fade += wc * fd;
    growM += wc * grow;
    r.tone += wc * tone;
    if (wc > bestC) { bestC = wc; r.dir = dir; }
  }
  float ic = 1.0 / max(cov, 1e-4);
  float edge = smoothstep(0.5 - edgeW, 0.5 + edgeW, cov + edgeNoise);
  r.tone = cov > 1e-4 ? smoothstep(0.5 - edgeW, 0.5 + edgeW, r.tone * ic) : 0.5;
  r.mowed = edge * fade * ic;
  r.grow = mix(1.0, growM * ic, edge);
  return r;
}

// Cut edges that follow the mower's real path. Each cut tile carries the line
// of the stroke that last cut it (ClientMirror.lines); the union of short
// capsules along those lines over the 3x3 tiles around this point is the swept
// deck itself, so a diagonal pass has a straight edge and a circle a round one,
// whatever the tile grid. A newer cut lies over an older one: the newest
// covering stroke sets the tone, the next older fills in under its soft edge.
struct Cut { float cov; float m; float grow; float tone; vec2 dir; };

Cut cutAt(vec2 p, float aaw) {
  float S = uTexel;
  uint a0 = texelFetch(uState, ivec2(floor(p / S)) & ivec2(511), 0).a;
  float s0 = max(S, exp2(float((a0 >> 4u) & 7u)));
  vec2 c0 = (floor(p / s0) + 0.5) * s0;
  float nAge = 1e9, nc = 0.0, nf = 0.0, ng = 1.0, nt = 0.5;
  float uc = 0.0, uf = 0.0, ug = 1.0, ut = 0.5;
  vec2 nd = vec2(0.0), ud = vec2(0.0);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    ivec2 ti = ivec2(floor((c0 + vec2(i, j) * s0) / S));
    uvec2 L = texelFetch(uLine, ti & ivec2(511), 0).rg;
    if (L.y == 0u) continue;
    int cls; float cover, fd, grow, tone; vec2 dir;
    texel(ti, cls, cover, fd, grow, dir, tone);
    if (cover < 0.5) continue;
    uvec4 v = texelFetch(uState, ti & ivec2(511), 0);
    float s = exp2(float((v.a >> 4u) & 7u));
    vec2 tc = (floor((vec2(ti) + 0.5) * S / s) + 0.5) * s;
    float rr = float(L.y) / 16.0 * s;
    float off = (float(L.x) - 128.0) / 127.0 * rr;
    vec2 q = p - tc;
    float al = dot(q, dir);
    float pe = dot(q, vec2(-dir.y, dir.x)) - off;
    float hl = 0.6 * max(s, S);
    float cv = smoothstep(rr + aaw, rr - aaw, length(vec2(al - clamp(al, -hl, hl), pe)));
    if (cv <= 0.0) continue;
    float age = mod(uNowQ - float(v.r | (v.g << 8u)) + 65536.0, 65536.0);
    if (age < nAge - 0.5) {
      if (nc > uc) { uc = nc; uf = nf; ug = ng; ut = nt; ud = nd; }
      nAge = age; nc = cv; nf = fd; ng = grow; nt = tone; nd = dir;
    } else if (age <= nAge + 0.5) {
      if (cv > nc) { nc = cv; nf = fd; ng = grow; nt = tone; nd = dir; }
    } else if (cv > uc) {
      uc = cv; uf = fd; ug = grow; ut = tone; ud = dir;
    }
  }
  Cut r;
  float wu = (1.0 - nc) * uc;
  r.cov = nc + wu;
  float iw = 1.0 / max(r.cov, 1e-4);
  r.m = nc * nf + wu * uf;
  r.tone = r.cov > 0.0 ? (nc * nt + wu * ut) * iw : 0.5;
  r.grow = (nc * ng + wu * ug) * iw;
  r.dir = nc >= wu ? nd : ud;
  return r;
}

// Grass-class colour, blended across four texels at a noise-warped position so
// the borders between lawn, clover and tall grass wander like real patches
// instead of following the tile grid.
void palAt(vec2 q, inout St r) {
  vec2 g = q / uTexel - 0.5;
  ivec2 i0 = ivec2(floor(g));
  vec2 f = smoothstep(0.0, 1.0, fract(g));
  for (int k = 0; k < 4; k++) {
    ivec2 o = ivec2(k & 1, k >> 1);
    float w = (o.x == 1 ? f.x : 1.0 - f.x) * (o.y == 1 ? f.y : 1.0 - f.y);
    uint a = texelFetch(uState, (i0 + o) & ivec2(511), 0).a;
    int cls = int(a & 15u);
    // Under a feature, the ring's own grass (a bed in wheat is ringed by wheat).
    if (cls >= 8) cls = RL_GRASS[int((a >> 4u) & 7u) % 6];
    vec3 lo, mid, hi; float len;
    grassPal(cls, lo, mid, hi, len);
    r.lo += w * lo; r.mid += w * mid; r.hi += w * hi;
    r.len += w * len;
    if (cls == 3) r.wf += w;
  }
}

// ---------- palette ----------
// Each class is a light ramp: shadowed (bottom-left of the view) -> mid ->
// sunlit (top-right). Lawn is sampled from the visual reference's captures:
// it shifts from blue-green in shadow to yellow-green in sun.
void grassPal(int c, out vec3 lo, out vec3 mid, out vec3 hi, out float len) {
  lo = vec3(0.155, 0.405, 0.150); mid = vec3(0.400, 0.640, 0.160); hi = vec3(0.610, 0.790, 0.190); len = 1.0;
  if (c == 0) { // clover: cooler, rounder, shorter
    lo = vec3(0.140, 0.400, 0.190); mid = vec3(0.360, 0.625, 0.230); hi = vec3(0.560, 0.775, 0.300); len = 0.8;
  } else if (c == 2) { // tall grass: the lawn's hue, a step deeper, longer blades
    lo = vec3(0.125, 0.350, 0.125); mid = vec3(0.330, 0.570, 0.140); hi = vec3(0.530, 0.715, 0.170); len = 1.3;
  } else if (c == 3) { // wildflowers: meadow green
    lo = vec3(0.17, 0.36, 0.13); mid = vec3(0.36, 0.53, 0.17); hi = vec3(0.58, 0.68, 0.24); len = 1.2;
  } else if (c == 4) { // wheat: gold
    lo = vec3(0.48, 0.36, 0.12); mid = vec3(0.70, 0.56, 0.23); hi = vec3(0.88, 0.76, 0.40); len = 1.4;
  } else if (c == 5) { // giant grass: blue-green
    lo = vec3(0.06, 0.24, 0.17); mid = vec3(0.15, 0.40, 0.27); hi = vec3(0.32, 0.56, 0.36); len = 1.5;
  } else if (c == 6) { // moon moss: silver-lilac
    lo = vec3(0.26, 0.27, 0.35); mid = vec3(0.45, 0.46, 0.55); hi = vec3(0.68, 0.69, 0.76); len = 1.1;
  }
  // Re-Seed layers: same rules, a new setting. Lawn-like grasses take the
  // layer's turf; wheat, giant grass and moon moss keep their ring's colour.
  if (uLayer == 0 || c == 4 || c == 6) return;
  vec3 L0, L1, L2; float lk;
  if (uLayer == 1) {        // golf course: cool emerald, fine and short
    L0 = vec3(0.07, 0.34, 0.17); L1 = vec3(0.22, 0.58, 0.25); L2 = vec3(0.45, 0.76, 0.33); lk = 0.72;
  } else if (uLayer == 2) { // palace garden: deep, blue-leaning green
    L0 = vec3(0.06, 0.27, 0.15); L1 = vec3(0.18, 0.48, 0.24); L2 = vec3(0.38, 0.66, 0.31); lk = 0.85;
  } else if (uLayer == 3) { // moss garden: deep velvet moss, very short
    L0 = vec3(0.10, 0.25, 0.10); L1 = vec3(0.27, 0.45, 0.18); L2 = vec3(0.50, 0.63, 0.30); lk = 0.6;
  } else {                  // prairie: dry, golden green, long
    L0 = vec3(0.30, 0.36, 0.13); L1 = vec3(0.55, 0.58, 0.24); L2 = vec3(0.77, 0.75, 0.38); lk = 1.35;
  }
  // Keep each grass's own step from the lawn (clover cooler, tall deeper...).
  vec3 base = vec3(0.400, 0.640, 0.160);
  vec3 dv = mid - base;
  lo = L0 + dv * 0.8; mid = L1 + dv * 0.8; hi = L2 + dv * 0.8; len *= lk;
}

vec3 ramp(vec3 lo, vec3 mid, vec3 hi, float k) {
  k = clamp(k, 0.0, 1.2);
  return k < 0.5 ? mix(lo, mid, k * 2.0) : mix(mid, hi, k * 2.0 - 1.0);
}

// ---------- features ----------
// Golf bunker / raked gravel: pale ground with soft raked lines.
vec3 raked(vec2 p, float cell, vec3 a, vec3 b, float n) {
  float rt = max(exp2(float((texelFetch(uState, ivec2(floor(p / uTexel)) & ivec2(511), 0).a >> 4u) & 7u)), uTexel);
  vec2 q = p / (rt * 0.9);
  float w = vnoise(p / (rt * 6.0)) * 2.4;
  float lines = 0.5 + 0.5 * sin((q.x * 0.8 + q.y * 0.6 + w) * 3.14159);
  return mix(a, b, n) * (0.93 + 0.07 * lines) * (0.96 + 0.06 * vnoise(p / (rt * 0.3)));
}

vec3 featureColor(int c, vec2 p, float cell) {
  float n = fbm(p / (cell * 3.0));
  if (c == 8 && uLayer == 1) return raked(p, cell, vec3(0.84, 0.76, 0.56), vec3(0.91, 0.85, 0.67), n);   // sand bunker
  if (c == 8 && uLayer == 3) return raked(p, cell, vec3(0.70, 0.68, 0.63), vec3(0.80, 0.78, 0.72), n);   // raked gravel
  if (c == 8) { // flower bed: leafy clumps on mulch, each clump one kind of flower
    // Clumps are sized in the ring's tiles (world units), so a bed keeps its
    // look as the camera zooms; ~2.4 tiles per clump.
    float rt = exp2(float((texelFetch(uState, ivec2(floor(p / uTexel)) & ivec2(511), 0).a >> 4u) & 7u));
    float sc = max(rt, uTexel) * 2.4;
    vec3 col = mix(vec3(0.30, 0.20, 0.14), vec3(0.40, 0.29, 0.19), n) * (0.92 + 0.12 * vnoise(p / (sc * 0.06)));
    vec2 q = p / sc;
    ivec2 b0 = ivec2(floor(q - 0.5));
    vec2 L = normalize(vec2(0.6, -0.8)); // light from the top right (screen y is down)
    // Nearest four clumps (2x2 around the fragment). A clump centre sits
    // 0.25-0.75 into its cell and reaches at most R <= 0.72 (wobble only
    // shrinks it), so no clump outside the 2x2 can touch this fragment.
    for (int j = 0; j <= 1; j++) for (int i = 0; i <= 1; i++) {
      ivec2 cc = b0 + ivec2(i, j);
      vec2 hr = h2(cc, 11u);
      vec2 o = vec2(cc) + 0.25 + 0.5 * hr;
      float R = 0.56 + 0.16 * h01(uvec2(cc + ivec2(1 << 20)) + 5u);
      vec2 dq = q - o;
      float wob = vnoise(dq * 3.0 + vec2(cc) * 7.1) * 0.16;
      float dm = length(dq) / R + wob;
      dm += vnoise(q * 4.5 + 13.0) * 0.1; // scalloped by the leaves
      // contact shadow of the clump, offset down-left
      float shd = smoothstep(1.05, 0.8, length(dq + vec2(0.05, -0.07)) / R + wob);
      col *= 1.0 - 0.35 * shd;
      float leafA = smoothstep(1.0, 0.92, dm);
      if (leafA <= 0.0) continue;
      // leaves: overlapping soft strokes, lit top right, darker at the clump's rim
      // Overlapping leaves: one ellipse per small cell, pointing away from the
      // clump's middle; the highest (by hash) covering leaf wins. Each is lit
      // along its length, with a midrib and a darker rim where it overlaps.
      vec2 lq = q * 4.5;
      ivec2 li = ivec2(floor(lq));
      float tz = -1.0, tu = 0.0, tv = 0.0, te = 1.0;
      for (int lj = -1; lj <= 1; lj++) for (int lii = -1; lii <= 1; lii++) {
        ivec2 c2 = li + ivec2(lii, lj);
        vec2 hc = h2(c2, 23u);
        vec2 lc = vec2(c2) + hc;
        vec2 out2 = lc / 4.5 - o;
        float an = atan(out2.y, out2.x) + (hc.x - 0.5) * 1.2;
        vec2 ax = vec2(cos(an), sin(an));
        vec2 d2 = lq - lc;
        float u = dot(d2, ax), v = dot(d2, vec2(-ax.y, ax.x));
        float e = length(vec2(u / 0.95, v / 0.5));
        if (e > 1.0) continue;
        float z = hc.y;
        if (z > tz) { tz = z; tu = u / 0.95; tv = v / 0.5; te = e; }
      }
      float lit = 0.5 + 0.5 * dot(normalize(dq + 1e-4), L) * smoothstep(0.0, 0.8, dm);
      float along = tz < 0.0 ? 0.3 : 0.5 + 0.5 * tu;
      vec3 leaf = mix(vec3(0.11, 0.25, 0.10), vec3(0.33, 0.51, 0.19), clamp(0.1 + 0.35 * along + 0.4 * lit - 0.25 * dm, 0.0, 1.0));
      leaf *= mix(0.74, 1.0, smoothstep(1.0, 0.8, te));          // rim
      leaf *= 1.0 - 0.12 * smoothstep(0.08, 0.0, abs(tv)) * step(0.0, tz); // midrib
      col = mix(col, leaf, leafA);
    }
    // Flowers after every clump's leaves, so a neighbour's leaves never clip a bloom.
    for (int j = 0; j <= 1; j++) for (int i = 0; i <= 1; i++) {
      ivec2 cc = b0 + ivec2(i, j);
      vec2 o = vec2(cc) + 0.25 + 0.5 * h2(cc, 11u);
      float R = 0.56 + 0.16 * h01(uvec2(cc + ivec2(1 << 20)) + 5u);
      float pick = h01(uvec2(cc + ivec2(1 << 20)) + 9u);
      // Palace garden: roses only (crimson, blush, cream); prairie: wild blues and golds.
      if (uLayer == 2) pick = pick < 0.5 ? 0.1 : pick < 0.8 ? 0.8 : 0.6;
      else if (uLayer == 4) pick = pick < 0.5 ? 0.95 : 0.4;
      vec3 pet = pick < 0.25 ? vec3(0.88, 0.43, 0.33) : pick < 0.47 ? vec3(0.96, 0.82, 0.40) : pick < 0.68 ? vec3(0.95, 0.92, 0.84) : pick < 0.86 ? vec3(0.85, 0.56, 0.66) : vec3(0.68, 0.62, 0.84);
      if (uLayer == 2 && pick < 0.25) pet = vec3(0.70, 0.15, 0.19); // crimson rose
      vec3 eye = pick < 0.47 ? vec3(0.36, 0.22, 0.12) : vec3(0.92, 0.70, 0.26);
      int nf = 3 + int(h01(uvec2(cc + ivec2(1 << 20)) + 13u) * 3.0);
      for (int k = 0; k < 5; k++) {
        if (k >= nf) break;
        uint ku = uint(k) * 31u + 17u;
        vec2 fr = h2(cc + ivec2(k * 101, k * 37), ku) * 2.0 - 1.0;
        vec2 fc = o + fr * R * 0.42;
        float fs = R * (0.15 + 0.15 * h01(uvec2(cc + ivec2(1 << 20)) + ku));
        vec2 fd = (q - fc) / fs;
        float r = length(fd);
        if (r > 1.25) continue;
        float th = atan(fd.y, fd.x) + 6.2832 * h01(uvec2(cc + ivec2(1 << 20)) + ku + 3u);
        // five rounded petals: lobes from |cos|, flattened so they read as petals, not star points
        float edge = 0.62 + 0.38 * pow(abs(cos(2.5 * th)), 0.45);
        float a = smoothstep(edge + 0.08, edge - 0.04, r);
        // a soft shadow under each bloom, then the petals, then the eye
        float fsh = smoothstep(1.0, 0.6, length(fd + vec2(0.14, -0.18)));
        col *= 1.0 - 0.25 * fsh * (1.0 - a);
        float pl = 0.86 + 0.24 * dot(normalize(fd + 1e-4), L) * r + 0.08 * (1.0 - r);
        col = mix(col, pet * pl * (0.94 + 0.06 * cos(10.0 * th)), a);
        col = mix(col, eye, smoothstep(0.28, 0.2, r));
      }
    }
    return col;
  }
  // c == 10, Backyard path: stepping stones in fine gravel
  vec2 q = p / (cell * 2.2);
  ivec2 ci = ivec2(floor(q));
  float best = 9.0, second = 9.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    ivec2 cc = ci + ivec2(i, j);
    vec2 o = vec2(cc) + 0.2 + 0.6 * h2(cc, 5u);
    float d = length(q - o);
    if (d < best) { second = best; best = d; } else if (d < second) second = d;
  }
  float edge = smoothstep(0.02, 0.12, second - best);
  vec3 gravel = mix(vec3(0.66, 0.60, 0.50), vec3(0.74, 0.68, 0.57), vnoise(p / (cell * 0.35)));
  // Palace garden: paths are clipped pale gravel walks, no stepping stones.
  if (uLayer == 2) return gravel * 1.08;
  vec3 stone = mix(vec3(0.80, 0.75, 0.64), vec3(0.88, 0.84, 0.74), n);
  return mix(gravel, stone, edge);
}

// Light comes from the top right of the screen; world y grows down the screen.
const vec2 LIGHT = vec2(0.6, -0.8);

float sdBox(vec2 p, vec2 b) {
  vec2 d = abs(p) - b;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}

// Water shared by ponds and rivers: depth t (0 at the edge, 1 deep), a slow
// sky reflection, glints, and streaks along the flow for rivers.
vec3 water(vec2 p, float s, float t, vec2 flow, bool river) {
  vec3 shallow = vec3(0.38, 0.59, 0.53);
  vec3 deep = river ? vec3(0.13, 0.33, 0.40) : vec3(0.12, 0.30, 0.33);
  vec3 col = mix(shallow, deep, smoothstep(0.0, 1.0, t));
  vec2 drift = vec2(uTime * 0.03 * uWind);
  col = mix(col, vec3(0.66, 0.81, 0.80), smoothstep(0.55, 0.85, fbm(p / (s * 7.0) + drift)) * 0.28 * t);
  if (river) {
    vec2 nv = vec2(-flow.y, flow.x);
    float st = vnoise(vec2(dot(p, flow) / (s * 3.0) - uTime * 0.5 * uWind, dot(p, nv) / (s * 0.3)));
    col = mix(col, vec3(0.62, 0.79, 0.78), smoothstep(0.62, 0.9, st) * 0.35);
  }
  float glint = smoothstep(0.72, 0.76, vnoise(p / (s * 0.5) + drift * 6.0));
  return mix(col, vec3(0.86, 0.93, 0.90), glint * 0.4 * t);
}

// Every world feature at p, drawn from its true shape (world-glsl.ts). rgb +
// coverage; turfMul darkens the grass around it (cast shadows, contact shade).
vec4 featureLayer(vec2 p, int k, float lw, float c, out float turfMul) {
  turfMul = 1.0;
  vec4 outc = vec4(0.0);
  if (plainSeed()) return outc;
  float s = exp2(float(k));
  // Blade-scale rag: grass grows a little over every edge.
  float fr = (vnoise(p / (c * 1.1)) - 0.5) * c * 1.6;

  if (k == ${RIVER_RING}) {
    vec2 flow;
    float rd = riverDist(p, flow);
    float bank = 1.1 * s;
    if (rd < bank + 2.0 * c) {
      float a = smoothstep(lw, -lw, rd - bank + fr * 0.7);
      // dry pebble bank -> wet mud -> water
      vec3 dry = mix(vec3(0.62, 0.55, 0.40), vec3(0.72, 0.65, 0.49), vnoise(p / (s * 0.5)));
      dry *= 0.9 + 0.12 * smoothstep(0.55, 0.75, vnoise(p / (s * 0.16)));
      vec3 col = mix(vec3(0.38, 0.32, 0.23), dry, smoothstep(-0.1 * s, 0.7 * s, rd));
      float wm = smoothstep(lw, -lw, rd + 0.15 * s);
      if (wm > 0.0) {
        vec2 fl2;
        float shadeD = riverDist(p + LIGHT * 1.2 * s, fl2);
        vec3 w = water(p, s, clamp(-rd / (2.2 * s), 0.0, 1.0), flow, true);
        w *= 1.0 - 0.22 * smoothstep(-0.6 * s, 0.2 * s, shadeD); // the bank shades the water on the sunny side
        w = mix(w, vec3(0.78, 0.86, 0.80), smoothstep(0.12 * s, 0.0, abs(rd + 0.2 * s)) * 0.3);
        col = mix(col, w, wm);
      }
      outc = vec4(col, a);
      turfMul *= 1.0 - 0.12 * smoothstep(bank + 0.8 * s, bank, rd);
    }
  }

  Feat ft;
  float F = featCellSize(k);
  if (!featCell(k, ivec2(floor(p / F)), ft)) return outc;
  float sv = s * ft.fs; // visual scale for heights and post spacing
  int kind = ft.kind;
  vec3 col = vec3(0.0);
  float a = 0.0;

  if (kind == 8) { // flower bed
    float d = featDist(ft, p, 1.0);
    if (d > 2.0 * s) return outc;
    a = smoothstep(lw, -lw, d + fr * 0.6);
    turfMul *= 1.0 - 0.14 * smoothstep(0.7 * s, 0.0, d);
    col = featureColor(8, p, c * 3.0);
  } else if (kind == 10 && k == 0) { // garden path
    float d = featDist(ft, p, 1.0);
    if (d > 2.0 * s) return outc;
    a = smoothstep(lw, -lw, d + fr * 0.6);
    col = featureColor(10, p, c * 3.0);
  } else if (kind == 10) { // driveway: poured concrete in slabs, straight-edged
    vec2 uv = segUV(ft, p);
    float d = uv.x - ft.w * 0.5;
    if (d > 2.0 * s) return outc;
    a = smoothstep(lw, -lw, d + fr * 0.5);
    col = mix(vec3(0.71, 0.69, 0.64), vec3(0.80, 0.78, 0.72), fbm(p / (s * 2.5)));
    col *= 0.95 + 0.07 * vnoise(p / (s * 0.12));
    float per = ft.w * 1.25;
    float jt = abs(fract(uv.y / per) - 0.5) * per;
    col *= 1.0 - 0.2 * smoothstep(lw * 1.2 + 0.04 * s, 0.0, jt);
    col *= 1.0 - 0.10 * smoothstep(-0.5 * s, 0.0, d);
    col *= 1.0 - 0.08 * smoothstep(0.7, 0.95, fbm(p / (s * 1.6) + 5.0)); // old stains
  } else if (kind == 11) { // hedge: a clipped, raised bush; lit top, darker near face, cast shadow
    float H = ft.w * 0.42;
    float scal = (vnoise(p / (s * 0.5)) - 0.5) * s * 0.5 + (vnoise(p / (s * 0.18)) - 0.5) * s * 0.22;
    float d = segUV(ft, p).x - ft.w * 0.5 + worldRag(p, s) * 0.3 + scal;
    // shadow: thrown away from the sun, plus a short drop straight down the screen
    float ds = min(featDist(ft, p + LIGHT * H * 1.6, 1.0), featDist(ft, p + vec2(0.0, -H * 0.9), 1.0)) + scal;
    turfMul *= 1.0 - 0.42 * smoothstep(0.3 * s, -0.4 * s, ds);
    turfMul *= 1.0 - 0.15 * smoothstep(0.6 * s, 0.0, d);
    if (d > lw) return outc;
    a = smoothstep(lw, -lw, d);
    // the top: where the base footprint shifted up the screen by the height still covers p
    vec2 uvT = segUV(ft, p + vec2(0.0, H));
    float dT = uvT.x - ft.w * 0.5 + worldRag(p, s) * 0.3 + scal;
    float top = smoothstep(0.12 * s, -0.12 * s, max(d, dT));
    float dome = sqrt(clamp(1.0 - pow(uvT.x / (ft.w * 0.5), 2.0), 0.0, 1.0));
    float b0 = vnoise(p / (s * 0.3));
    vec2 bg = vec2(vnoise((p + vec2(0.07 * s, 0.0)) / (s * 0.3)), vnoise((p + vec2(0.0, 0.07 * s)) / (s * 0.3))) - b0;
    float leafLit = dot(normalize(bg + 1e-5), LIGHT) * min(1.0, length(bg) * 12.0);
    float clump = smoothstep(0.25, 0.7, b0);
    float lit = 0.45 + 0.28 * dome + 0.25 * leafLit + 0.15 * clump;
    vec3 topC = mix(vec3(0.12, 0.27, 0.10), vec3(0.50, 0.66, 0.24), clamp(lit, 0.0, 1.0));
    float hf = clamp(dT / H, 0.0, 1.0);
    vec3 faceC = mix(vec3(0.16, 0.30, 0.12), vec3(0.07, 0.17, 0.07), hf) * (0.85 + 0.3 * clump);
    col = mix(faceC, topC, top);
    col *= 0.8 + 0.2 * smoothstep(0.2, 0.5, vnoise(p / (s * 0.1)));
  } else if (kind == 9) { // pond: shore, shallows, depth, bank shade
    float d = featDist(ft, p, 1.0);
    if (d > 2.0 * s) return outc;
    a = smoothstep(lw, -lw, d + fr * 0.7);
    turfMul *= 1.0 - 0.1 * smoothstep(0.8 * s, 0.0, d);
    float wd = d + 0.4 * s;
    col = mix(vec3(0.36, 0.30, 0.21), vec3(0.56, 0.49, 0.35), smoothstep(-0.4 * s, 0.0, d));
    col *= 0.9 + 0.14 * smoothstep(0.6, 0.8, vnoise(p / (s * 0.14)));
    float wm = smoothstep(lw, -lw, wd);
    if (wm > 0.0) {
      float depth = clamp(-wd / (min(ft.ab.x, ft.ab.y) * 0.6), 0.0, 1.0);
      vec3 w = water(p, s, depth, vec2(1.0, 0.0), false);
      float shadeD = featDist(ft, p + LIGHT * 1.2 * s, 1.0) + 0.4 * s;
      w *= 1.0 - 0.22 * smoothstep(-0.6 * s, 0.2 * s, shadeD);
      w = mix(w, vec3(0.80, 0.88, 0.82), smoothstep(0.1 * s, 0.0, abs(wd + 0.12 * s)) * 0.3);
      col = mix(col, w, wm);
    }
  } else if (kind == 12) { // sand bunker (moon dust in Orbit)
    float d = featDist(ft, p, 1.0);
    if (d > 2.0 * s) return outc;
    a = smoothstep(lw, -lw, d + fr * 0.6);
    bool moon = k >= 5;
    col = moon ? mix(vec3(0.58, 0.57, 0.63), vec3(0.70, 0.69, 0.75), fbm(p / (s * 3.0)))
               : mix(vec3(0.81, 0.72, 0.53), vec3(0.89, 0.81, 0.63), fbm(p / (s * 3.0)));
    col *= 0.96 + 0.06 * vnoise(p / (s * 0.12));
    if (!moon) {
      vec2 rd = vec2(cos(ft.rot), sin(ft.rot));
      col *= 0.97 + 0.03 * sin(dot(p, rd) / (s * 0.18));
    }
    if (moon) {
      // a dust-floored crater: the wall nearest the sun is in shadow, the far
      // wall is lit, and a raised lip rings it (drawn over the moss outside).
      float R = min(ft.ab.x, ft.ab.y);
      vec2 n = normalize(p - ft.c + 1e-4);
      float inner = clamp(-d / (0.35 * R), 0.0, 1.0);
      float wall = 1.0 - inner;
      col *= 1.0 - 0.38 * wall * smoothstep(-0.2, 0.9, dot(n, LIGHT));
      col *= 1.0 + 0.22 * wall * smoothstep(-0.2, 0.9, -dot(n, LIGHT));
      float lip = smoothstep(0.16 * R, 0.0, abs(d - 0.05 * R + fr * 0.3));
      float lipA = lip * smoothstep(lw, -lw, d - 0.2 * R);
      vec3 lipC = vec3(0.74, 0.73, 0.79) * (1.0 + 0.18 * dot(n, LIGHT));
      col = mix(col, lipC, lipA * step(0.0, d));
      a = max(a, lipA * 0.9);
      turfMul *= 1.0 - 0.3 * smoothstep(0.3 * R, 0.0, d) * smoothstep(0.0, 0.8, -dot(n, LIGHT));
    } else {
      float dl = featDist(ft, p + LIGHT * 0.9 * s, 1.0);
      col *= 1.0 - 0.24 * smoothstep(-0.4 * s, 0.3 * s, dl);
    }
  } else if (kind == 13) { // fence: posts and two rails, standing up off the ground
    float h = 3.0 * sv;
    float rt = 0.26 * sv;
    float dsh = segUV(ft, p + LIGHT * 1.1 * sv).x - 0.3 * sv;
    turfMul *= 1.0 - 0.3 * smoothstep(0.15 * sv, -0.15 * sv, dsh);
    float r1 = segUV(ft, p + vec2(0.0, h * 0.38)).x - rt;
    float r2 = segUV(ft, p + vec2(0.0, h * 0.8)).x - rt;
    float P = 5.0 * sv;
    vec2 t = normalize(ft.e1 - ft.c);
    float L = length(ft.e1 - ft.c);
    vec2 uvm = segUV(ft, p + vec2(0.0, h * 0.5));
    float idx = clamp(floor(uvm.y / P + 0.5), 0.0, floor(L / P));
    vec2 B = ft.c + t * idx * P;
    vec2 pw = vec2(0.34 * sv, h * 0.5 + 0.1 * sv);
    float dp = sdBox(p - (B - vec2(0.0, h * 0.5)), pw) - 0.06 * sv;
    float dEnd = sdBox(p - (ft.e1 - vec2(0.0, h * 0.5)), pw) - 0.06 * sv;
    dp = min(dp, dEnd);
    // posts throw short shadows too
    float dps = sdBox(p + LIGHT * 1.1 * sv - B, vec2(0.4 * sv)) ;
    turfMul *= 1.0 - 0.25 * smoothstep(0.1 * sv, -0.1 * sv, dps);
    float ar = smoothstep(lw, -lw, min(r1, r2));
    float ap = smoothstep(lw, -lw, dp);
    a = max(ar, ap);
    if (a <= 0.0) return outc;
    float grain = vnoise(vec2(dot(p, t) / (s * 2.4), dot(p, vec2(-t.y, t.x)) / (s * 0.12)));
    vec3 rail = mix(vec3(0.50, 0.36, 0.23), vec3(0.66, 0.51, 0.34), grain);
    float rr = min(r1, r2);
    rail *= mix(1.15, 0.78, smoothstep(-rt, 0.0, rr)); // rounded rail: lit middle, dark edges
    rail = mix(vec3(0.25, 0.17, 0.10), rail, smoothstep(0.0, -max(lw, 0.06 * sv), rr));
    vec3 post = mix(vec3(0.42, 0.30, 0.19), vec3(0.55, 0.40, 0.26), grain);
    float topY = (p.y - (B.y - h)) / (0.5 * sv);
    post = mix(post * 1.35, post, smoothstep(0.6, 1.0, topY)); // sunlit cap
    post = mix(vec3(0.22, 0.15, 0.09), post, smoothstep(0.0, -max(lw, 0.06 * sv), dp));
    col = mix(rail, post, ap);
  } else if (kind == 15) { // mesa: eroded flat top, banded cliff on the near side, scree, long shadow
    float H = 3.4 * sv;
    vec2 pT = p + vec2(0.0, H);
    vec2 pS = p + LIGHT * 6.0 * sv;
    // One erosion field, read at the base, the top and the shadow, so all three share an outline.
    float e0 = (fbm(p / (2.2 * sv)) - 0.5) * 2.6 * sv + (vnoise(p / (0.6 * sv)) - 0.5) * 0.7 * sv;
    float eT = (fbm(pT / (2.2 * sv)) - 0.5) * 2.6 * sv + (vnoise(pT / (0.6 * sv)) - 0.5) * 0.7 * sv;
    float eS = (fbm(pS / (2.2 * sv)) - 0.5) * 2.6 * sv;
    float d0 = featDist(ft, p, 1.0) + e0;
    float dT = featDist(ft, pT, 1.0) + eT;
    float ds = featDist(ft, pS, 1.0) + eS;
    turfMul *= 1.0 - 0.4 * smoothstep(1.2 * sv, -1.0 * sv, ds);
    turfMul *= 1.0 - 0.16 * smoothstep(1.4 * sv, 0.0, d0);
    // scree: loose rock fallen from the cliff, thinning out from its foot
    float scree = smoothstep(1.6 * sv, 0.0, d0) * smoothstep(0.62, 0.78, vnoise(p / (0.22 * sv)));
    if (d0 > lw) {
      if (scree <= 0.0) return outc;
      a = scree * 0.9;
      col = mix(vec3(0.55, 0.33, 0.22), vec3(0.70, 0.47, 0.32), vnoise(p / (0.1 * sv)));
    } else {
      a = smoothstep(lw, -lw, d0);
      float n = fbm(p / (s * 2.2));
      float top = max(d0, dT);
      if (top < 0.0) {
        col = mix(vec3(0.66, 0.40, 0.27), vec3(0.79, 0.54, 0.37), n);
        col *= 1.0 + 0.16 * smoothstep(-0.6 * sv, 0.0, top); // sunlit rim
        float shrub = smoothstep(0.78, 0.86, vnoise(p / (0.45 * sv)));
        col = mix(col, vec3(0.42, 0.42, 0.24), shrub * 0.7);
      } else {
        float hf = clamp(dT / H, 0.0, 1.0);
        float gully = vnoise(vec2(p.x / (0.35 * sv), hf * 1.5));
        float band = sin(hf * 17.0 + n * 4.0 + gully * 1.6) * 0.5 + 0.5;
        col = mix(vec3(0.47, 0.24, 0.16), vec3(0.66, 0.39, 0.25), band);
        col *= mix(1.0, 0.62, hf);
        col *= 0.82 + 0.26 * gully;
        col = mix(vec3(0.20, 0.12, 0.08), col, smoothstep(0.0, 0.08 * H, dT)); // the lip's shadow line
      }
    }
  } else {
    return outc;
  }
  // painter's order: the cell's feature sits over a river bank
  vec3 rgb = mix(outc.rgb, col, a);
  return vec4(rgb, max(outc.a, a));
}

// Orbit: craters pressed into the moss, two sizes. A bowl's wall on the sunny
// side is in shadow and the far wall catches the light; the rim is a raised
// lip. Multiplies the turf, so stripes run straight through them.
float craterMul(vec2 p, float s) {
  float m = 1.0;
  for (int Lr = 0; Lr < 2; Lr++) {
    float cs = s * (Lr == 0 ? 16.0 : 60.0);
    ivec2 ci = ivec2(floor(p / cs));
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      ivec2 cc = ci + ivec2(i, j);
      if (mu3(cc.x, cc.y, 900 + Lr) > (Lr == 0 ? 0.5 : 0.45)) continue;
      vec2 o = (vec2(cc) + 0.25 + 0.5 * vec2(mu3(cc.x, cc.y, 910 + Lr), mu3(cc.x, cc.y, 920 + Lr))) * cs;
      float R = cs * (0.1 + 0.13 * mu3(cc.x, cc.y, 930 + Lr));
      vec2 q = p - o;
      float d = length(q) / R;
      if (d > 1.4) continue;
      vec2 dir = q / max(length(q), 1e-4);
      float side = dot(dir, LIGHT);
      float bowl = smoothstep(1.0, 0.88, d);
      float wall = smoothstep(0.2, 1.0, d);
      m *= 1.0 - bowl * (0.07 + 0.34 * wall * max(side, 0.0) - 0.12 * wall * max(-side, 0.0));
      float rim = smoothstep(0.86, 1.02, d) * smoothstep(1.4, 1.02, d);
      m *= 1.0 + rim * (0.18 * side + 0.04);
    }
  }
  return m;
}

// Wildflowers standing in long meadow grass: one small bloom in some blade-
// scale cells, camera-relative like the blades so hashes stay exact far out.
vec4 flowerLayer(vec2 pr, float cs, float dens) {
  vec2 qc = uCam / cs;
  vec2 qi = floor(qc);
  vec2 q = (qc - qi) + pr / cs;
  ivec2 c0 = ivec2(floor(q));
  ivec2 cb = ivec2(qi);
  vec4 o = vec4(0.0);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    ivec2 cl = c0 + ivec2(i, j);
    ivec2 cg = cl + cb;
    vec2 r = h2(cg, 301u);
    if (r.x > dens) continue;
    vec2 ce = vec2(cl) + 0.2 + 0.6 * h2(cg, 302u);
    float rad = 0.17 + 0.1 * r.y;
    vec2 fd = (q - ce) / rad;
    float d = length(fd);
    if (d > 1.4) continue;
    float pick = h2(cg, 303u).x;
    vec3 pet = pick < 0.3 ? vec3(0.95, 0.93, 0.86) : pick < 0.55 ? vec3(0.97, 0.83, 0.36) : pick < 0.72 ? vec3(0.70, 0.60, 0.86) : pick < 0.88 ? vec3(0.92, 0.52, 0.62) : vec3(0.90, 0.42, 0.30);
    float th = atan(fd.y, fd.x) + 6.2832 * h2(cg, 304u).y;
    float edge = 0.68 + 0.32 * pow(abs(cos(2.5 * th)), 0.5);
    float sh = smoothstep(1.1, 0.6, length(fd + vec2(0.25, -0.3)));
    o.rgb = mix(o.rgb, vec3(0.0), sh * 0.25 * (1.0 - o.a));
    o.a = max(o.a, sh * 0.25);
    float a = smoothstep(edge + 0.12, edge - 0.08, d);
    vec3 pc = pet * (0.9 + 0.15 * dot(normalize(fd + 1e-4), LIGHT) * d);
    pc = mix(pc, vec3(0.93, 0.72, 0.25), smoothstep(0.32, 0.22, d));
    o.rgb = mix(o.rgb, pc, a);
    o.a = max(o.a, a);
  }
  return o;
}

float sdRoundRect(vec2 p, vec2 he, float r) {
  vec2 q = abs(p) - (he - r);
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

// Bounded lawn outline: a rounded rectangle with a slow wobble, so it reads as
// a cut-out of turf rather than a box. Negative inside.
float lawnSd(vec2 p, out vec2 n) {
  float r = min(uBounds.x, uBounds.y) * 0.22;
  vec2 he = uBounds + 0.35;
  float e = 0.02;
  float d = sdRoundRect(p, he, r);
  n = normalize(vec2(sdRoundRect(p + vec2(e, 0.0), he, r) - d, sdRoundRect(p + vec2(0.0, e), he, r) - d) + 1e-6);
  float s = min(uBounds.x, uBounds.y);
  // Hand-painted outline: long, gentle slopes plus a smaller wobble.
  float slope = (fbm(p / (s * 0.45) + 9.7) - 0.5) * s * 0.10;
  return d + slope + (fbm(p / 5.0 + 3.1) - 0.5) * 0.9 + (vnoise(p * 0.9) - 0.5) * 0.15;
}

float aaW;

// Blades on a grid sheared along the lean direction D: cells are su long
// (one blade length) and sv across, so a pixel only needs the 2x3 cells
// behind and beside it. pr is camera-relative; the integer part of the
// camera's grid position is folded into the cell index, so hashes stay exact
// far from the origin. Returns the topmost covering blade's depth (bz) and
// position along it (bt), and the coverage (ba).
void bladeLayer(vec2 pr, vec2 D, float su, float sv, float jit, float lenK, float wid, uint salt,
                float sd, vec2 nrm, bool bounded, inout float bz, inout float bt, inout float ba) {
  vec2 N = vec2(-D.y, D.x);
  vec2 qc = vec2(dot(uCam, D) / su, dot(uCam, N) / sv);
  vec2 qi = floor(qc);
  vec2 q = (qc - qi) + vec2(dot(pr, D) / su, dot(pr, N) / sv);
  ivec2 c0 = ivec2(floor(q));
  ivec2 cb = ivec2(qi);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 0; i++) {
      ivec2 cl = c0 + ivec2(i, j);
      ivec2 cg = cl + cb;
      for (int b = 0; b < 3; b++) {
        vec2 r = h2(cg, salt + uint(b) * 2u);
        vec2 r2 = h2(cg, salt + uint(b) * 2u + 1u);
        vec2 vq = q - (vec2(cl) + r);
        vec2 v = D * (vq.x * su) + N * (vq.y * sv);
        if (bounded && sd - dot(v, nrm) > -sv * 0.4) continue;
        float th = (r2.x - 0.5) * jit;
        vec2 d = D * cos(th) + N * sin(th);
        float L = su * (0.6 + 0.4 * r2.y) * lenK;
        float t = clamp(dot(v, d) / L, 0.0, 1.0);
        float w = wid * (1.0 - 0.7 * t);
        float a = smoothstep(w + aaW, w - aaW * 0.5, length(v - d * (t * L)));
        if (a < 0.02) continue;
        float z = fract(r.x * 13.7 + r2.x * 5.3 + r2.y * 2.1);
        if (z > bz) { bz = z; bt = t; }
        ba = max(ba, a);
      }
    }
  }
}

// Sparse dark tufts: a few blades fanning up from one root, the clumps that
// give tall turf its depth.
float tuftLayer(vec2 pr, vec2 D, float su, float sv, float wid, uint salt, float sd, vec2 nrm, bool bounded) {
  vec2 N = vec2(-D.y, D.x);
  vec2 qc = vec2(dot(uCam, D) / su, dot(uCam, N) / sv);
  vec2 qi = floor(qc);
  vec2 q = (qc - qi) + vec2(dot(pr, D) / su, dot(pr, N) / sv);
  ivec2 c0 = ivec2(floor(q));
  ivec2 cb = ivec2(qi);
  float ta = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 0; i++) {
      ivec2 cl = c0 + ivec2(i, j);
      ivec2 cg = cl + cb;
      vec2 r = h2(cg, salt);
      if (r.y > 0.5) continue;
      vec2 vq = q - (vec2(cl) + vec2(r.x, h2(cg, salt + 1u).x));
      vec2 v = D * (vq.x * su) + N * (vq.y * sv);
      if (bounded && sd - dot(v, nrm) > -sv * 0.3) continue;
      for (int b = 0; b < 4; b++) {
        vec2 r2 = h2(cg, salt + 2u + uint(b));
        float th = (float(b) - 1.5) * 0.3 + (r2.x - 0.5) * 0.25;
        vec2 d = D * cos(th) + N * sin(th);
        float L = su * (0.55 + 0.45 * r2.y);
        float t = clamp(dot(v, d) / L, 0.0, 1.0);
        float w = wid * (1.0 - 0.6 * t);
        ta = max(ta, smoothstep(w + aaW, w - aaW * 0.5, length(v - d * (t * L))));
      }
    }
  }
  return ta;
}

void main() {
  vec2 frag = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  // The camera is tilted: un-project this pixel onto the ground (view.ts).
  vec2 sc = frag - 0.5 * uRes;
  float gv = sc.y / (uTiltC + uTiltB * sc.y);
  float gd = 1.0 - uTiltB * gv;
  vec2 pr = vec2(sc.x * gd, gv) * uWpp;
  vec2 p = uCam + pr;
  // Blades keep their size on the ground, so they shrink toward the far edge;
  // anti-aliasing follows the local ground size of a pixel.
  float lw = uWpp * gd * max(1.0, gd / uTiltC);
  float c = uBladePx * uWpp;
  float aa = lw * 0.9;
  aaW = lw * 0.75;
  bool bounded = uBounds.x > 0.0;

  vec2 nrm = vec2(0.0);
  float sd = bounded ? lawnSd(p, nrm) : -1e9;

  // A faint warp keeps long stripe edges from looking ruled.
  vec2 warp = (vec2(vnoise(p / uTexel * 0.7), vnoise(p / uTexel * 0.7 + 41.0)) - 0.5) * uTexel * 0.06;
  float edgeW = clamp(lw / uTexel, 0.01, 0.25);
  float en = (vnoise(p / (c * 1.3)) - 0.5) * 0.06;
  St g = smoothState(p + warp, en, edgeW);
  Cut ct = cutAt(p + warp, lw * 0.6);
  if (ct.cov > 0.0) {
    g.tone = g.mowed > 0.0 ? mix(g.tone, ct.tone, ct.cov) : ct.tone;
    g.mowed = ct.m + (1.0 - ct.cov) * g.mowed;
    g.grow = mix(g.grow, ct.grow, ct.cov);
    if (ct.cov > 0.5) g.dir = ct.dir;
  }
  vec2 pw = vec2(fbm(p / (uTexel * 2.6) + 3.0), fbm(p / (uTexel * 2.6) + 17.0)) - 0.5;
  palAt(p + pw * uTexel * 5.0, g);

  // Light: mostly left to right, deep green at bottom-left and sunlit
  // yellow-green at top-right (top-left stays mid-dark), anchored to a bounded
  // lawn or to the screen. Soft lighter and darker clouds of turf, a few
  // hundred px across, mottle it.
  vec2 lp = bounded ? p / (2.0 * uBounds) : (frag / uRes - 0.5);
  float key = 0.70 + 1.25 * dot(lp, vec2(0.93, -0.36));
  float ms = bounded ? min(uBounds.x, uBounds.y) * 0.28 : uTexel * 14.0;
  float big = fbm(p / (uTexel * 20.0) + 7.0);
  float mot = fbm(p / ms + 23.0);
  float k = clamp(key + (big - 0.5) * 0.25 + (mot - 0.5) * 0.35, 0.0, 1.0);
  float m = g.mowed;
  vec3 tallC = ramp(g.lo, g.mid, g.hi, k);
  // Mown grass is the same turf, lighter and yellower: further up the ramp.
  // Two tones, set by mow direction.
  // Both sit clearly above the uncut turf and both are warm (yellower, less
  // blue); B is the lighter, warmer one, so the pair reads as two-tone stripes.
  // The golf course mows a crisper, stronger two-tone.
  vec3 cutC = ramp(g.lo, g.mid, g.hi, k + mix(0.11, 0.22, g.tone) * (uLayer == 1 ? 1.3 : 1.0));
  cutC *= mix(vec3(1.0, 1.0, 0.9), vec3(1.035, 1.0, 0.8), g.tone);
  vec3 baseC = mix(tallC, cutC, m);

  int ring = ringOf(p);
  float turfMul;
  vec4 feat = featureLayer(p, ring, lw, c, turfMul);
  float featA = feat.a;

  // Blades: tall grass leans up and to the right; mown grass lies short and
  // flat along the mow direction, so its stripe keeps the texture.
  vec2 Dt = normalize(vec2(0.56, -0.83));
  bool cut = m > 0.5;
  vec2 Dc = length(g.dir) > 1e-3 ? normalize(g.dir) : Dt;
  vec2 D = cut ? Dc : Dt;
  float g01 = clamp((g.grow - 0.2) / 0.75, 0.0, 1.0);
  float lenK = cut ? mix(0.55, 0.9, g01) : min(g.len, 1.3);
  float jit = cut ? 0.22 : 0.5;
  float su = c * 2.5;
  float wid = max(c * 0.17, lw * 0.4);
  float bz = -1.0, bt = 0.0, ba = 0.0;
  if (featA < 0.99) {
    bladeLayer(pr, D, su, c, jit, lenK, wid, 1u, sd, nrm, bounded, bz, bt, ba);
    bladeLayer(pr, D, su * 0.85, c * 1.15, jit, lenK, wid, 17u, sd, nrm, bounded, bz, bt, ba);
  }
  bz = max(bz, 0.0);
  // Between blades is shadowed turf, never a flat fill; mown turf is flatter.
  // Broad, soft strokes: little light-to-dark spread (ref luma SD ~6-10).
  vec3 gapC = baseC * mix(0.84, 0.92, m);
  float sh = mix(0.93, 1.09, bz) * (0.95 + 0.10 * bt);
  sh = mix(sh, mix(0.97, 1.05, bz) * (0.98 + 0.04 * bt), m);
  vec3 bladeC = baseC * sh;
  vec3 turf = mix(gapC, bladeC, ba);
  if (m < 0.5 && featA < 0.5) {
    float ta = tuftLayer(pr, normalize(vec2(0.18, -1.0)), c * 2.3, c * 4.5, wid * 1.15, 101u, sd, nrm, bounded);
    turf = mix(turf, tallC * vec3(0.78, 0.80, 0.70), ta * 0.6 * (1.0 - 2.0 * m));
  }
  if (g.wf > 0.05 && m < 0.3 && g.grow > 0.9 && featA < 0.5) {
    vec4 fl = flowerLayer(pr, c * 4.0, 0.42 * g.wf * (1.0 - m / 0.3));
    turf = mix(turf, fl.rgb, fl.a);
  }
  if (ring == 5) turf *= craterMul(p, 32.0);
  turf *= turfMul;
  ba *= 1.0 - featA;

  vec3 ground = mix(turf, feat.rgb, featA);

  // The turf body stops a little inside the outline; blades and fur feather it.
  float sdg = sd + c * 0.3 + (vnoise(p / (c * 0.9)) - 0.5) * c * 0.4;
  float groundA = smoothstep(0.0, -aa * 2.0, sdg);
  vec4 col = vec4(mix(bladeC, ground, groundA), max(groundA, ba));

  // Fur: short, fine strands all round a bounded lawn's edge, laid out in
  // edge coordinates (distance along straight sides, arc length on corners).
  if (bounded && sd > -c * 2.0 && sd < c * 3.0) {
    vec2 heL = uBounds + 0.35;
    float rL = min(uBounds.x, uBounds.y) * 0.22;
    vec2 qc = abs(p) - (heL - rL);
    float u = (qc.x > 0.0 && qc.y > 0.0)
      ? atan(qc.y, qc.x) * rL + 997.0 * sign(p.x) + 491.0 * sign(p.y)
      : (qc.x > qc.y ? p.y : p.x);
    float sp = c * 0.22;
    float k0 = floor(u / sp);
    for (int kk = -5; kk <= 5; kk++) {
      float ki = k0 + float(kk);
      uint ku = uint(int(ki) + 1048576);
      float hh = h01(uvec2(ku, 77u));
      float hh2 = h01(uvec2(ku, 91u));
      float run = vnoise(vec2(u / (c * 6.0), 3.0));
      float len = c * (0.5 + 1.5 * hh * hh) * (0.55 + 0.9 * run);
      float s = sd + c * 0.9;
      if (s < 0.0 || s > len) continue;
      float t = s / len;
      float uc = (ki + 0.5 + (hh2 - 0.5) * 0.8) * sp + (hh2 - 0.5) * 0.9 * s;
      float w = wid * (1.0 - 0.7 * t);
      float a = smoothstep(w + aaW, w - aaW * 0.5, abs(u - uc));
      if (a <= 0.001) continue;
      vec3 fc = tallC * mix(0.72, 1.12, hh2) * (0.85 + 0.25 * t);
      col.rgb = col.a > 0.0 ? mix(col.rgb, fc, a) : fc;
      col.a = max(col.a, a);
    }
  }
  if (col.a > 0.0) {
    // Large, slow cloud shadows anchored to the ground; two octaves cross-fade with zoom.
    float lg = log2(max(uViewW, 8.0) * 0.7);
    float fl = floor(lg);
    float fr = lg - fl;
    vec2 wind = vec2(0.020, 0.008) * uTime * uWind;
    float c1 = fbm(p / exp2(fl) + wind + 3.7);
    float c2 = fbm(p / exp2(fl + 1.0) + wind * 0.5 + 11.3);
    float cloud = mix(c1, c2, fr);
    float shade = smoothstep(0.45, 0.75, cloud);
    col.rgb *= 1.0 - 0.13 * shade;
    col.rgb *= 1.0 + 0.04 * (1.0 - smoothstep(0.30, 0.55, cloud));
    if (uDark > 0.0) {
      // Moonlight keeps the stripes: mown grass is graded up (tone B more), so the
      // signature two-tone doesn't flatten into the dark turf.
      float lift = 1.0 + (0.24 + 0.16 * g.tone) * m * (1.0 - featA);
      vec3 night = col.rgb * vec3(0.40, 0.48, 0.58) * lift + vec3(0.010, 0.020, 0.040);
      col.rgb = mix(col.rgb, night, uDark);
    }
  }

  // A bounded lawn floats on the page with a soft shadow below and to the right.
  if (bounded && col.a < 1.0) {
    vec2 sn;
    // No halo: only a faint contact shade under the bottom edge.
    float ssd = lawnSd(p - vec2(0.0, 0.45), sn);
    float sh = (1.0 - smoothstep(-0.2, 0.9, ssd)) * 0.07 * smoothstep(0.2, 0.9, sn.y) * (1.0 - 0.4 * uDark);
    vec3 shc = uPage * 0.62;
    float a = col.a + sh * (1.0 - col.a);
    vec3 rgb = (col.rgb * col.a + shc * sh * (1.0 - col.a)) / max(a, 1e-4);
    col = vec4(rgb, a);
  }
  // Orbit: the field curves away into a small planet. The far edge of the
  // view bends down into a horizon with a thin lilac atmosphere and space
  // beyond it, and the ground darkens toward the limb.
  if (uOrbit > 0.0 && !bounded) {
    vec2 nn = sc / (0.5 * uRes);
    float hy = -1.0 + uOrbit * (0.06 + 0.3 * nn.x * nn.x);
    float above = hy - nn.y;
    col.rgb *= 1.0 - 0.28 * uOrbit * pow(abs(nn.x), 3.0);
    col.rgb = mix(col.rgb, vec3(0.62, 0.60, 0.80), smoothstep(0.22, 0.0, -above) * 0.45 * uOrbit);
    if (above > 0.0) {
      vec3 sky = mix(vec3(0.16, 0.15, 0.32), vec3(0.05, 0.05, 0.13), smoothstep(0.0, 0.25, above));
      float star = step(0.9965, h01(uvec2(ivec2(frag / 3.0) + ivec2(1 << 20)))) * smoothstep(0.02, 0.1, above);
      sky += star * 0.7;
      float px = 2.0 / uRes.y;
      float a = smoothstep(0.0, px * 1.5, above);
      col.rgb = mix(col.rgb, sky, a);
      col.rgb = mix(col.rgb, vec3(0.78, 0.76, 0.95), smoothstep(px * 6.0, 0.0, above) * a * 0.6);
      col.a = 1.0;
    }
  }
  outColor = vec4(col.rgb * col.a, col.a);
}
`;
