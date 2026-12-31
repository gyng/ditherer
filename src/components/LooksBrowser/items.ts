import { t } from "@src/i18n";
import type { PreviewColors } from "utils/previewColors";
import { ACTION, hasTemporalBehavior, withoutOff } from "@gyng/ditherer-filters";
import type {
  FilterDefinition,
  FilterBranch,
  FilterMix,
  FilterOptionValues,
} from "@gyng/ditherer-filters";
import { CHAIN_PRESETS, PRESET_CATEGORIES, type ChainPreset } from "components/ChainList/presets";
import type { ThumbChainStep } from "components/ChainList/Thumbnail";
import {
  withArchives,
  allFilters,
  canRun,
  categoryWords,
  filterByName,
  type FilterEntry,
} from "components/filterCatalog";
import type { SerializedFilterState } from "context/shareStateTypes";
import filterReducer, { initialState } from "reducers/filters";
import { mixAt, optionsAt } from "utils/keyframes";

export type View = "looks" | "filters";

/** A saved chain. With `stateJson` it gets a thumbnail and a preview. */
export interface SavedLook {
  name: string;
  desc?: string | undefined;
  stateJson?: string | undefined;
}

type BaseItem = {
  colors?: Partial<PreviewColors> | undefined;
  id: string;
  name: string;
  description: string;
  thumbnail: ThumbChainStep[];
  /** Why this cannot be used here, or null when it can. */
  blocked: string | null;
};
export type LookItem = BaseItem & { kind: "preset" | "saved"; preset: ChainPreset };
export type FilterItem = BaseItem & { kind: "filter"; entry: FilterEntry };
export type Item = LookItem | FilterItem;

export const ALL = "All";
export const SAVED = "Saved";
export const FAVORITES = "Favorites";
export const RECENT = "Recent";
export type CapabilityChoice = Capability | typeof ALL;

const includesNeedle = (haystack: string, needle: string) =>
  haystack.toLowerCase().includes(needle.toLowerCase());

export const hasAnimatedOption = (entry: FilterEntry) =>
  entry.filter.optionTypes?.animate?.type === ACTION;

export type Capability = "Animated" | "Temporal" | "GPU";

const hasCapability = (entry: FilterEntry, capability: Capability) => {
  if (capability === "Animated") return hasAnimatedOption(entry);
  if (capability === "Temporal") return hasTemporalBehavior(entry);
  return !entry.filter.noGL;
};

const getPresetFlags = (preset: ChainPreset) => {
  const entries = preset.filters.flatMap((step) => filterByName.get(step.name) ?? []);
  return {
    anim: entries.some((entry) => hasAnimatedOption(entry)),
    temp: entries.some((entry) => hasTemporalBehavior(entry)),
  };
};

const tagSearchText = ({ anim, temp }: { anim: boolean; temp: boolean }) =>
  `${anim ? "animated anim" : ""} ${temp ? "temporal temp" : ""}`;

/** An empty query matches everything. */
const matchesFilterQuery = (entry: FilterEntry, query: string) => {
  const needle = query.trim();
  return (
    !needle ||
    includesNeedle(entry.displayName, needle) ||
    includesNeedle(entry.category, needle) ||
    includesNeedle(categoryWords(entry.category), needle) ||
    includesNeedle(t(entry.category), needle) ||
    includesNeedle(entry.description || "", needle) ||
    includesNeedle(t(entry.description || ""), needle) ||
    includesNeedle(
      tagSearchText({ anim: hasAnimatedOption(entry), temp: hasTemporalBehavior(entry) }),
      needle,
    )
  );
};

/** Matches a preset's own text and the filters it contains. */
const matchesPresetQuery = (preset: ChainPreset, query: string) => {
  const needle = query.trim();
  return (
    !needle ||
    includesNeedle(preset.name, needle) ||
    includesNeedle(preset.category, needle) ||
    includesNeedle(preset.desc, needle) ||
    includesNeedle(t(preset.category), needle) ||
    includesNeedle(t(preset.desc), needle) ||
    preset.filters.some((step) => includesNeedle(step.name, needle)) ||
    includesNeedle(tagSearchText(getPresetFlags(preset)), needle)
  );
};

export const resolveFilterOptions = (
  filter: Pick<FilterDefinition, "defaults" | "options">,
  overrideOptions?: FilterOptionValues,
) => ({
  ...(filter.defaults || {}),
  ...(filter.options || {}),
  ...(overrideOptions || {}),
});

const NEEDS_GL = "Needs WebGL2, which is not available on this device.";
const blockedBy = (names: readonly string[]) => (canRun(names) ? null : NEEDS_GL);

const lookItem = (kind: LookItem["kind"], preset: ChainPreset, id: string): LookItem => ({
  kind,
  id,
  name: preset.name,
  description: preset.desc,
  thumbnail: preset.filters,
  // What a user saved is theirs to open, whatever this device can do.
  blocked: kind === "preset" ? blockedBy(preset.filters.map((step) => step.name)) : null,
  preset,
});

const PRESET_ITEMS = CHAIN_PRESETS.map((preset) =>
  lookItem("preset", preset, `preset:${preset.id}`),
);

const FILTER_CATEGORIES = [...new Set(allFilters.map((entry) => entry.category))];

const FILTER_ITEMS = withArchives.map((entry): FilterItem => ({
  kind: "filter",
  id: `filter:${entry.id}`,
  name: entry.displayName,
  description: entry.description || "",
  thumbnail: [{ name: entry.displayName }],
  blocked: blockedBy([entry.displayName]),
  entry,
}));

// Loading through the reducer restores palettes and migrates old options, so
// the preview shows exactly what loading the chain would. Keyframes are at their start.
const savedPreview = (
  stateJson?: string,
): { filters: ChainPreset["filters"]; colors?: Partial<PreviewColors> } => {
  if (!stateJson) return { filters: [] };
  try {
    const data = JSON.parse(stateJson) as SerializedFilterState;
    const { chain } = filterReducer({ ...initialState, chain: [] }, { type: "LOAD_STATE", data });
    const { g, l, w } =
      "chain" in data
        ? data
        : { g: data.convertGrayscale, l: data.linearize, w: data.wasmAcceleration };
    return {
      colors: {
        ...(typeof g === "boolean" && { convertGrayscale: g }),
        ...(typeof l === "boolean" && { linearize: l }),
        ...(typeof w === "boolean" && { wasmAcceleration: w }),
      },
      filters: withoutOff(chain, (step) => step.enabled).map((step) => ({
        name: step.displayName,
        options: optionsAt(step, 0) ?? {},
        mix: mixAt(step, 0),
        branch: step.branch,
      })),
    };
  } catch {
    return { filters: [] };
  }
};
export const savedLookItems = (saved: readonly SavedLook[]) =>
  saved.map((look) => {
    const { filters, colors } = savedPreview(look.stateJson);
    // The content is part of the identity so saving over a look drops its old thumbnail.
    return {
      ...lookItem(
        "saved",
        { id: look.name, name: look.name, desc: look.desc ?? "", category: SAVED, filters },
        `saved:${look.name}:${look.stateJson ?? ""}`,
      ),
      colors,
    };
  });

export const favoriteKey = (item: Item) =>
  item.kind === "filter" ? item.entry.id : `${item.kind}:${item.preset.id}`;

export const lookCategories = (hasSaved: boolean) => [
  ALL,
  FAVORITES,
  ...(hasSaved ? [SAVED] : []),
  ...PRESET_CATEGORIES,
];

export const filterCategories = (hasRecents: boolean, archived = false) => [
  ALL,
  FAVORITES,
  ...(hasRecents ? [RECENT] : []),
  ...FILTER_CATEGORIES,
  ...(archived ? ["Archived"] : []),
];

// A search always covers every category.

export const findLooks = (
  saved: LookItem[],
  category: string,
  query: string,
  favorites: ReadonlySet<string>,
): Item[] =>
  [...saved, ...PRESET_ITEMS].filter((item) => {
    const { preset } = item;
    if (query.trim()) return matchesPresetQuery(preset, query);
    if (category === FAVORITES) return favorites.has(favoriteKey(item));
    return category === ALL || preset.category === category;
  });
export const findFilters = (
  category: string,
  query: string,
  capability: CapabilityChoice,
  favorites: ReadonlySet<string>,
  recents: readonly string[],
  archived = false,
): Item[] =>
  FILTER_ITEMS.filter(({ entry }) => {
    if (!archived && entry.category === "Archived") return false;
    if (capability !== ALL && !hasCapability(entry, capability)) return false;
    if (query.trim()) return matchesFilterQuery(entry, query);
    if (category === FAVORITES) return favorites.has(entry.id);
    if (category === RECENT) return recents.includes(entry.id);
    return category === ALL || entry.category === category;
  });

export type PreviewStep = {
  entry: FilterEntry;
  options: FilterOptionValues;
  mix?: FilterMix | undefined;
  branch?: FilterBranch | undefined;
};

export const previewSteps = (item: Item, overrides?: FilterOptionValues): PreviewStep[] =>
  item.kind === "filter"
    ? [{ entry: item.entry, options: resolveFilterOptions(item.entry.filter, overrides) }]
    : item.preset.filters.flatMap((step) => {
        const entry = filterByName.get(step.name);
        return entry
          ? [
              {
                entry,
                options: resolveFilterOptions(entry.filter, step.options),
                mix: step.mix,
                branch: step.branch,
              },
            ]
          : [];
      });
