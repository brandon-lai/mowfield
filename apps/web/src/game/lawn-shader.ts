// The lawn: one full-screen fragment shader over a toroidal tile-state texture.
// Written for Mowfield from first principles (hashed blade segments, value-noise
// fBm for drifting cloud shadows); see CREDITS for the methods it draws on.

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
struct St { float mowed; float grow; float tone; vec2 dir; float feat; int fcls; float len; vec3 lo; vec3 mid; vec3 hi; };

void grassPal(int c, out vec3 lo, out vec3 mid, out vec3 hi, out float len);

St smoothState(vec2 p, float edgeNoise, float edgeW) {
  vec2 g = p / uTexel - 0.5;
  ivec2 i0 = ivec2(floor(g));
  vec2 f = fract(g);
  St r;
  r.grow = 0.0; r.tone = 0.0; r.dir = vec2(0.0); r.feat = 0.0; r.fcls = 8; r.len = 0.0;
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
    int cls = int(texelFetch(uState, (i0 + o) & ivec2(511), 0).a & 15u);
    if (cls >= 8) cls = 1;
    vec3 lo, mid, hi; float len;
    grassPal(cls, lo, mid, hi, len);
    r.lo += w * lo; r.mid += w * mid; r.hi += w * hi;
    r.len += w * len;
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
}

vec3 ramp(vec3 lo, vec3 mid, vec3 hi, float k) {
  k = clamp(k, 0.0, 1.2);
  return k < 0.5 ? mix(lo, mid, k * 2.0) : mix(mid, hi, k * 2.0 - 1.0);
}

// ---------- features ----------
vec3 featureColor(int c, vec2 p, float cell) {
  float n = fbm(p / (cell * 3.0));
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
      vec3 pet = pick < 0.25 ? vec3(0.88, 0.43, 0.33) : pick < 0.47 ? vec3(0.96, 0.82, 0.40) : pick < 0.68 ? vec3(0.95, 0.92, 0.84) : pick < 0.86 ? vec3(0.85, 0.56, 0.66) : vec3(0.68, 0.62, 0.84);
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
  if (c == 9 || c == 14) { // pond, river: still water with slow highlights
    vec2 flow = c == 14 ? vec2(uTime * 0.25 * uWind, 0.0) : vec2(uTime * 0.04 * uWind);
    float w = fbm(p / (cell * 5.0) + flow);
    vec3 deep = c == 14 ? vec3(0.22, 0.45, 0.50) : vec3(0.22, 0.45, 0.40);
    vec3 lite = c == 14 ? vec3(0.42, 0.66, 0.68) : vec3(0.36, 0.60, 0.53);
    vec3 col = mix(deep, lite, smoothstep(0.35, 0.75, w));
    float glint = smoothstep(0.70, 0.74, vnoise(p / (cell * 1.3) + flow * 3.0));
    return mix(col, vec3(0.80, 0.90, 0.86), glint * 0.35);
  }
  if (c == 10) { // path: stepping stones in fine gravel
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
    vec3 stone = mix(vec3(0.80, 0.75, 0.64), vec3(0.88, 0.84, 0.74), n);
    return mix(gravel, stone, edge);
  }
  if (c == 11) { // hedge: clumped leaves
    vec2 q = p / (cell * 1.4);
    float a = fbm(q * 0.9);
    float b = vnoise(q * 3.1);
    vec3 col = mix(vec3(0.08, 0.22, 0.10), vec3(0.20, 0.40, 0.17), smoothstep(0.3, 0.8, a));
    return mix(col, vec3(0.33, 0.52, 0.22), smoothstep(0.62, 0.9, b) * 0.6);
  }
  if (c == 12) { // sand
    return mix(vec3(0.80, 0.71, 0.52), vec3(0.88, 0.80, 0.62), n) * (0.96 + 0.06 * vnoise(p / (cell * 0.3)));
  }
  if (c == 13) { // fence: weathered wood
    float grain = vnoise(p * vec2(0.4, 6.0) / cell);
    return mix(vec3(0.42, 0.29, 0.19), vec3(0.58, 0.43, 0.29), grain);
  }
  // mesa: banded red rock
  float band = sin((p.x * 0.3 + p.y) / (cell * 2.0) + n * 4.0) * 0.5 + 0.5;
  return mix(vec3(0.56, 0.32, 0.22), vec3(0.72, 0.47, 0.32), band);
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
  vec3 cutC = ramp(g.lo, g.mid, g.hi, k + mix(0.11, 0.22, g.tone));
  cutC *= mix(vec3(1.0, 1.0, 0.9), vec3(1.035, 1.0, 0.8), g.tone);
  vec3 baseC = mix(tallC, cutC, m);

  float featA = 0.0;
  if (g.feat > 0.01) featA = smoothstep(0.42, 0.58, g.feat + (vnoise(p / (c * 3.0)) - 0.5) * 0.4);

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
  ba *= 1.0 - featA;

  vec3 ground = turf;
  if (featA > 0.0) ground = mix(turf, featureColor(g.fcls, p, c * 3.0), featA);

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
      vec3 night = col.rgb * vec3(0.40, 0.48, 0.58) + vec3(0.010, 0.020, 0.040);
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
  outColor = vec4(col.rgb * col.a, col.a);
}
`;
