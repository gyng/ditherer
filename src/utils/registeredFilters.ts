import { filterIndex, type FilterDefinition } from "@gyng/ditherer-filters";

export const resolveRegisteredFilter = (name: unknown): FilterDefinition | undefined =>
  typeof name === "string" && Object.prototype.hasOwnProperty.call(filterIndex, name)
    ? filterIndex[name]
    : undefined;
