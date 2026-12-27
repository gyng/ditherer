import { resetWithGL } from "../gl/lifetime";
import { chainSlot } from "./simulation";

// No chain has as many entries, so what was not used for so many calls is gone.
const IDLE_CALLS = 32;
// Other chains, such as previews, run in between.
const IDLE_RUNS = 240;
let runs = 0;
const sweeps: ((reset?: boolean) => void)[] = [];

/** Lets go of what filters remember that are in no chain any more. For after each run of one. */
export const releaseIdleEntries = () => {
  runs += 1;
  if (runs % 60 === 0) for (const sweep of sweeps) sweep();
};

/**
 * What a filter remembers from frame to frame, apart for each place in the chain, as
 * the same filter can be in it twice. The memory of a place that is no longer used,
 * because its entry was removed or moved, goes through `release`.
 */
export const createEntryState = <T>(
  create: () => T,
  release?: (state: T, slot: number) => void,
): ((options: object) => T) => {
  const states = new Map<number, { state: T; used: number; run: number }>();
  let calls = 0;
  sweeps.push((reset) => {
    if (reset) {
      states.clear();
      return;
    }
    for (const [slot, { state, run }] of states) {
      if (runs - run <= IDLE_RUNS) continue;
      states.delete(slot);
      release?.(state, slot);
    }
  });
  return (options) => {
    const slot = chainSlot(options);
    calls += 1;
    const own = states.get(slot) ?? { state: create(), used: calls, run: runs };
    own.used = calls;
    own.run = runs;
    states.set(slot, own);
    for (const [other, { state, used }] of states) {
      if (calls - used <= IDLE_CALLS) continue;
      states.delete(other);
      release?.(state, other);
    }
    return own.state;
  };
};

resetWithGL(() => {
  for (const sweep of sweeps) sweep(true);
});
