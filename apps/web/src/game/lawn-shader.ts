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

struct St { int cls; float grow; float tone; float mowed; bool out_; };

bool outside(vec2 p) {
  return uBounds.x > 0.0 && (abs(p.x) > uBounds.x || abs(p.y) > uBounds.y);
}

St state(vec2 p) {
  St s;
  s.out_ = outside(p);
  ivec2 ti = ivec2(floor(p / uTexel));
  uvec4 v = texelFetch(uState, ti & ivec2(511), 0);
  s.cls = int(v.a & 15u);
  s.grow = 1.0; s.tone = 0.5; s.mowed = 0.0;
  if ((v.b & 128u) != 0u && s.cls < 8) {
    float t = float(v.r | (v.g << 8u));
    float age = mod(uNowQ - t + 65536.0, 65536.0) / 10.0;
    float f = age / REGROW[s.cls];
    if (f < 1.0) {
      // Three stages (stubble, short, tall), eased so regrowth never pops.
      s.grow = f < 0.4 ? mix(0.18, 0.34, f / 0.4) : mix(0.5, 0.92, (f - 0.4) / 0.6);
      float a = float(v.b & 127u) / 128.0 * 6.2831853;
      s.tone = 0.5 + 0.5 * tanh(3.0 * cos(a + 2.3561945));
      s.mowed = 1.0 - smoothstep(0.55, 1.0, f);
    }
  }
  return s;
}

// ---------- palette ----------
// tall: shadow, mid, lit; mowed tones A (mowed toward the light) and B (away).
void grassPal(int c, out vec3 lo, out vec3 mid, out vec3 hi, out vec3 mA, out vec3 mB, out float len) {
  // Lawn (and default)
  lo = vec3(0.157, 0.388, 0.141); mid = vec3(0.333, 0.541, 0.141); hi = vec3(0.47, 0.64, 0.17);
  mA = vec3(0.60, 0.74, 0.27); mB = vec3(0.45, 0.62, 0.19); len = 1.0;
  if (c == 0) { // clover: cooler, rounder, shorter
    lo = vec3(0.13, 0.37, 0.20); mid = vec3(0.27, 0.53, 0.26); hi = vec3(0.42, 0.64, 0.33);
    mA = vec3(0.55, 0.73, 0.36); mB = vec3(0.41, 0.61, 0.28); len = 0.8;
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

vec3 grassBase(int c, float tone, float mowed, vec2 p, float cell) {
  vec3 lo, mid, hi, mA, mB; float len;
  grassPal(c, lo, mid, hi, mA, mB, len);
  // Streaky under-texture along the blade lean so gaps between blades still read as grass.
  vec2 lean = vec2(0.86, -0.51);
  vec2 q = vec2(dot(p, lean), dot(p, vec2(-lean.y, lean.x))) / cell;
  float n = vnoise(q * vec2(0.9, 3.2));
  vec3 tall = mix(lo, mid, 0.35 + 0.45 * n);
  vec3 cut = mix(mB, mA, tone) * (0.94 + 0.08 * n);
  return mix(tall, cut, mowed);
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

void main() {
  vec2 frag = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 p = uCam + (frag - 0.5 * uRes) * uWpp;
  float cell = uBladePx * uWpp;
  float aa = uWpp * 0.9;

  // The ground under the blades samples the tile state with a little jitter, so
  // stripe edges are soft rather than stepped.
  vec2 jit = (vec2(vnoise(p / cell * 0.7), vnoise(p / cell * 0.7 + 31.0)) - 0.5) * cell * 0.9;
  St s0 = state(p + jit);
  s0.out_ = outside(p);

  vec4 col = vec4(0.0);
  if (!s0.out_) {
    col = vec4(s0.cls < 8 ? grassBase(s0.cls, s0.tone, s0.mowed, p, cell) : featureColor(s0.cls, p, cell), 1.0);
  }

  // Blades: segments rooted in nearby cells, leaning up and to the right. Each
  // blade takes its root tile's state, so cut blades are short and pale, and
  // blades at a border overhang it raggedly.
  vec2 q = p / cell;
  ivec2 ci = ivec2(floor(q));
  float bestZ = -1.0;
  vec3 bladeCol = vec3(0.0);
  float bladeA = 0.0;
  float bladeMowed = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -2; i <= 0; i++) {
      ivec2 cc = ci + ivec2(i, j);
      for (int b = 0; b < 2; b++) {
        uint seed = uint(b) * 3u + 1u;
        vec2 r = h2(cc, seed);
        vec2 r2 = h2(cc, seed + 1u);
        vec2 root = (vec2(cc) + r) * cell;
        St s = state(root);
        if (s.out_ || s.cls >= 8) continue;
        vec3 lo, mid, hi, mA, mB; float len;
        grassPal(s.cls, lo, mid, hi, mA, mB, len);
        float ang = -0.54 + (r2.x - 0.5) * 0.6;
        vec2 d = vec2(cos(ang), sin(ang));
        float L = cell * (0.75 + 0.55 * r2.y) * min(len, 1.15) * s.grow;
        vec2 v = p - root;
        float t = clamp(dot(v, d) / L, 0.0, 1.0);
        float w = cell * 0.075 * (1.0 - 0.75 * t) * (0.8 + 0.4 * r.x) * mix(1.0, 1.25, s.mowed);
        float dist = length(v - d * t * L);
        float a = smoothstep(w + aa, w - aa * 0.5, dist);
        if (a <= 0.001) continue;
        float z = r.y + float(b) * 0.13;
        if (z > bestZ) {
          bestZ = z;
          float br = r2.x;
          vec3 tall = br < 0.12 ? lo * 0.85 : mix(mid, hi, t * (0.45 + 0.55 * br));
          vec3 cut = mix(mB, mA, s.tone) * (0.95 + 0.12 * t * br);
          bladeCol = mix(tall, cut, s.mowed);
          bladeA = a;
          bladeMowed = s.mowed;
        }
      }
    }
  }
  if (bladeA > 0.0) {
    if (col.a == 0.0) col = vec4(bladeCol, bladeA);
    else col.rgb = mix(col.rgb, bladeCol, bladeA * (1.0 - 0.45 * bladeMowed));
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
    float shade = smoothstep(0.45, 0.72, cloud);
    col.rgb *= 1.0 - 0.16 * shade;
    col.rgb *= 1.0 + 0.05 * (1.0 - smoothstep(0.30, 0.55, cloud));
    // A gentle light from the lower right.
    vec2 sp = frag / uRes;
    col.rgb *= 0.95 + 0.08 * (sp.x * 0.5 + sp.y * 0.5);
    if (uDark > 0.0) {
      vec3 night = col.rgb * vec3(0.40, 0.48, 0.58) + vec3(0.010, 0.020, 0.040);
      col.rgb = mix(col.rgb, night, uDark);
    }
  }

  // A bounded lawn floats on the page with a soft shadow below and to the right.
  if (uBounds.x > 0.0 && col.a < 1.0) {
    vec2 sp = p - vec2(0.6, 1.1) * cell;
    vec2 dd = max(abs(sp) - uBounds, 0.0);
    float sd = length(dd);
    float sh = (1.0 - smoothstep(0.0, cell * 4.0, sd)) * 0.22 * (1.0 - 0.4 * uDark);
    vec3 shc = uPage * 0.62;
    float a = col.a + sh * (1.0 - col.a);
    vec3 rgb = (col.rgb * col.a + shc * sh * (1.0 - col.a)) / max(a, 1e-4);
    col = vec4(rgb, a);
  }
  outColor = vec4(col.rgb * col.a, col.a);
}
`;
