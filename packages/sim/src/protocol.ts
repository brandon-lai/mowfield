// Binary wire format shared by the Web Worker (Phase 1) and the game server
// (Phase 2). Little-endian. Clients send only steering and buttons; nothing a
// client sends can set mass, position, tier or score (see Host.onMessage).

export const C2S = { Join: 1, Input: 2, Ping: 3, Leave: 4 } as const;
export const S2C = { Welcome: 10, Snapshot: 11, Chunk: 12, Info: 13, Board: 14, Drop: 15, Pong: 16, Notice: 17, Token: 18, Resume: 19 } as const;

export const BTN_BURST = 1;
export const BTN_EJECT = 2;

export const MF = {
  Shield: 1,
  Burst: 2,
  Bot: 4,
  Evolving: 8,
  Tailwind: 16,
  Crawl: 32,
  Emote: 64,
} as const;

export class W {
  buf: ArrayBuffer;
  dv: DataView;
  u8: Uint8Array;
  o = 0;
  constructor(size = 1024) {
    this.buf = new ArrayBuffer(size);
    this.dv = new DataView(this.buf);
    this.u8 = new Uint8Array(this.buf);
  }
  private need(n: number) {
    if (this.o + n <= this.buf.byteLength) return;
    let size = this.buf.byteLength * 2;
    while (size < this.o + n) size *= 2;
    const nb = new ArrayBuffer(size);
    new Uint8Array(nb).set(this.u8);
    this.buf = nb;
    this.dv = new DataView(nb);
    this.u8 = new Uint8Array(nb);
  }
  u8w(v: number) {
    this.need(1);
    this.dv.setUint8(this.o, v);
    this.o += 1;
    return this;
  }
  u16(v: number) {
    this.need(2);
    this.dv.setUint16(this.o, v, true);
    this.o += 2;
    return this;
  }
  i16(v: number) {
    this.need(2);
    this.dv.setInt16(this.o, v, true);
    this.o += 2;
    return this;
  }
  u32(v: number) {
    this.need(4);
    this.dv.setUint32(this.o, v >>> 0, true);
    this.o += 4;
    return this;
  }
  i32(v: number) {
    this.need(4);
    this.dv.setInt32(this.o, v | 0, true);
    this.o += 4;
    return this;
  }
  f32(v: number) {
    this.need(4);
    this.dv.setFloat32(this.o, v, true);
    this.o += 4;
    return this;
  }
  f64(v: number) {
    this.need(8);
    this.dv.setFloat64(this.o, v, true);
    this.o += 8;
    return this;
  }
  str(s: string) {
    const b = new TextEncoder().encode(s).subarray(0, 255);
    this.u8w(b.length);
    this.need(b.length);
    this.u8.set(b, this.o);
    this.o += b.length;
    return this;
  }
  bytes(b: Uint8Array) {
    this.need(b.length);
    this.u8.set(b, this.o);
    this.o += b.length;
    return this;
  }
  done(): Uint8Array {
    return this.u8.slice(0, this.o);
  }
}

export class R {
  dv: DataView;
  u8: Uint8Array;
  o = 0;
  constructor(b: Uint8Array) {
    this.u8 = b;
    this.dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  }
  get left() {
    return this.u8.length - this.o;
  }
  u8r() {
    return this.dv.getUint8(this.o++);
  }
  u16() {
    const v = this.dv.getUint16(this.o, true);
    this.o += 2;
    return v;
  }
  i16() {
    const v = this.dv.getInt16(this.o, true);
    this.o += 2;
    return v;
  }
  u32() {
    const v = this.dv.getUint32(this.o, true);
    this.o += 4;
    return v;
  }
  i32() {
    const v = this.dv.getInt32(this.o, true);
    this.o += 4;
    return v;
  }
  f32() {
    const v = this.dv.getFloat32(this.o, true);
    this.o += 4;
    return v;
  }
  f64() {
    const v = this.dv.getFloat64(this.o, true);
    this.o += 8;
    return v;
  }
  str() {
    const n = this.u8r();
    const s = new TextDecoder().decode(this.u8.subarray(this.o, this.o + n));
    this.o += n;
    return s;
  }
  bytes(n: number) {
    const b = this.u8.subarray(this.o, this.o + n);
    this.o += n;
    return b;
  }
}

/** Byte-level run-length encoding for chunk snapshots (mostly zeros). */
export function rle(src: Uint8Array): Uint8Array {
  const w = new W(Math.max(64, src.length >> 2));
  let i = 0;
  while (i < src.length) {
    let run = 1;
    while (i + run < src.length && src[i + run] === src[i] && run < 32767) run++;
    if (run >= 4) {
      w.u16(0x8000 | run).u8w(src[i]);
      i += run;
    } else {
      let lit = 0;
      while (i + lit < src.length && lit < 32767) {
        const j = i + lit;
        if (j + 3 < src.length && src[j] === src[j + 1] && src[j] === src[j + 2] && src[j] === src[j + 3]) break;
        lit++;
      }
      w.u16(lit).bytes(src.subarray(i, i + lit));
      i += lit;
    }
  }
  return w.done();
}

export function unrle(src: Uint8Array, outLen: number): Uint8Array {
  const out = new Uint8Array(outLen);
  const r = new R(src);
  let o = 0;
  while (r.left >= 2 && o < outLen) {
    const h = r.u16();
    if (h & 0x8000) {
      const n = h & 0x7fff;
      const v = r.u8r();
      out.fill(v, o, Math.min(outLen, o + n));
      o += n;
    } else {
      out.set(r.bytes(h).subarray(0, outLen - o), o);
      o += h;
    }
  }
  return out;
}

export const ANGLE_Q = 65536 / (Math.PI * 2);

export function encodeInput(angle: number, throttle: number, buttons: number, emote: number) {
  const a = Math.round((((angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) * ANGLE_Q) & 0xffff;
  return new W(8).u8w(C2S.Input).u16(a).u8w(Math.round(Math.max(0, Math.min(1, throttle)) * 255)).u8w(buttons).u8w(emote).done();
}

/** `near`: the mower id of the friend whose party link this is, to spawn beside them (0 = anywhere). */
/** `resume` is the 8-byte key the server sent this client on its last join, to take its mower back after a drop. */
export function encodeJoin(name: string, mode: number, aspect: number, token: string, near = 0, resume: Uint8Array | null = null) {
  const w = new W(72).u8w(C2S.Join).u8w(mode).u16(Math.round(aspect * 1000)).str(name).str(token).u16(near);
  if (resume && resume.length === 8) w.bytes(resume);
  return w.done();
}

export function encodePing(t: number) {
  return new W(9).u8w(C2S.Ping).f64(t).done();
}

export function encodeLeave() {
  return new Uint8Array([C2S.Leave]);
}
