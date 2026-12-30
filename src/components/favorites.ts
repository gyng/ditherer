import { findPreset } from "components/ChainList/presets";
import { keptFilter } from "utils/filterIds";
import { useSyncExternalStore } from "react";

const createFavorites = (key: string, current: (kept: string) => string) => {
  const listeners = new Set<() => void>();
  let raw: string | null = null;
  let names: ReadonlySet<string> = new Set();
  const read = () => {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(key);
    } catch {
      // Storage can be unavailable in private or embedded browsing contexts.
      return names;
    }
    if (stored === raw) return names;
    raw = stored;
    try {
      const list = JSON.parse(stored ?? "[]") as unknown;
      names = new Set(
        Array.isArray(list)
          ? list.filter((name): name is string => typeof name === "string").map(current)
          : [],
      );
    } catch {
      names = new Set();
    }
    return names;
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    // Other tabs.
    window.addEventListener("storage", listener);
    return () => {
      listeners.delete(listener);
      window.removeEventListener("storage", listener);
    };
  };
  return {
    read,
    use: () => useSyncExternalStore(subscribe, read),
    toggle: (name: string) => {
      const next = new Set(read());
      if (!next.delete(name)) next.add(name);
      const text = JSON.stringify([...next]);
      try {
        localStorage.setItem(key, text);
        raw = text;
      } catch {
        // They last until the page is closed.
      }
      names = next;
      for (const listener of listeners) listener();
    },
  };
};

/** Favorites by the id of the filter, the same everywhere they show. */
export const favoriteFilters = createFavorites(
  "ditherer-filter-favorites",
  (kept) => keptFilter(kept)?.id ?? kept,
);
const FORMER_LOOKS: Record<string, string> = { "Fractal Flame (Swirl)": "fractal-flame" };
/** By `preset:` and the id, or `saved:` and the name, which is what a saved look goes by. */
export const favoriteLooks = createFavorites("ditherer-look-favorites", (kept) => {
  if (!kept.startsWith("preset:")) return kept;
  const look = kept.slice("preset:".length);
  return `preset:${FORMER_LOOKS[look] ?? findPreset(look)?.id ?? look}`;
});
