import { useCallback, useSyncExternalStore } from "react";
import type { Mode } from "@mowfield/sim";

export interface Prefs {
  name: string;
  mode: Mode;
  theme: "light" | "dark";
  muted: boolean;
  fx: number;
  music: number;
}

const KEY = "mowfield:prefs";
const systemDark = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-color-scheme: dark)").matches;

function load(): Prefs {
  // Zen is the first-visit default (README: open questions); the last pick wins after that.
  const base: Prefs = { name: "", mode: "zen", theme: systemDark() ? "dark" : "light", muted: false, fx: 0.8, music: 0.5 };
  try {
    return { ...base, ...JSON.parse(localStorage.getItem(KEY) || "{}") };
  } catch {
    return base;
  }
}

let state = load();
const subs = new Set<() => void>();

export function getPrefs() {
  return state;
}

export function setPrefs(p: Partial<Prefs>) {
  state = { ...state, ...p };
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* private mode: keep in memory */
  }
  subs.forEach((f) => f());
}

export function usePrefs(): [Prefs, (p: Partial<Prefs>) => void] {
  const s = useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => state,
  );
  return [s, useCallback(setPrefs, [])];
}

/** Random anonymous id for first-party metrics. Never an IP, never sent anywhere else. */
export function anonId() {
  const k = "mowfield:anon";
  try {
    let v = localStorage.getItem(k);
    if (!v) {
      v = crypto.randomUUID();
      localStorage.setItem(k, v);
    }
    return v;
  } catch {
    return "anon";
  }
}

export function applyTheme(theme: Prefs["theme"]) {
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  meta?.setAttribute("content", theme === "dark" ? "#0f160f" : "#f3f0e4");
}

export function useReducedMotion() {
  return useSyncExternalStore(
    (f) => {
      const m = matchMedia("(prefers-reduced-motion: reduce)");
      m.addEventListener("change", f);
      return () => m.removeEventListener("change", f);
    },
    () => matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
}
