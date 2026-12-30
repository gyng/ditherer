import { archivedFilters, filterList } from "@gyng/ditherer-filters";
import type {
  FilterBranch,
  FilterDefinition,
  FilterMix,
  FilterOptionDefinitions,
} from "@gyng/ditherer-filters";
import { isSlowFilter } from "utils/slowFilterRegistry";
import { CHAIN_PRESETS, type ChainPreset, type PresetFilterEntry } from "./presets";
import { createRandomFilterEntry, isPaletteOption } from "./randomize";

const PRESET_CHANCE = 0.18;

/** What a filter picker hands back. */
export interface FilterChoice {
  displayName: string;
  filter: FilterDefinition;
  /** Its strength and mask, where a look sets them. */
  mix?: FilterMix | undefined;
  branch?: FilterBranch | undefined;
}

export const findFilter = (name: string) =>
  filterList.find((filter) => filter && filter.displayName === name) ??
  archivedFilters.find((filter) => filter.displayName === name);

export const resolvePresetFilter = (entry: PresetFilterEntry): FilterChoice | null => {
  const match = findFilter(entry.name);
  if (!match) return null;
  return {
    displayName: entry.name,
    filter: {
      ...match.filter,
      options: {
        ...(match.filter.defaults || match.filter.options || {}),
        ...(entry.options || {}),
      },
    },
    ...(entry.mix && { mix: entry.mix }),
    ...(entry.branch && { branch: entry.branch }),
  };
};

/** Heavy scenes, plots and code editors, which say little about the picture. */
const NOT_RANDOM = new Set(["3D & Light", "Advanced"]);

export const pickRandomChain = (): FilterChoice[] => {
  // Usually pick 2-4 random filters, with small chances of 1- or 5-filter chains.
  // Skip filters the runtime flagged as slow this session so slideshow mode
  // can't land on a filter that just hung the UI.
  const candidates = filterList.filter(
    (f) => f && !NOT_RANDOM.has(f.category) && !isSlowFilter(f.filter.name),
  );
  if (candidates.length === 0) return [];
  const roll = Math.random();
  const count = roll < 0.08 ? 1 : roll < 0.92 ? 2 + Math.floor(Math.random() * 3) : 5;
  const picked: typeof candidates = [];
  const usedCategories = new Set<string>();
  for (let i = 0; i < count; i++) {
    // Prefer filters from categories we haven't used yet
    const pool = candidates.filter((f) => !usedCategories.has(f.category) && !picked.includes(f));
    const source = pool.length > 0 ? pool : candidates.filter((f) => !picked.includes(f));
    if (source.length === 0) break;
    const pick = source[Math.floor(Math.random() * source.length)];
    picked.push(pick);
    usedCategories.add(pick.category);
  }
  const paletteEligibleIndices = picked
    .map((entry, index) => {
      const optionTypes = entry.filter.optionTypes as FilterOptionDefinitions | undefined;
      const paletteOption = optionTypes?.["palette"];
      return paletteOption && isPaletteOption(paletteOption) ? index : -1;
    })
    .filter((index) => index >= 0);
  const shouldForcePresetPalette = paletteEligibleIndices.length > 0 && Math.random() < 0.45;
  const forcedIndex = shouldForcePresetPalette
    ? paletteEligibleIndices[Math.floor(Math.random() * paletteEligibleIndices.length)]
    : -1;
  return picked.map((entry, index) => createRandomFilterEntry(entry, index === forcedIndex));
};

/**
 * A curated look other than the previous one, or null when there are none.
 * Those with a filter flagged as slow are left out unless all of them have one.
 */
export const pickPreset = (previous: ChainPreset | null): ChainPreset | null => {
  const safe = CHAIN_PRESETS.filter(
    (preset) => !preset.filters.some((entry) => isSlowFilter(entry.name)),
  );
  const allowed = safe.length > 0 ? safe : CHAIN_PRESETS;
  const others = allowed.filter((preset) => preset !== previous);
  const pool = others.length > 0 ? others : allowed;
  return pool[Math.floor(Math.random() * pool.length)] ?? null;
};

/** Whether the next slideshow look is a curated one instead of a random chain. */
export const picksPreset = () => Math.random() < PRESET_CHANCE;

/** The filters of a look, picked the way the slideshow does. */
export const pickSlideshowLook = (): FilterChoice[] => {
  const preset = picksPreset() ? pickPreset(null) : null;
  return preset
    ? preset.filters.flatMap((entry) => resolvePresetFilter(entry) ?? [])
    : pickRandomChain();
};
