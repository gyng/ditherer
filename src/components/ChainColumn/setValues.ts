import type { FilterOptionValues } from "@gyng/ditherer-filters";
import type { useFilter } from "context/useFilter";
import type { ChainEntry } from "reducers/filters";
import { setKey, withKeys, type Keyframes } from "utils/keyframes";

/** Changes settings from over the picture. Those with keyframes get one at this time. */
export const setValues = (
  actions: ReturnType<typeof useFilter>["actions"],
  { id, keys }: ChainEntry,
  options: FilterOptionValues,
  values: Record<string, number>,
  /** Null over a still or a live source, where keyframes do nothing. */
  time: number | null,
  /** Where the filter is in the chain, if not the selected one. */
  index?: number,
) => {
  if (time === null) keys = undefined;
  let next: Keyframes | null = keys ?? null;
  for (const [name, value] of Object.entries(values)) {
    const own = keys?.[name];
    if (own) next = withKeys(next ?? undefined, name, setKey(own, time ?? 0, value));
    else if (value !== options[name]) actions.setFilterOption(name, value, index);
  }
  if (next !== (keys ?? null)) actions.chainSetKeys(id, next);
};
