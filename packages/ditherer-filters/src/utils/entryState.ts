import { chainSlot } from "./simulation";

// No chain has as many entries, so what was not used for so many calls is gone.
const IDLE_CALLS = 32;

/**
 * What a filter remembers from frame to frame, apart for each place in the chain, as
 * the same filter can be in it twice. The memory of a place that is no longer used,
 * because its entry was removed or moved, goes through `release`.
 */
export const createEntryState = <T>(
  create: () => T,
  release?: (state: T, slot: number) => void,
): ((options: object) => T) => {
  const states = new Map<number, { state: T; used: number }>();
  let calls = 0;
  return (options) => {
    const slot = chainSlot(options);
    calls += 1;
    const own = states.get(slot) ?? { state: create(), used: calls };
    own.used = calls;
    states.set(slot, own);
    for (const [other, { state, used }] of states) {
      if (calls - used <= IDLE_CALLS) continue;
      states.delete(other);
      release?.(state, other);
    }
    return own.state;
  };
};
