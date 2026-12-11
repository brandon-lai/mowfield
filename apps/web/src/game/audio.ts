/**
 * Every sound is synthesised here with Web Audio; nothing is recorded or
 * downloaded. The crunch is the main ASMR layer, in two parts:
 * - distinct snips, short filtered-noise grains pitched by grass type, at most
 *   SNIP_RATE a second, each one varied in pitch, length and loudness; tiles cut
 *   between two snips fold into the next one;
 * - a soft rustle bed under them whose level follows the cut rate, so a wide
 *   deck sounds fuller, never like a hiss of a hundred tiny grains.
 * A compressor sits on the effects bus.
 */

const GRASS_PITCH = [3400, 2600, 1900, 4200, 1500, 1100, 5200]; // clover, lawn, tall, wildflowers, wheat, giant, moon moss
const GRASS_Q = [2.2, 1.6, 1.2, 2.6, 1.0, 0.8, 3.2];

export interface AudioStats {
  grains: number;
  tiles: number;
  /** Tiles folded into a snip because the deck cut faster than SNIP_RATE. */
  merged: number;
  /** Highest snip rate seen in any one second. */
  snipRateMax: number;
  /** Current rustle bed gain (0 when cutting slowly). */
  bed: number;
  peak: number;
  /** Longest delay between a grain's moment and when it was scheduled (s). */
  lagMax: number;
  /** Loudest sample seen this session (1.0 = clipping). */
  peakMax: number;
}

/** Distinct snips per second, at most; the bed carries anything faster. */
const SNIP_RATE = 16;
/** Cut rate (tiles/s) where the rustle bed starts, and where it is full. */
const BED_FROM = 8;
const BED_FULL = 60;

export class Sound {
  ctx: AudioContext | null = null;
  private fx!: GainNode;
  private music!: GainNode;
  private comp!: DynamicsCompressorNode;
  private noise!: AudioBuffer;
  private analyser!: AnalyserNode;
  private hum: { o1: OscillatorNode; o2: OscillatorNode; g: GainNode; f: BiquadFilterNode } | null = null;
  private pending = new Float32Array(8);
  private cutSince = 0;
  private firstPendingAt = 0;
  private nextSnipAt = 0;
  private lastPump = 0;
  private rate = 0;
  private snipTimes: number[] = [];
  private bedNodes: { g: GainNode; bp: BiquadFilterNode } | null = null;
  fxVol = 0.8;
  musicVol = 0.5;
  muted = false;
  stats: AudioStats = { grains: 0, tiles: 0, merged: 0, snipRateMax: 0, bed: 0, peak: 0, lagMax: 0, peakMax: 0 };
  private peakBuf = new Float32Array(1024);

  /** Must run inside a user gesture. */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === "suspended") void this.ctx.resume();
      return;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC({ latencyHint: "interactive" });
    this.ctx = ctx;
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -18;
    this.comp.knee.value = 12;
    this.comp.ratio.value = 6;
    this.comp.attack.value = 0.004;
    this.comp.release.value = 0.2;
    this.fx = ctx.createGain();
    this.music = ctx.createGain();
    const master = ctx.createGain();
    master.gain.value = 0.9;
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.fx.connect(this.comp).connect(master);
    this.music.connect(master);
    master.connect(this.analyser);
    master.connect(ctx.destination);
    const len = ctx.sampleRate * 0.5;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    // Pink-ish noise: softer than white, closer to blades through grass.
    let b0 = 0,
      b1 = 0,
      b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099046;
      b1 = 0.963 * b1 + w * 0.2965164;
      b2 = 0.57 * b2 + w * 1.0526913;
      d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2;
    }
    this.startBed();
    this.applyVolumes();
    this.startMusic();
  }

  /** The rustle bed: looped pink noise, band-limited low and gently wobbling, silent until the deck is wide. */
  private startBed() {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 1300;
    bp.Q.value = 0.7;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 2200;
    const wob = ctx.createGain();
    wob.gain.value = 1;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 5.5;
    const depth = ctx.createGain();
    depth.gain.value = 0.35;
    lfo.connect(depth).connect(wob.gain);
    const g = ctx.createGain();
    g.gain.value = 0;
    src.connect(bp).connect(lp).connect(wob).connect(g).connect(this.fx);
    src.start();
    lfo.start();
    this.bedNodes = { g, bp };
  }

  /**
   * The music: a slow generative garden tune, made here. A low two-voice pad
   * holds D and A, and soft plucked notes from a D-major pentatonic fall every
   * few seconds through a feedback delay. No loop and no samples, so it never
   * repeats in a way you notice and never ends.
   */
  private startMusic() {
    const ctx = this.ctx!;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 1800;
    const delay = ctx.createDelay(2);
    delay.delayTime.value = 0.62;
    const fb = ctx.createGain();
    fb.gain.value = 0.38;
    const wet = ctx.createGain();
    wet.gain.value = 0.35;
    lp.connect(this.music);
    lp.connect(delay);
    delay.connect(fb).connect(delay);
    delay.connect(wet).connect(this.music);
    const pad = ctx.createGain();
    pad.gain.value = 0.035;
    const padLp = ctx.createBiquadFilter();
    padLp.type = "lowpass";
    padLp.frequency.value = 520;
    pad.connect(padLp).connect(this.music);
    for (const [f, d] of [
      [146.83, -4],
      [146.83, 5],
      [220, 3],
    ]) {
      const o = ctx.createOscillator();
      o.type = "triangle";
      o.frequency.value = f;
      o.detune.value = d;
      o.connect(pad);
      o.start();
    }
    const swell = ctx.createOscillator();
    swell.frequency.value = 0.05;
    const swellG = ctx.createGain();
    swellG.gain.value = 0.015;
    swell.connect(swellG).connect(pad.gain);
    swell.start();
    const scale = [293.66, 369.99, 440, 493.88, 587.33, 659.25, 739.99];
    let last = 2;
    const pluck = (at: number, f: number, v: number) => {
      const o = ctx.createOscillator();
      o.type = "sine";
      o.frequency.value = f;
      const o2 = ctx.createOscillator();
      o2.type = "triangle";
      o2.frequency.value = f * 2;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(v, at + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 2.6);
      const g2 = ctx.createGain();
      g2.gain.value = 0.18;
      o.connect(g);
      o2.connect(g2).connect(g);
      g.connect(lp);
      o.start(at);
      o2.start(at);
      o.stop(at + 2.7);
      o2.stop(at + 2.7);
    };
    const step = () => {
      if (!this.ctx) return;
      if (!this.muted && this.musicVol > 0 && ctx.state === "running") {
        // A gentle random walk over the scale reads as a melody, not noise.
        last = Math.max(0, Math.min(scale.length - 1, last + [-2, -1, -1, 1, 1, 2][(Math.random() * 6) | 0]));
        const at = ctx.currentTime + 0.05;
        pluck(at, scale[last], 0.07);
        if (Math.random() < 0.3) pluck(at + 0.31, scale[Math.max(0, last - 2)], 0.045);
      }
      setTimeout(step, 1800 + Math.random() * 2600);
    };
    setTimeout(step, 1200);
  }

  applyVolumes() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.fx.gain.setTargetAtTime(this.muted ? 0 : this.fxVol, t, 0.05);
    this.music.gain.setTargetAtTime(this.muted ? 0 : this.musicVol * 0.6, t, 0.2);
  }

  /** Tiles cut since the last call, per grass class. */
  cut(byGrass: number[]) {
    if (!this.ctx || this.muted) return;
    let n = 0;
    for (let c = 0; c < byGrass.length; c++) {
      this.pending[c] += byGrass[c];
      n += byGrass[c];
    }
    if (!n) return;
    this.stats.tiles += n;
    this.cutSince += n;
    if (!this.firstPendingAt) this.firstPendingAt = this.ctx.currentTime;
  }

  /** Called every frame: follow the cut rate, set the bed, and play the next snip when it is due. */
  pump() {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const dt = Math.min(0.25, Math.max(1 / 240, now - (this.lastPump || now)));
    this.lastPump = now;
    this.rate += (this.cutSince / dt - this.rate) * (1 - Math.exp(-dt / 0.3));
    this.cutSince = 0;

    let total = 0;
    for (const v of this.pending) total += v;
    if (total > 0 && now >= this.nextSnipAt) {
      let pick = Math.random() * total;
      let cls = 0;
      while (cls < this.pending.length - 1 && pick >= this.pending[cls]) pick -= this.pending[cls++];
      const at = now + 0.005;
      // A slow deck (one tile at a time) gets a short cluster of blade
      // clicks per tile so it isn't a lone tick; a fast one, one crisp snip.
      const clicks = this.rate < 6 ? 3 : this.rate < 16 ? 2 : 1;
      const loud = 0.3 * (0.75 + Math.random() * 0.5);
      for (let k = 0; k < clicks; k++) this.grain(at + k * (0.035 + Math.random() * 0.02), cls, k ? loud * 0.55 : loud);
      // Now and then a scissor double: two clicks 10-16 ms apart.
      if (clicks === 1 && Math.random() < 0.3) this.grain(at + 0.01 + Math.random() * 0.006, cls, loud * 0.6);
      if (this.bedNodes) this.bedNodes.bp.frequency.setTargetAtTime((GRASS_PITCH[cls] ?? 2400) * 0.45, now, 0.3);
      this.stats.grains++;
      this.stats.merged += total - 1;
      this.stats.lagMax = Math.max(this.stats.lagMax, at - this.firstPendingAt);
      this.pending.fill(0);
      this.firstPendingAt = 0;
      this.nextSnipAt = at + (0.8 + Math.random() * 0.4) / SNIP_RATE;
      this.snipTimes.push(now);
      while (this.snipTimes.length && this.snipTimes[0] < now - 1) this.snipTimes.shift();
      this.stats.snipRateMax = Math.max(this.stats.snipRateMax, this.snipTimes.length);
    }
    if (this.bedNodes) {
      const k = Math.min(1, Math.max(0, (this.rate - BED_FROM) / (BED_FULL - BED_FROM)));
      const bed = 0.09 * Math.pow(k, 0.7);
      this.stats.bed = bed;
      this.bedNodes.g.gain.setTargetAtTime(this.muted ? 0 : bed, now, 0.15);
    }

    this.analyser.getFloatTimeDomainData(this.peakBuf);
    let p = 0;
    for (const v of this.peakBuf) p = Math.max(p, Math.abs(v));
    this.stats.peak = Math.max(this.stats.peak * 0.995, p);
    this.stats.peakMax = Math.max(this.stats.peakMax, p);
  }

  private grain(at: number, cls: number, gain: number) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    const f = GRASS_PITCH[cls] ?? 2400;
    bp.frequency.value = f * (0.8 + Math.random() * 0.4);
    bp.Q.value = (GRASS_Q[cls] ?? 1.5) * (0.8 + Math.random() * 0.5);
    const g = ctx.createGain();
    const dur = 0.025 + Math.random() * 0.04;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(gain, at + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0008, at + dur);
    src.connect(bp).connect(g).connect(this.fx);
    src.start(at, Math.random() * 0.4, dur + 0.01);
  }

  /** Engine hum: a low, soft two-voice drone whose pitch drops as tiers grow. */
  engine(tier: number, speed01: number, on: boolean) {
    const ctx = this.ctx;
    if (!ctx) return;
    if (!this.hum) {
      const o1 = ctx.createOscillator();
      const o2 = ctx.createOscillator();
      o1.type = "triangle";
      o2.type = "sine";
      const f = ctx.createBiquadFilter();
      f.type = "lowpass";
      f.frequency.value = 420;
      const g = ctx.createGain();
      g.gain.value = 0;
      o1.connect(f);
      o2.connect(f);
      f.connect(g).connect(this.fx);
      o1.start();
      o2.start();
      this.hum = { o1, o2, g, f };
    }
    const t = ctx.currentTime;
    // Tier 1 is a manual reel: no motor at all, just the blades.
    const motor = tier > 1 && tier !== 8 && on;
    const base = 92 * Math.pow(0.9, tier - 2) * (1 + speed01 * 0.18);
    this.hum.o1.frequency.setTargetAtTime(base, t, 0.15);
    this.hum.o2.frequency.setTargetAtTime(base * 1.505, t, 0.15);
    this.hum.f.frequency.setTargetAtTime(260 + speed01 * 380, t, 0.2);
    this.hum.g.gain.setTargetAtTime(motor ? 0.018 + speed01 * 0.02 : 0, t, 0.25);
  }

  /** Evolution: a soft puff and a two-note chime. */
  chime() {
    const ctx = this.ctx;
    if (!ctx || this.muted) return;
    const t = ctx.currentTime;
    this.puff(t, 0.08);
    [660, 990, 1320].forEach((f, i) => {
      const o = ctx.createOscillator();
      o.type = "sine";
      o.frequency.value = f;
      const g = ctx.createGain();
      const at = t + 0.08 + i * 0.11;
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(0.07 / (i + 1), at + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0005, at + 1.1);
      o.connect(g).connect(this.fx);
      o.start(at);
      o.stop(at + 1.2);
    });
  }

  /** Re-Seed: a slow rising pentatonic arpeggio over a soft swell, like a seed bell. */
  reseed() {
    const ctx = this.ctx;
    if (!ctx || this.muted) return;
    const t = ctx.currentTime;
    this.puff(t, 0.05);
    [392, 523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      for (const det of [0, 3]) {
        const o = ctx.createOscillator();
        o.type = "sine";
        o.frequency.value = f;
        o.detune.value = det;
        const g = ctx.createGain();
        const at = t + 0.15 + i * 0.17;
        g.gain.setValueAtTime(0, at);
        g.gain.linearRampToValueAtTime(0.045 / (1 + i * 0.4), at + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0004, at + 1.8);
        o.connect(g).connect(this.fx);
        o.start(at);
        o.stop(at + 1.9);
      }
    });
  }

  private puff(at: number, gain: number) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(1800, at);
    lp.frequency.exponentialRampToValueAtTime(300, at + 0.4);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(gain, at + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0005, at + 0.45);
    src.connect(lp).connect(g).connect(this.fx);
    src.start(at, 0, 0.5);
  }

  /** Mowed: a soft, low fwump. Never sharp. */
  fwump() {
    const ctx = this.ctx;
    if (!ctx || this.muted) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(140, t);
    o.frequency.exponentialRampToValueAtTime(48, t + 0.35);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.16, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0005, t + 0.5);
    o.connect(g).connect(this.fx);
    o.start(t);
    o.stop(t + 0.55);
    this.puff(t, 0.05);
  }

  /** A small soft tick for UI and pickups. */
  tick(f = 1400, gain = 0.04) {
    const ctx = this.ctx;
    if (!ctx || this.muted) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.frequency.value = f;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0005, t + 0.08);
    o.connect(g).connect(this.fx);
    o.start(t);
    o.stop(t + 0.1);
  }

  whoosh() {
    if (!this.ctx || this.muted) return;
    this.puff(this.ctx.currentTime, 0.06);
  }

  suspend() {
    void this.ctx?.suspend();
  }

  resume() {
    if (this.ctx?.state === "suspended") void this.ctx.resume();
  }
}

export const sound = new Sound();
