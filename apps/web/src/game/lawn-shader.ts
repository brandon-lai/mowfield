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
      tone = 0.5 + 0.5 * tanh(3.0 * cos(a + 2.3561945));
      cover = 1.0;
      fade = 1.0 - smoothstep(0.45, 1.0, f);
    }
  }
}

// The state field, bilinearly blended across four texels. Coverage is
// thresholded later (soft but definite stripe edges); tone, fade and
// direction are averaged over the mowed texels only, so a stripe keeps its
// own shade right up to its edge.
struct St { float mowed; float grow; float tone; vec2 dir; float feat; int fcls; int cls; float len; vec3 tall; vec3 cutA; vec3 cutB; };

void grassPal(int c, out vec3 lo, out vec3 mid, out vec3 hi, out vec3 mA, out vec3 mB, out float len);

St smoothState(vec2 p, float edgeNoise) {
  vec2 g = p / uTexel - 0.5;
  ivec2 i0 = ivec2(floor(g));
  vec2 f = fract(g);
  f = f * f * (3.0 - 2.0 * f);
  St r;
  r.grow = 0.0; r.tone = 0.0; r.dir = vec2(0.0); r.feat = 0.0; r.fcls = 8; r.cls = 1; r.len = 0.0;
  r.tall = vec3(0.0); r.cutA = vec3(0.0); r.cutB = vec3(0.0);
  float cov = 0.0, fade = 0.0, bestF = 0.0, bestG = -1.0, growM = 0.0;
  for (int k = 0; k < 4; k++) {
    ivec2 o = ivec2(k & 1, k >> 1);
    float w = (o.x == 1 ? f.x : 1.0 - f.x) * (o.y == 1 ? f.y : 1.0 - f.y);
    int cls; float cover, fd, grow, tone; vec2 dir;
    texel(i0 + o, cls, cover, fd, grow, dir, tone);
    if (cls >= 8) {
      r.feat += w;
      if (w > bestF) { bestF = w; r.fcls = cls; }
      cls = 1; cover = 0.0;
    } else if (w > bestG) { bestG = w; r.cls = cls; }
    vec3 lo, mid, hi, mA, mB; float len;
    grassPal(cls, lo, mid, hi, mA, mB, len);
    r.tall += w * mid;
    r.len += w * len;
    float wc = w * cover;
    cov += wc;
    fade += wc * fd;
    growM += wc * grow;
    r.tone += wc * tone;
    r.dir += wc * dir;
    r.cutA += wc * mA;
    r.cutB += wc * mB;
  }
  float ic = 1.0 / max(cov, 1e-4);
  r.tone = cov > 1e-4 ? smoothstep(0.25, 0.75, r.tone * ic) : 0.5;
  r.cutA *= ic; r.cutB *= ic;
  r.mowed = smoothstep(0.38, 0.62, cov + edgeNoise) * fade * ic;
  r.grow = mix(1.0, growM * ic, smoothstep(0.38, 0.62, cov + edgeNoise));
  return r;
}

// ---------- palette ----------
// tall: shadow, mid, lit; mowed tones A (mowed toward the light) and B (away).
void grassPal(int c, out vec3 lo, out vec3 mid, out vec3 hi, out vec3 mA, out vec3 mB, out float len) {
  // Lawn (and default)
  lo = vec3(0.157, 0.388, 0.141); mid = vec3(0.30, 0.53, 0.14); hi = vec3(0.56, 0.69, 0.17);
  mA = vec3(0.58, 0.75, 0.25); mB = vec3(0.43, 0.63, 0.18); len = 1.0;
  if (c == 0) { // clover: a touch cooler and shorter than lawn
    lo = vec3(0.15, 0.38, 0.17); mid = vec3(0.28, 0.52, 0.19); hi = vec3(0.48, 0.66, 0.24);
    mA = vec3(0.55, 0.73, 0.30); mB = vec3(0.41, 0.61, 0.22); len = 0.85;
  } else if (c == 2) { // tall grass: deeper and longer
    lo = vec3(0.12, 0.31, 0.11); mid = vec3(0.25, 0.45, 0.12); hi = vec3(0.40, 0.56, 0.15);
    mA = vec3(0.58, 0.70, 0.25); mB = vec3(0.43, 0.58, 0.18); len = 1.35;
  } else if (c == 3) { // wildflowers: meadow green
    lo = vec3(0.17, 0.36, 0.13); mid = vec3(0.35, 0.52, 0.17); hi = vec3(0.52, 0.64, 0.22);
    mA = vec3(0.63, 0.72, 0.30); mB = vec3(0.50, 0.61, 0.23); len = 1.25;
  } else if (c == 4) { // wheat: gold
    lo = vec3(0.50, 0.38, 0.13); mid = vec3(0.72, 0.58, 0.24); hi = vec3(0.88, 0.76, 0.40);
    mA = vec3(0.86, 0.78, 0.50); mB = vec3(0.74, 0.65, 0.39); len = 1.5;
  } else if (c == 5) { // giant grass: blue-green
    lo = vec3(0.07, 0.25, 0.18); mid = vec3(0.16, 0.40, 0.27); hi = vec3(0.30, 0.54, 0.35);
    mA = vec3(0.47, 0.66, 0.40); mB = vec3(0.34, 0.54, 0.33); len = 1.7;
  } else if (c == 6) { // moon moss: silver-lilac
    lo = vec3(0.27, 0.28, 0.36); mid = vec3(0.45, 0.46, 0.55); hi = vec3(0.66, 0.67, 0.74);
    mA = vec3(0.78, 0.78, 0.82); mB = vec3(0.64, 0.64, 0.70); len = 1.2;
  }
}

// ---------- features ----------
vec3 featureColor(int c, vec2 p, float cell) {
  float n = fbm(p / (cell * 3.0));
  if (c == 8) { // flower bed: dark soil with blooms
    vec3 soil = mix(vec3(0.33, 0.22, 0.15), vec3(0.42, 0.30, 0.20), n);
    vec2 q = p / (cell * 1.6);
    ivec2 ci = ivec2(floor(q));
    vec2 r = h2(ci, 3u);
    float d = length(fract(q) - (0.25 + 0.5 * r));
    float pick = h01(uvec2(ci + ivec2(1 << 20)));
    vec3 bloom = pick < 0.3 ? vec3(0.86, 0.36, 0.28) : pick < 0.55 ? vec3(0.95, 0.80, 0.36) : pick < 0.8 ? vec3(0.93, 0.89, 0.80) : vec3(0.75, 0.45, 0.62);
    vec3 leaf = vec3(0.20, 0.38, 0.16);
    vec3 col = mix(soil, leaf, smoothstep(0.42, 0.30, d) * 0.85);
    return mix(col, bloom, smoothstep(0.24, 0.17, d));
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
  return d + (fbm(p / 5.0 + 3.1) - 0.5) * 1.1 + (vnoise(p * 0.9) - 0.5) * 0.25;
}

void main() {
  vec2 frag = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 p = uCam + (frag - 0.5 * uRes) * uWpp;
  float cell = uBladePx * uWpp;
  float aa = uWpp * 0.9;
  bool bounded = uBounds.x > 0.0;

  vec2 nrm = vec2(0.0);
  float sd = bounded ? lawnSd(p, nrm) : -1e9;

  // Warp the lookup a little so stripe and bed edges are ragged, not ruled.
  vec2 warp = (vec2(vnoise(p / uTexel * 0.9), vnoise(p / uTexel * 0.9 + 41.0)) - 0.5) * uTexel * 0.22;
  float en = (vnoise(p / (cell * 1.4)) - 0.5) * 0.16 + (vnoise(p / uTexel * 1.6 + 9.0) - 0.5) * 0.08;
  St g = smoothState(p + warp, en);
  vec3 cutCol = mix(g.cutB, g.cutA, g.tone);

  // Big soft light: a world-anchored drift between deep and sunlit green, plus
  // a gentle top-right key light on a bounded lawn.
  float big = fbm(p / (uTexel * 22.0) + 7.0);
  float key = bounded ? clamp(0.5 + 0.5 * dot(p / uBounds, vec2(0.55, -0.45)), 0.0, 1.0) : 0.5;
  float lit = clamp(0.3 + 0.6 * big + 0.8 * (key - 0.5), 0.0, 1.0);

  vec3 lo, mid, hi, mA, mB; float len;
  grassPal(g.cls, lo, mid, hi, mA, mB, len);
  float mott = vnoise(p / (cell * 2.2)) * 0.6 + vnoise(p / (cell * 0.8)) * 0.4;
  vec3 tallG = mix(mix(lo, g.tall, 0.5 + 0.3 * mott), hi, lit * 0.7);
  // Cut grass is combed along the mow direction: fine streaks that run with it.
  vec2 cd = length(g.dir) > 1e-3 ? normalize(g.dir) : vec2(1.0, 0.0);
  vec2 cq = vec2(dot(p, cd), dot(p, vec2(-cd.y, cd.x))) / cell;
  float comb = vnoise(cq * vec2(0.3, 2.2)) * 0.6 + vnoise(cq * vec2(0.6, 5.0)) * 0.4;
  vec3 cutG = cutCol * (0.92 + 0.16 * comb) * (0.94 + 0.12 * lit);
  vec3 ground = mix(tallG, cutG, g.mowed);

  float featA = 0.0;
  if (g.feat > 0.01) {
    featA = smoothstep(0.42, 0.58, g.feat + (vnoise(p / (cell * 1.1)) - 0.5) * 0.4);
    ground = mix(ground, featureColor(g.fcls, p, cell), featA);
  }

  vec4 col = vec4(0.0);
  float sdg = sd + (vnoise(p / (cell * 0.7)) - 0.5) * cell * 0.9;
  if (sdg < 0.0) col = vec4(ground, smoothstep(0.0, -aa * 2.0, sdg));

  // Blades: segments rooted in nearby cells. Tall blades lean up and to the
  // right; cut blades are short and lie along the mow direction. Near a
  // bounded lawn's edge they lean outward, which makes the fuzzy rim.
  vec2 q = p / cell;
  ivec2 ci = ivec2(floor(q));
  float bestZ = -1.0;
  vec3 bladeCol = vec3(0.0);
  float bladeA = 0.0;
  float bladeMowed = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      ivec2 cc = ci + ivec2(i, j);
      vec2 cpos = (vec2(cc) + 0.5) * cell;
      vec2 cn = nrm;
      float csd = bounded ? sd + dot(cpos - p, nrm) : -1e9;
      if (csd > cell * 0.2) continue;
      St s = g;
      if (s.feat > 0.55) continue;
      float rim = bounded ? smoothstep(-cell * 2.5, 0.0, csd) : 0.0;
      if (csd > -cell * 1.2) continue; // the coarse layer draws the rim fur
      float tuft = h01(uvec2(cc + ivec2(1 << 20)) * 3u);
      float lenJit = h01(uvec2(cc + ivec2(1 << 21)) * 5u);
      for (int b = 0; b < 4; b++) {
        uint seed = uint(b) * 3u + 1u;
        vec2 r = h2(cc, seed);
        vec2 r2 = h2(cc, seed + 1u);
        vec2 root = (vec2(cc) + r) * cell;
        float tallAng = -0.62 + (r2.x - 0.5) * (tuft < 0.07 ? 1.6 : 0.7);
        vec2 dT = vec2(cos(tallAng), sin(tallAng));
        vec2 dC = normalize(mix(s.dir + vec2(1e-4), vec2(cos(tallAng * 0.4), sin(tallAng * 0.4)) * 0.6, 0.35));
        vec2 d = normalize(mix(dT, dC, smoothstep(0.15, 0.6, s.mowed)));
        if (rim > 0.0) d = normalize(mix(d, normalize(cn + (r - 0.5) * 0.9), rim * 0.65));
        float L = cell * (0.8 + 0.6 * r2.y) * min(s.len, 1.15) * mix(s.grow, 1.0, rim * 0.6) * (1.0 + rim * 0.15 * lenJit);
        vec2 v = p - root;
        float t = clamp(dot(v, d) / L, 0.0, 1.0);
        float w = cell * 0.07 * (1.0 - 0.8 * t) * (0.8 + 0.4 * r.x) * (1.0 + rim * 0.6);
        float dist = length(v - d * t * L);
        float a = smoothstep(w + aa, w - aa * 0.5, dist);
        if (a <= 0.001) continue;
        float z = r.y + float(b) * 0.17;
        if (z > bestZ) {
          bestZ = z;
          float br = r2.x;
          vec3 tg = mix(mix(lo, s.tall, 0.75), hi, lit * 0.75);
          vec3 tall = tuft < 0.07 ? mix(lo, tg, 0.45) * (0.9 + 0.2 * t) : tg * (0.84 + 0.5 * t * (0.3 + 0.7 * br));
          vec3 cut = cutCol * (0.97 + 0.12 * t * br) * (0.94 + 0.12 * lit);
          bladeCol = mix(tall, cut, s.mowed);
          bladeA = a;
          bladeMowed = s.mowed;
        }
      }
    }
  }
  // A sparser layer of long strokes over tall grass: sunlit blades and dark
  // clumps, which give the painterly read at a distance.
  float cell2 = cell * 2.3;
  if (g.mowed < 0.6 && g.feat < 0.5 && sd < cell2 * 1.1) {
    vec2 q2 = p / cell2;
    ivec2 c2 = ivec2(floor(q2));
    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        ivec2 cc = c2 + ivec2(i, j);
        for (int b = 0; b < 3; b++) {
        vec2 r = h2(cc, 41u + uint(b) * 7u);
        vec2 r2 = h2(cc, 43u + uint(b) * 7u);
        vec2 root = (vec2(cc) + r) * cell2;
        float csd = bounded ? sd + dot(root - p, nrm) : -1e9;
        if (csd > -cell * 0.2) continue;
        if (b > 0 && csd < -cell2 * 1.3) continue;
        // Near a bounded lawn's edge these become the long outward fur.
        float rim = bounded ? smoothstep(-cell2 * 1.3, -cell * 0.2, csd) : 0.0;
        float ang = -0.6 + (r2.x - 0.5) * 0.8;
        vec2 d = normalize(mix(vec2(cos(ang), sin(ang)), normalize(nrm + (r - 0.5) * 1.1), rim * 0.8));
        float L = cell2 * (0.6 + 0.4 * r2.y) * mix(g.grow, 1.0, rim);
        vec2 v = p - root;
        float t = clamp(dot(v, d) / L, 0.0, 1.0);
        // A slight curve: blades bow as they rise.
        vec2 bow = vec2(-d.y, d.x) * (t * t) * L * 0.12 * (r.x - 0.5);
        float w = cell * 0.09 * (1.0 - 0.85 * t) * (1.0 + rim * 1.3);
        float dist = length(v - d * t * L - bow);
        float a = smoothstep(w + aa, w - aa * 0.5, dist) * (1.0 - g.mowed);
        if (a <= 0.001) continue;
        bool dark = r2.x < 0.3;
        vec3 c = dark ? mix(lo, tallG, 0.35) * 0.92 : mix(tallG, hi * 1.08, 0.35 + 0.45 * t);
        if (rim > 0.0) c = mix(c, mix(lo, tallG, 0.5 + 0.35 * t), rim);
        bladeCol = bladeA > 0.0 ? mix(bladeCol, c, a) : (col.a > 0.0 ? mix(col.rgb, c, a) : c);
        bladeA = max(bladeA, a);
        }
      }
    }
  }
  if (bladeA > 0.0) {
    if (col.a == 0.0) col = vec4(bladeCol, bladeA);
    else col.rgb = mix(col.rgb, bladeCol, bladeA * (0.85 - 0.45 * bladeMowed) * (1.0 - featA));
  }

  // Fur: dense strands along a bounded lawn's edge, laid out in edge
  // coordinates (along the edge, out from it), so the whole rim is ragged.
  if (bounded && sd > -cell * 1.5 && sd < cell * 3.2) {
    // Edge coordinate: distance along straight sides, arc length on the corners.
    vec2 heL = uBounds + 0.35;
    float rL = min(uBounds.x, uBounds.y) * 0.22;
    vec2 qc = abs(p) - (heL - rL);
    float u = (qc.x > 0.0 && qc.y > 0.0)
      ? atan(qc.y, qc.x) * rL + 997.0 * sign(p.x) + 491.0 * sign(p.y)
      : (qc.x > qc.y ? p.y : p.x);
    float sp = cell * 0.3;
    float k0 = floor(u / sp);
    for (int k = -4; k <= 4; k++) {
      float kk = k0 + float(k);
      uint ku = uint(int(kk) + 1048576);
      float hh = h01(uvec2(ku, 77u));
      float hh2 = h01(uvec2(ku, 91u));
      float len = cell * (0.7 + 2.3 * hh * hh);
      float sh = sd + cell * 0.7;
      if (sh < 0.0 || sh > len) continue;
      float t = sh / len;
      float uc = (kk + 0.5 + (hh2 - 0.5)) * sp + (hh2 - 0.5) * 1.3 * sh;
      float w = cell * 0.1 * (1.0 - 0.9 * t);
      float a = smoothstep(w + aa, w - aa * 0.5, abs(u - uc));
      if (a <= 0.001) continue;
      vec3 c = mix(mix(lo, tallG, 0.45), tallG * (1.0 + 0.15 * hh2), t) ;
      if (col.a > 0.0) col.rgb = mix(col.rgb, c, a);
      else col = vec4(c, a);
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
    float ssd = lawnSd(p - vec2(0.25, 0.55), sn);
    float sh = (1.0 - smoothstep(-0.3, 2.2, ssd)) * 0.2 * (1.0 - 0.4 * uDark);
    vec3 shc = uPage * 0.62;
    float a = col.a + sh * (1.0 - col.a);
    vec3 rgb = (col.rgb * col.a + shc * sh * (1.0 - col.a)) / max(a, 1e-4);
    col = vec4(rgb, a);
  }
  outColor = vec4(col.rgb * col.a, col.a);
}
`;
