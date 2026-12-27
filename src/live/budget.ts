// One expensive compile or a single busy frame isn't a reason to drop a look.
export const filterBudgetMs = 1000 / 30;
const overLimit = 3;
export type Load = { over: number; delay: number; retry: number; ms: number };
export const bypass = (load: Load | undefined, now: number) => !!load && now < load.retry;
export function measure(previous: Load | undefined, ms: number, now: number): Load {
  const over = ms > filterBudgetMs ? (previous?.over ?? 0) + 1 : 0;
  const delay =
    over >= overLimit || !Number.isFinite(ms) ? Math.min(16000, (previous?.delay || 1000) * 2) : 0;
  return { ms, over: delay ? overLimit : over, delay, retry: delay ? now + delay : 0 };
}

// The first frame can compile every shader in the look. Give each step
// the normal consecutive-overrun test on the following private frames.
export function trialBudget(samples: readonly (readonly { ms: number }[])[]) {
  const measured = samples.slice(1);
  const loads: Load[] = [];
  for (const frame of measured) {
    for (const [i, step] of frame.entries()) {
      const load = measure(loads[i], step.ms, 0);
      if (load.delay) return "slow";
      loads[i] = load;
    }
  }
  // Once no step is on a streak there is nothing left to confirm.
  // Bound the work even when different steps spike on alternate frames.
  return measured.length >= overLimit || (measured.length > 0 && loads.every((l) => !l.over))
    ? "ready"
    : "testing";
}

// Both costs include readback. If the foreground alone consumes the entire
// frame, hold the private picture until headroom returns.
export function waitingInterval(live: number, waiting: number) {
  const spare = filterBudgetMs - live;
  if (spare <= 0) return Infinity;
  return waiting <= spare ? 0 : filterBudgetMs * Math.ceil(waiting / spare);
}
