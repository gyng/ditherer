import { useSyncExternalStore } from "react";
import type { ChainEntry } from "reducers/filters";

/** Filters to paste. A branch goes beside others, and what was a chain goes in as it is. */
export type CopiedFilters = { entries: readonly ChainEntry[]; isBranch: boolean; label: string };

let copied: CopiedFilters | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/**
 * Stays while the page does, so filters can go from one picture to another. The clipboard of the
 * device has the picture instead.
 */
export const filterClipboard = {
  read: () => copied,
  use: () => useSyncExternalStore(subscribe, filterClipboard.read),
  copy: (next: CopiedFilters | null) => {
    copied = next;
    for (const listener of listeners) listener();
  },
};
