import type { StepTime } from "reducers/filters";
import { budgetTime } from "utils/frameTiming";

// One expensive compile or a single busy frame isn't a reason to drop a look.
export const filterBudgetMs = 1000 / 30;
const overLimit = 3;
export type Load = { over: number; delay: number; retry: number; ms: number };
export const bypass = (load: Load | undefined, now: number) => !!load && now < load.retry;
export function measure(
  previous: Load | undefined,
  ms: number,
  now: number,
  calibrating = false,
): Load {
  const over = ms > filterBudgetMs ? (previous?.over ?? 0) + 1 : 0;
  // A bypass can begin on the very first renderer comparison. Leave the
  // step off air, but give the worker four chances to finish comparing
  // ordinary frames before the normal 2, 4, 8, 16 second backoff.
  const recheck = 500;
  if (
    calibrating &&
    ms < 2 * filterBudgetMs &&
    over >= overLimit &&
    over < overLimit + 4 &&
    (previous?.delay ?? 0) <= recheck
  )
    return { ms, over, delay: recheck, retry: now + recheck };
  const delay =
    over >= overLimit || !Number.isFinite(ms)
      ? Math.min(16000, Math.max(2000, (previous?.delay ?? 0) * 2))
      : 0;
  return { ms, over: delay ? overLimit : over, delay, retry: delay ? now + delay : 0 };
}

// The first frame can compile every shader in the look. Give each step
// the normal consecutive-overrun test on the following private frames.
export function trialBudget(
  samples: readonly (readonly Pick<StepTime, "ms" | "budgetMs" | "calibrating">[])[],
) {
  const measured = samples.slice(1);
  const loads: Load[] = [];
  let elapsed = 0;
  for (const [n, frame] of measured.entries()) {
    elapsed += frame.reduce((sum, step) => sum + step.ms, 0);
    for (const [i, step] of frame.entries()) {
      const ms = budgetTime(step);
      const load = measure(loads[i], ms, 0);
      // Off-air only. A renderer trial may finish on the next few private
      // frames. Never wait for a hung or severely overloaded step.
      if (load.delay && !(step.calibrating && ms < 2 * filterBudgetMs && n < 7 && elapsed < 250))
        return "slow";
      loads[i] = load;
    }
    loads.length = frame.length;
  }
  if (loads.some((load) => load.delay)) return "testing";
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
