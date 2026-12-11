import { useSyncExternalStore } from "react";

const subs = new Set<() => void>();
window.addEventListener("popstate", () => subs.forEach((f) => f()));

export function navigate(path: string) {
  if (path === location.pathname + location.search) return;
  history.pushState(null, "", path);
  subs.forEach((f) => f());
}

export function usePath() {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => location.pathname,
  );
}
