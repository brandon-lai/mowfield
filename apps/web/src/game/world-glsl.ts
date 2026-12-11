import { CHUNK, FEATURE_CELL, FEATURE_SCALE, PLAIN_SEED, RING_LOOK, RING_RADII, RIVER, SPAWN_CLEAR } from "@mowfield/sim";

// An exact GLSL port of the sim's world features (packages/sim/src/rng.ts and
// world.ts: hash2, vnoise, fbm, ringAt, featureCell, featureDist, riverDist).
// The renderer draws each feature from its true shape instead of from the
// tile-class texture, so a fence stays a fence and a river stays a ribbon at
// every zoom, and it knows each feature's direction, depth and height for
// shading. The tables are written in from the sim, so the two never drift.

const f = (n: number) => (Number.isInteger(n) ? `${n}.0` : `${n}`);

// Per ring, up to three entries in the sim's order (blobs, then lines):
// (kind, probability, 1 = blob / 0 = line, line width in tiles).
const rl: string[] = [];
for (const look of RING_LOOK) {
  const e: string[] = [];
  for (const [k, p] of look.blobs) e.push(`vec4(${f(k)}, ${f(p)}, 1.0, 0.0)`);
  for (const [k, p, w] of look.lines) e.push(`vec4(${f(k)}, ${f(p)}, 0.0, ${f(w)})`);
  if (e.length > 3) throw new Error("world-glsl: more than three features in a ring");
  while (e.length < 3) e.push("vec4(0.0)");
  rl.push(...e);
}

export const WORLD_GLSL = /* glsl */ `
uniform uint uSeed;

const float RING_R[6] = float[6](${RING_RADII.map(f).join(", ")});
const vec4 RL[18] = vec4[18](${rl.join(", ")});
const float FSCALE[6] = float[6](${FEATURE_SCALE.map(f).join(", ")});
const int RL_GRASS[6] = int[6](${RING_LOOK.map((l) => l.grasses[0]).join(", ")});

uint mh(uint s, uint x, uint y) {
  uint h = s ^ (x * 0x27d4eb2du) ^ (y * 0x165667b1u);
  h = (h ^ (h >> 15u)) * 0x2c1b3c6du;
  h = (h ^ (h >> 12u)) * 0x297a2d39u;
  return h ^ (h >> 15u);
}
float mu3(int x, int y, int z) {
  return float(mh(mh(uSeed, uint(x), uint(y)), uint(z), 0x9e3779b9u)) / 4294967296.0;
}
float mvn(uint s, vec2 p) {
  vec2 i = floor(p);
  vec2 t = p - i;
  t = t * t * (3.0 - 2.0 * t);
  uint xi = uint(int(i.x)), yi = uint(int(i.y));
  float a = float(mh(s, xi, yi)) / 4294967296.0;
  float b = float(mh(s, xi + 1u, yi)) / 4294967296.0;
  float c = float(mh(s, xi, yi + 1u)) / 4294967296.0;
  float d = float(mh(s, xi + 1u, yi + 1u)) / 4294967296.0;
  return a + (b - a) * t.x + (c - a) * t.y + (a - b - c + d) * t.x * t.y;
}
// fbm(seed, x, y, 2)
float mfbm2(uint s, vec2 p) {
  return (0.5 * mvn(s, p) + 0.25 * mvn(s + 1013u, p * 2.03)) / 0.75;
}

bool plainSeed() { return (uSeed & ${PLAIN_SEED >>> 0}u) != 0u; }

int ringOf(vec2 p) {
  for (int k = 5; k >= 1; k--) {
    float span = ${f(CHUNK)} * exp2(float(k));
    vec2 c = (floor(p / span) + 0.5) * span;
    if (dot(c, c) >= RING_R[k] * RING_R[k]) return k;
  }
  return 0;
}

struct Feat { int kind; bool blob; vec2 c; vec2 ab; float rot; vec2 e1; float w; float s; float fs; };

float featCellSize(int k) { return ${f(FEATURE_CELL)} * exp2(float(k)) * FSCALE[k]; }

// featureCell(seed, k, cell): false when the cell has no feature.
bool featCell(int k, ivec2 cc, out Feat ft) {
  ft.kind = 0;
  if (plainSeed()) return false;
  float s = exp2(float(k));
  float fs = FSCALE[k];
  float F = featCellSize(k);
  vec2 o = vec2(cc) * F;
  int z = k * 7;
  float r = mu3(cc.x, cc.y, z + 1);
  float pick = mu3(cc.x, cc.y, z + 2);
  vec2 c = o + F * (0.3 + 0.4 * vec2(mu3(cc.x, cc.y, z + 3), mu3(cc.x, cc.y, z + 4)));
  if (length(c) < ${f(SPAWN_CLEAR)} + F * 0.5) return false;
  float room = min(min(c.x - o.x, o.x + F - c.x), min(c.y - o.y, o.y + F - c.y));
  ft.s = s;
  ft.fs = fs;
  ft.c = c;
  for (int j = 0; j < 3; j++) {
    vec4 e = RL[k * 3 + j];
    if (e.y <= 0.0) break;
    if (r < e.y) {
      ft.kind = int(e.x);
      if (e.z > 0.5) {
        float a = min(F * (0.12 + 0.14 * pick), room - 3.0 * s);
        ft.blob = true;
        ft.ab = vec2(a, a * (0.55 + 0.45 * mu3(cc.x, cc.y, z + 5)));
        ft.rot = mu3(cc.x, cc.y, z + 6) * 3.14159265;
      } else {
        float ang = pick * 3.14159265;
        vec2 d = vec2(cos(ang), sin(ang));
        float fit = room - (e.w * fs + 2.5) * s;
        float half_ = min(F * (0.32 + 0.12 * mu3(cc.x, cc.y, z + 5)), fit / max(abs(d.x), abs(d.y)));
        ft.blob = false;
        ft.rot = ang;
        ft.c = c - d * half_;
        ft.e1 = c + d * half_;
        ft.w = e.w * fs * s;
      }
      return true;
    }
    r -= e.y;
  }
  return false;
}

float worldRag(vec2 p, float s) {
  return (mvn(uSeed + 77u, p / (1.7 * s)) - 0.5) * 0.9 * s + (mvn(uSeed + 78u, p / (6.0 * s)) - 0.5) * 2.2 * s;
}

// Distance to a line feature's spine, and where along it (world units from its start).
vec2 segUV(Feat ft, vec2 p) {
  vec2 d = ft.e1 - ft.c;
  float l = max(length(d), 1e-4);
  vec2 t = d / l;
  vec2 q = p - ft.c;
  float u = dot(q, t);
  vec2 cl = ft.c + t * clamp(u, 0.0, l);
  return vec2(length(p - cl), u);
}

// featureDist: < 0 inside. rag = 0 gives the clean shape (driveways).
float featDist(Feat ft, vec2 p, float ragK) {
  float rag = ragK > 0.0 ? worldRag(p, ft.s) * ragK : 0.0;
  if (ft.blob) {
    float cr = cos(ft.rot), sr = sin(ft.rot);
    vec2 q = p - ft.c;
    vec2 l = vec2(q.x * cr + q.y * sr, -q.x * sr + q.y * cr);
    return (length(l / ft.ab) - 1.0) * min(ft.ab.x, ft.ab.y) + rag;
  }
  return segUV(ft, p).x - ft.w * 0.5 + rag * 0.35;
}

const float RIVER_S = ${f(1 << RIVER.ring)};
float riverV(vec2 P) {
  return P.y + ${f(RIVER.amp)} * (2.0 * mfbm2(uSeed + 501u, vec2(P.x / ${f(RIVER.wave)}, P.y / ${f(RIVER.wave * 1.6)})) - 1.0);
}
// riverDist; also returns the flow direction (unit, world).
float riverDist(vec2 p, out vec2 flow) {
  vec2 P = p / RIVER_S;
  float v = riverV(P);
  vec2 g = vec2(riverV(P + vec2(1.0, 0.0)) - v, riverV(P + vec2(0.0, 1.0)) - v);
  float gl = max(0.2, length(g));
  flow = vec2(g.y, -g.x) / max(length(g), 1e-4);
  float S = ${f(RIVER.spacing)};
  float band = floor(v / S);
  float d = abs(v - band * S - S * 0.5) / gl;
  float fd = mvn(uSeed + 505u, vec2(P.x / ${f(RIVER.wave * 1.3)}, band * 5.3));
  float hw = ${f(RIVER.width / 2)} * smoothstep(${f(RIVER.ford)}, ${f(RIVER.ford + 0.1)}, fd);
  return (d - hw) * RIVER_S + worldRag(p, RIVER_S) * 0.35;
}
`;
