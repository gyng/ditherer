import { getLanguage, t, useLanguage } from "@src/i18n";
import { filterById, keptFilter } from "utils/filterIds";
import { showArchivedFilters } from "@src/ui/editorSettings";
import { createRandomFilterEntry } from "components/ChainList/randomize";
import { archivedFilters, filterList, glAvailable } from "@gyng/ditherer-filters";
import { buildFilterSearchIndex } from "./filterSearch";

/** Filter catalogue, search index and recents shared by both filter pickers. */

export type FilterEntry = (typeof filterList)[number];
export type SearchableFilter = FilterEntry & { keywords: string };

const RECENTS_KEY = "ditherer-filter-recents";
const MAX_RECENTS = 6;

/** These groups imitate real things, and a search for that finds them all. */
const SIMULATED = "simulate simulation emulate emulation device hardware medium";

const CATEGORY_INTENTS: Record<string, string> = {
  "3D & Light": "advanced three dimensional depth scene render ray lighting shadow glass",
  "Motion & Time": "advanced temporal video history frames echo trails",
  Advanced:
    "technical fourier frequency spectrum procedural generative noise code program script shader",
  "Blur & Edges": "soft focus sharpen detail outline smooth",
  Color: "palette grade tone hue saturation recolor",
  Distort: "warp bend stretch geometry transform",
  Dithering: "pixel art retro palette quantize limited color",
  Glitch: "broken corrupt noise digital error damage",
  "Screens & TV": `${SIMULATED} display monitor computer sign television video tape broadcast codec`,
  Cameras: `${SIMULATED} imaging photo photography film lens sensor cinema instrument science scientific medical scan measure`,
  "Print & Paper": `${SIMULATED} printing press ink`,
  "Nature & Craft": "simulate weather water physical texture materials craft",
  Stylize: "art artistic illustration look pattern",
  "Paint & Drawing": "stylize art artistic illustration painting sketch brush pen pencil ink",
};

/** Words that find a whole category. */
export const categoryWords = (category: string) => CATEGORY_INTENTS[category] ?? "";

const getIntentKeywords = (entry: FilterEntry) => {
  const text = `${entry.displayName} ${entry.description || ""}`.toLocaleLowerCase();
  return [
    categoryWords(entry.category),
    /vhs|ntsc|pal\b|secam|television|\btv\b|crt|pxl-2000|slow-scan|video signal/.test(text)
      ? "analog video television tape broadcast signal retro"
      : "",
    /film|camera|photo|daguerreotype|polaroid|mavica/.test(text)
      ? "photography photographic cinematic camera lens"
      : "",
    /grain|noise|static|speckle/.test(text) ? "grainy gritty noisy texture" : "",
    /print|paper|ink|newspaper|fax|risograph|halftone/.test(text)
      ? "print printing paper ink physical press"
      : "",
  ].join(" ");
};

const getSearchKeywords = (entry: FilterEntry) => {
  const optionKeywords = Object.entries(entry.filter.optionTypes || {}).flatMap(
    ([name, option]) => [name, option.label || ""],
  );
  return [
    // As links, agents and the library call it, which can differ from the name shown.
    entry.id,
    entry.filter.name,
    ...optionKeywords,
    entry.filter.temporal ? "temporal motion history time" : "",
    entry.filter.autoAnimate || entry.filter.optionTypes?.animate
      ? "animated animation moving"
      : "",
    entry.filter.requiresGL ? "gpu gl webgl shader" : "",
    entry.filter.noGL ? "cpu sequential" : "",
    entry.filter.noWASM ? "canvas" : "wasm",
    getIntentKeywords(entry),
  ].join(" ");
};

export const allFilters = filterList
  .filter((entry): entry is FilterEntry => Boolean(entry))
  .map((entry): SearchableFilter => ({ ...entry, keywords: getSearchKeywords(entry) }));

export const withArchives = [
  ...allFilters,
  ...archivedFilters.map((entry) => ({ ...entry, keywords: getSearchKeywords(entry) })),
];
export const catalogFor = (allFilters: SearchableFilter[]) => {
  // Found by the words on the screen, and by the English ones.
  const inBoth = (text: string) => (getLanguage() === "en" ? text : `${text} ${t(text)}`);
  const filterByName = new Map(allFilters.map((entry) => [entry.displayName, entry] as const));

  const searchIndex = buildFilterSearchIndex(
    allFilters.map((entry) => ({
      ...entry,
      category: inBoth(entry.category),
      description: inBoth(entry.description || ""),
    })),
    // What is found is the entry itself, whose group and description are keys.
  ).map((record, index) => ({ ...record, entry: allFilters[index] }));
  const categoryEntries = Array.from(
    allFilters
      .filter((entry) => entry.displayName !== "None")
      .reduce((categories, entry) => {
        const entries = categories.get(entry.category) ?? [];
        entries.push(entry);
        categories.set(entry.category, entries);
        return categories;
      }, new Map<string, SearchableFilter[]>()),
    ([name, entries]) => ({
      name,
      entries: [...entries].sort((left, right) =>
        left.displayName.localeCompare(right.displayName),
      ),
    }),
  ).sort((left, right) => left.name.localeCompare(right.name));
  const allBrowseEntries = allFilters
    .filter((entry) => entry.displayName !== "None")
    .sort((left, right) => left.displayName.localeCompare(right.displayName));

  return {
    archived: allFilters === withArchives,
    allFilters,
    filterByName,
    searchIndex,
    categoryEntries,
    allBrowseEntries,
  };
};
const catalogs = new Map<string, ReturnType<typeof catalogFor>>();
export const useFilterCatalog = () => {
  const entries = showArchivedFilters.use() ? withArchives : allFilters;
  const key = `${useLanguage()}:${entries.length}`;
  const kept = catalogs.get(key) ?? catalogFor(entries);
  catalogs.set(key, kept);
  return kept;
};
// Saved looks need access to the complete registry regardless of picker visibility.
export const filterByName = new Map(withArchives.map((entry) => [entry.displayName, entry]));
/** Whether all of these filters run on this device. */
export const canRun = (names: readonly string[]) =>
  glAvailable() || !names.some((name) => filterByName.get(name)?.filter.requiresGL);
/** One that works on this device, with settings of its own. */
export const randomFilter = (hasGL: boolean) => {
  const pool = allFilters.filter(
    (entry) => entry.displayName !== "None" && (hasGL || !entry.filter.requiresGL),
  );
  return createRandomFilterEntry(pool[Math.floor(Math.random() * pool.length)]);
};

export const readRecentIds = () => {
  try {
    const stored = JSON.parse(localStorage.getItem(RECENTS_KEY) || "[]") as unknown;
    if (!Array.isArray(stored)) return [];
    const names = stored.filter((name): name is string => typeof name === "string");
    return [...new Set(names.map((name) => keptFilter(name)?.id ?? name))]
      .filter((id) => filterById.has(id))
      .slice(0, MAX_RECENTS);
  } catch {
    return [];
  }
};

export const rememberRecentId = (id: string, current: string[]) => {
  const next = [id, ...current.filter((other) => other !== id)].slice(0, MAX_RECENTS);
  try {
    localStorage.setItem(RECENTS_KEY, JSON.stringify(next));
  } catch {
    // Storage can be unavailable in private or embedded browsing contexts.
  }
  return next;
};
