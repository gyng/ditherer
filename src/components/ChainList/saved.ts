import { keptFilter } from "utils/filterIds";
import { hasV1SelectedState, isShareStateV2 } from "context/shareStateTypes";
import { storedKeys } from "utils/preferences";
export const USER_CHAIN_PREFIX = "_chain_";
export interface SavedChain {
  name: string;
  desc: string;
  filters: string[];
  stateJson: string; // full serialized state with options
}

export const loadUserChains = (): SavedChain[] => {
  const chains: SavedChain[] = [];
  for (const key of storedKeys()) {
    if (!key.startsWith(USER_CHAIN_PREFIX)) continue;
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? "null") as Partial<SavedChain> | null;
      if (typeof saved?.name !== "string" || typeof saved.stateJson !== "string") continue;
      const state: unknown = JSON.parse(saved.stateJson);
      if (!isShareStateV2(state) && !hasV1SelectedState(state)) continue;
      const kept = Array.isArray(saved.filters)
        ? saved.filters.filter((filter) => typeof filter === "string")
        : [];
      const desc = typeof saved.desc === "string" ? saved.desc : "";
      const shown = kept.map((filter) => keptFilter(filter)?.displayName ?? filter);
      chains.push({
        name: saved.name,
        stateJson: saved.stateJson,
        // Older ones have the names of then as their text.
        desc: desc === "" || desc === kept.join(" -> ") ? shown.join(" -> ") : desc,
        filters: kept,
      });
    } catch {
      // A damaged entry must not hide the others or prevent startup.
    }
  }
  return chains;
};
