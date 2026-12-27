import { useSyncExternalStore } from "react";

// The width the rest of the app tightens at (base.css): below it, seven calendar columns are
// each too narrow for a Status Pill.
const NARROW = "(max-width: 64rem)";

function subscribe(onChange: () => void) {
  const media = window.matchMedia?.(NARROW);
  media?.addEventListener("change", onChange);
  return () => media?.removeEventListener("change", onChange);
}

export function useNarrowScreen(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia?.(NARROW).matches ?? false,
  );
}
