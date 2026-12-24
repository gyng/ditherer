import { useState } from "react";

const FAVOURITES_KEY = "ditherer-filter-favorites";

const readFavourites = () => {
  try {
    const stored = JSON.parse(localStorage.getItem(FAVOURITES_KEY) || "[]") as unknown;
    return new Set(
      Array.isArray(stored)
        ? stored.filter((name): name is string => typeof name === "string")
        : [],
    );
  } catch {
    return new Set<string>();
  }
};

/** Names of favourite filters, remembered in localStorage. */
export const useFavourites = () => {
  const [favourites, setFavourites] = useState(readFavourites);
  const toggle = (name: string) => {
    const next = new Set(favourites);
    if (!next.delete(name)) next.add(name);
    try {
      localStorage.setItem(FAVOURITES_KEY, JSON.stringify([...next]));
    } catch {
      // Storage can be unavailable in private or embedded browsing contexts.
    }
    setFavourites(next);
  };
  return [favourites, toggle] as const;
};
