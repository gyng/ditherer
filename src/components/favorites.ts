import { useSyncExternalStore } from "react";

const createFavorites = (key: string, renamed: Record<string, string> = {}) => {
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
          ? list
              .filter((name): name is string => typeof name === "string")
              .map((name) => renamed[name] ?? name)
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

/** Favorites by name, the same everywhere they show. */
export const favoriteFilters = createFavorites("ditherer-filter-favorites");
/** By `preset:` or `saved:` and the name, as both can have the same one. */
export const favoriteLooks = createFavorites("ditherer-look-favorites", {
  "preset:Fractal Flame (Swirl)": "preset:Fractal Flame",
});
