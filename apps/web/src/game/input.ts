import { BTN_BURST, BTN_EJECT, encodeInput, ANGLE_Q } from "@mowfield/sim";

/** What the player is asking for. Only steering and buttons ever leave the page. */
export interface Intent {
  angle: number;
  throttle: number;
}

export interface InputHooks {
  /** Throttle burst is a Tier 4 unlock; until then the key shows as locked. */
  burstUnlocked: () => boolean;
  onLockedBurst: () => void;
  onEmoteMenu: (open: boolean, x?: number, y?: number) => void;
  /** Joystick visual: base and knob in CSS px, or null when hidden. */
  onStick: (s: { bx: number; by: number; kx: number; ky: number } | null) => void;
  /** Screen px -> ground point, so a direction on the tilted screen becomes a heading on the lawn. */
  ground?: (sx: number, sy: number) => [number, number];
}

// 10 Hz at most: online, every message counts against the Workers request budget
// (README: free-plan headroom). My own turn is predicted locally, so it still shows in one frame.
const SEND_MIN_MS = 100;
const KEEPALIVE_MS = 1500;
const LONG_PRESS_MS = 520;
const ARROWS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);

function isTyping(e: Event) {
  const t = e.target as HTMLElement | null;
  if (!t || !(t instanceof Element)) return false;
  // Keys inside an open menu or dialog move through it; they never steer.
  return t.tagName === "INPUT" || t.tagName === "TEXTAREA" || (t as HTMLElement).isContentEditable || !!t.closest('[role="menu"], [role="dialog"], [role="listbox"]');
}

/**
 * Desktop: the mouse steers (direction and distance from the mower set heading
 * and throttle), or the arrow keys drive in their screen direction at full
 * throttle; Space bursts, W ejects, 1-3 send emotes.
 * Touch: a floating joystick wherever the left thumb lands; a quick tap on the
 * right half bursts; a two-finger tap ejects; a long press opens emotes.
 */
export class Input {
  intent: Intent = { angle: 0, throttle: 0 };
  /** The mower's on-screen position, so the mouse steers relative to it. */
  anchor = { x: 0, y: 0 };
  enabled = false;
  touchMode = false;
  sent = 0;
  /** Event time of the last steering input, for the input-to-turn measurement. */
  lastSteerAt = 0;
  private buttons = 0;
  private emote = 0;
  private last = { a: -1, t: -1 };
  private lastSendAt = 0;
  private mouse: { x: number; y: number } | null = null;
  /** Arrow keys held, for keyboard-only steering. */
  private keys = new Set<string>();
  private keyMode = false;
  private stick: { id: number; bx: number; by: number; x: number; y: number } | null = null;
  private taps = new Map<number, { x: number; y: number; t: number }>();
  private longTimer: ReturnType<typeof setTimeout> | null = null;
  private off: (() => void)[] = [];

  constructor(
    private el: HTMLElement,
    private send: (b: Uint8Array) => void,
    private hooks: InputHooks,
  ) {
    const on = <K extends keyof HTMLElementEventMap>(t: HTMLElement | Window, ev: K | string, f: (e: never) => void, opt?: AddEventListenerOptions) => {
      t.addEventListener(ev, f as EventListener, opt);
      this.off.push(() => t.removeEventListener(ev, f as EventListener, opt));
    };
    on(el, "pointermove", (e: PointerEvent) => {
      if (e.pointerType === "mouse") {
        this.touchMode = false;
        if (!this.keys.size) this.keyMode = false;
        this.mouse = { x: e.clientX, y: e.clientY };
      } else this.touchMove(e);
      this.lastSteerAt = e.timeStamp;
    });
    on(el, "pointerdown", (e: PointerEvent) => {
      if (e.pointerType === "mouse") {
        this.mouse = { x: e.clientX, y: e.clientY };
        return;
      }
      this.touchMode = true;
      this.touchDown(e);
    });
    on(el, "pointerup", (e: PointerEvent) => this.touchUp(e));
    on(el, "pointercancel", (e: PointerEvent) => this.touchUp(e, true));
    on(el, "contextmenu", (e: Event) => e.preventDefault());
    on(window, "keydown", (e: KeyboardEvent) => {
      if (!this.enabled || isTyping(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (ARROWS.has(e.code)) {
        e.preventDefault();
        this.keys.add(e.code);
        this.keyMode = true;
        this.touchMode = false;
        this.lastSteerAt = e.timeStamp;
      } else if (e.code === "Space") {
        e.preventDefault();
        if (!e.repeat) this.burst();
      } else if (e.code === "KeyW") {
        if (!e.repeat) this.press(BTN_EJECT);
      } else if (e.key === "1" || e.key === "2" || e.key === "3") {
        this.sendEmote(Number(e.key));
      }
    });
    on(window, "keyup", (e: KeyboardEvent) => {
      if (this.keys.delete(e.code)) this.lastSteerAt = e.timeStamp;
    });
    on(window, "blur", () => {
      this.keys.clear();
      this.mouse = null;
      this.stick = null;
      this.hooks.onStick(null);
    });
  }

  burst() {
    if (!this.hooks.burstUnlocked()) {
      this.hooks.onLockedBurst();
      return;
    }
    this.press(BTN_BURST);
  }

  eject() {
    this.press(BTN_EJECT);
  }

  sendEmote(n: number) {
    this.emote = n;
    this.flush(true);
  }

  private press(b: number) {
    this.buttons |= b;
    this.flush(true);
  }

  private touchDown(e: PointerEvent) {
    if (!this.enabled) return;
    this.taps.set(e.pointerId, { x: e.clientX, y: e.clientY, t: performance.now() });
    if (this.taps.size === 2) {
      this.cancelLong();
      return;
    }
    const w = this.el.clientWidth;
    if (!this.stick && e.clientX < w * 0.6) {
      this.stick = { id: e.pointerId, bx: e.clientX, by: e.clientY, x: e.clientX, y: e.clientY };
      this.hooks.onStick({ bx: e.clientX, by: e.clientY, kx: e.clientX, ky: e.clientY });
      try {
        this.el.setPointerCapture(e.pointerId);
      } catch {
        /* pointer already released */
      }
    }
    this.cancelLong();
    this.longTimer = setTimeout(() => {
      const t = this.taps.get(e.pointerId);
      if (t && this.taps.size === 1) {
        this.hooks.onEmoteMenu(true, t.x, t.y);
        this.taps.delete(e.pointerId);
        if (this.stick?.id === e.pointerId) {
          this.stick = null;
          this.hooks.onStick(null);
        }
      }
    }, LONG_PRESS_MS);
  }

  private cancelLong() {
    if (this.longTimer) clearTimeout(this.longTimer);
    this.longTimer = null;
  }

  private touchMove(e: PointerEvent) {
    const t = this.taps.get(e.pointerId);
    if (t && Math.hypot(e.clientX - t.x, e.clientY - t.y) > 12) {
      this.taps.delete(e.pointerId);
      this.cancelLong();
    }
    const s = this.stick;
    if (!s || s.id !== e.pointerId) return;
    s.x = e.clientX;
    s.y = e.clientY;
    // The base follows a thumb that drifts too far, so the stick never runs out.
    const R = 56;
    const dx = s.x - s.bx;
    const dy = s.y - s.by;
    const d = Math.hypot(dx, dy);
    if (d > R) {
      s.bx = s.x - (dx / d) * R;
      s.by = s.y - (dy / d) * R;
    }
    this.hooks.onStick({ bx: s.bx, by: s.by, kx: s.x, ky: s.y });
  }

  private touchUp(e: PointerEvent, cancel = false) {
    if (e.pointerType === "mouse") return;
    this.cancelLong();
    const tap = this.taps.get(e.pointerId);
    const quick = tap && performance.now() - tap.t < 260;
    if (!cancel && quick && this.enabled) {
      if (this.taps.size === 2) {
        this.eject();
        this.taps.clear();
      } else if (tap.x >= this.el.clientWidth * 0.6 || this.stick?.id !== e.pointerId) {
        this.burst();
      }
    }
    this.taps.delete(e.pointerId);
    if (this.stick?.id === e.pointerId) {
      this.stick = null;
      this.hooks.onStick(null);
    }
  }

  /** Called every frame: derive the intent, send it if it changed. */
  update(now: number) {
    if (!this.enabled) return;
    const s = this.stick;
    if (s) {
      const dx = s.x - s.bx;
      const dy = s.y - s.by;
      const d = Math.hypot(dx, dy);
      if (d > 6) this.intent.angle = this.heading(dx, dy);
      this.intent.throttle = Math.min(1, Math.max(0, (d - 6) / 44));
    } else if (this.keyMode) {
      const k = this.keys;
      const dx = (k.has("ArrowRight") ? 1 : 0) - (k.has("ArrowLeft") ? 1 : 0);
      const dy = (k.has("ArrowDown") ? 1 : 0) - (k.has("ArrowUp") ? 1 : 0);
      if (dx || dy) this.intent.angle = this.heading(dx, dy);
      this.intent.throttle = dx || dy ? 1 : 0;
    } else if (this.touchMode) {
      this.intent.throttle = 0;
    } else if (this.mouse) {
      const dx = this.mouse.x - this.anchor.x;
      const dy = this.mouse.y - this.anchor.y;
      const d = Math.hypot(dx, dy);
      const r = Math.min(this.el.clientWidth, this.el.clientHeight) * 0.2;
      if (d > 2) this.intent.angle = this.heading(dx, dy, true);
      this.intent.throttle = Math.min(1, Math.max(0, (d - 8) / r));
    }
    this.flush(false, now);
  }

  /**
   * Heading on the ground for a screen direction from the mower. The mouse
   * aims at the ground point under it; the joystick's direction is taken at
   * the mower, so pushing up always drives up the screen.
   */
  private heading(dx: number, dy: number, aim = false) {
    const g = this.hooks.ground;
    if (!g) return Math.atan2(dy, dx);
    const k = aim ? 1 : 24 / Math.max(1e-6, Math.hypot(dx, dy));
    const [ax, ay] = g(this.anchor.x, this.anchor.y);
    const [bx, by] = g(this.anchor.x + dx * k, this.anchor.y + dy * k);
    return Math.atan2(by - ay, bx - ax);
  }

  private flush(force: boolean, now = performance.now()) {
    const a = Math.round((((this.intent.angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) * ANGLE_Q) & 0xffff;
    const t = Math.round(this.intent.throttle * 255);
    const changed = Math.abs(a - this.last.a) > 90 || Math.abs(t - this.last.t) > 6;
    const due = now - this.lastSendAt >= SEND_MIN_MS;
    const keepalive = now - this.lastSendAt >= KEEPALIVE_MS;
    if (!force && !(changed && due) && !keepalive) return;
    if (force && !due && !this.buttons && !this.emote) return;
    this.send(encodeInput(this.intent.angle, this.intent.throttle, this.buttons, this.emote));
    this.sent++;
    this.buttons = 0;
    this.emote = 0;
    this.last = { a, t };
    this.lastSendAt = now;
  }

  dispose() {
    this.cancelLong();
    for (const f of this.off) f();
  }
}
