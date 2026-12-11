import type { Mode } from "@mowfield/sim";

export interface Transport {
  readonly kind: "local" | "online";
  send(b: Uint8Array): void;
  onmessage: ((b: ArrayBuffer) => void) | null;
  onclose: ((reason: string) => void) | null;
  close(): void;
}

export interface LocalOptions {
  seed: number;
  mode: Mode;
  bounds?: { w: number; h: number } | null;
  botMin?: number;
  maxBotTier?: number;
  startMass?: number;
  /** Start-screen lawn: an autopilot mows lanes and the client's input is ignored. */
  demo?: boolean;
  /** Seconds of simulation to run before the first snapshot, so the demo lawn already shows stripes. */
  warm?: number;
}

/** Solo play: the authoritative Host runs in a Web Worker. */
export class LocalTransport implements Transport {
  readonly kind = "local" as const;
  onmessage: ((b: ArrayBuffer) => void) | null = null;
  onclose: ((reason: string) => void) | null = null;
  private w: Worker;
  health: unknown = null;

  constructor(o: LocalOptions) {
    this.w = new Worker(new URL("./sim.worker.ts", import.meta.url), { type: "module" });
    this.w.onmessage = (e: MessageEvent) => {
      if (e.data instanceof ArrayBuffer) this.onmessage?.(e.data);
      else if (e.data && "health" in e.data) this.health = e.data.health;
    };
    this.w.onerror = () => this.onclose?.("worker");
    this.w.postMessage({ t: "start", ...o });
  }

  send(b: Uint8Array) {
    const copy = b.slice().buffer;
    this.w.postMessage({ t: "msg", data: copy }, [copy]);
  }

  pause(p: boolean) {
    this.w.postMessage({ t: "pause", paused: p });
  }

  /** Dev builds only (the worker ignores it otherwise): set my mass or position. */
  debug(o: { mass?: number; x?: number; y?: number; crowd?: number }) {
    this.w.postMessage({ t: "debug", ...o });
  }

  requestHealth() {
    this.w.postMessage({ t: "health" });
  }

  close() {
    this.w.postMessage({ t: "stop" });
    this.w.terminate();
  }
}

/** Online play: the same protocol over a WebSocket to a field Durable Object. */
export class SocketTransport implements Transport {
  readonly kind = "online" as const;
  onmessage: ((b: ArrayBuffer) => void) | null = null;
  onclose: ((reason: string) => void) | null = null;
  onopen: (() => void) | null = null;
  private ws: WebSocket;
  private queue: Uint8Array[] = [];

  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.binaryType = "arraybuffer";
    this.ws.onopen = () => {
      for (const b of this.queue) this.ws.send(b as Uint8Array<ArrayBuffer>);
      this.queue = [];
      this.onopen?.();
    };
    this.ws.onmessage = async (e) => {
      const d = e.data;
      if (d instanceof ArrayBuffer) this.onmessage?.(d);
      else if (d instanceof Blob) this.onmessage?.(await d.arrayBuffer());
    };
    this.ws.onclose = (e) => this.onclose?.(e.reason || "closed");
  }

  get open() {
    return this.ws.readyState === WebSocket.OPEN;
  }

  send(b: Uint8Array) {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(b as Uint8Array<ArrayBuffer>);
    else if (this.ws.readyState === WebSocket.CONNECTING) this.queue.push(b);
  }

  close() {
    this.onclose = null;
    this.ws.close();
  }
}
