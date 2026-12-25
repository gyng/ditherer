import { filterIndex, type FilterDefinition } from "@gyng/ditherer-filters";

const hasOwn = Object.prototype.hasOwnProperty;

// Filters that were removed, and the one that does the same.
const REPLACED: Record<string, string> = { "Color Pop": "Color Threshold" };

export const resolveRegisteredFilter = (name: unknown): FilterDefinition | undefined => {
  if (typeof name !== "string") return undefined;
  const known = hasOwn.call(REPLACED, name) ? REPLACED[name]! : name;
  return hasOwn.call(filterIndex, known) ? filterIndex[known] : undefined;
};

const RENAMED: Record<string, Record<string, string>> = {
  "Color Pop": { targetHue: "hueCenter", hueWidth: "hueRange", desaturateOthers: "mute" },
};

/** What an option of a removed filter is called in the one that does the same. */
export const currentOptionName = (filter: string, option: string) =>
  (hasOwn.call(RENAMED, filter) && RENAMED[filter]![option]) || option;
