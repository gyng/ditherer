import { deviceGeneration, gpuDeadline, gpuUnavailable } from "./device";
import { explain, type GPUAttempt } from "../workers/timing";
import type { WebGPUReason, WorkerFilterResult as Result } from "../workers/types";

export type DeferTrial = ((trial: () => Promise<void>) => void) & {
  busy?: () => boolean;
};
type Cost = {
  reference: number[];
  trial: { elapsed: number; overlap: number }[];
  drawing: number;
  confirm?: number[];
  /** A rejected comparison keeps the reason under the same workload key. */
  use?: true | WebGPUReason;
  baseline: number;
  slow: number;
  samples?: number[][];
  heaviest?: number;
  review?: { original: number; candidate?: number };
  misses?: number;
};
// Calibrate repeated workloads only. Discard the cold sample from each backend.
// Device-specific by construction. Never persist a choice across driver changes.
const costs = new Map<string, Cost>();
const median = (a: number[]) => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)];

function reviewReference(cost: Cost, review: NonNullable<Cost["review"]>) {
  cost.review = review;
  cost.slow = 0;
  cost.reference.length = 0;
  delete cost.samples;
  delete cost.use;
}

function referenceTime(cost: Cost) {
  // A background comparison can slow the next reference draw. Cap the
  // median of five warm samples close to the second-fastest one, so one
  // unusually fast frame is harmless and a run of stalls cannot win a trial.
  const times = cost.reference.slice(1).sort((a, b) => a - b);
  return Math.min(times[times.length >> 1], times[1] * 1.1);
}

// A single submission only has a total, not individual GPU timings. Keep
// the total intact for the audience's overrun limit. If the group is slow,
// adjust the step that cost most on the reference path rather than simply
// blaming whichever happened to be first.
function rememberSteps(cost: Cost, ref: Result) {
  if (cost.reference.length <= 1 || ref.stepTimes.length < 2) return;
  const samples = (cost.samples ??= ref.stepTimes.map(() => []));
  if (ref.stepTimes.length !== samples.length) return;
  ref.stepTimes.forEach(({ ms }, i) => samples[i].push(ms));
  if (cost.reference.length === 4 || cost.reference.length === 6) {
    const times = samples.map(median);
    cost.heaviest = times.indexOf(Math.max(...times));
  }
}

export function budgetGroup(key: string, result: Result) {
  const first = result.stepTimes[0];
  if (!first || result.stepTimes.length < 2 || result.stepTimes.some((s, i) => i > 0 && s.ms !== 0))
    return;
  first.groupSize = result.stepTimes.length;
  const index = costs.get(key)?.heaviest;
  if (!index || !result.stepTimes[index] || !Number.isFinite(first.ms)) return;
  first.budgetMs = 0;
  result.stepTimes[index].budgetMs = first.ms;
}

export const selection = (key: string) => {
  const use = costs.get(key)?.use;
  return use === undefined ? undefined : use === true;
};

export const rejection = (key: string) => {
  const use = costs.get(key)?.use;
  return use === true ? undefined : use;
};

// Leave time to replay the same frame before the worker inactivity limit.
// Live has a one-second watchdog. Slow edits and cold packed draws can take longer.
export function timedFrame(key: string, draw: () => Promise<Result | null>) {
  const cost = costs.get(key);
  const ms = cost?.baseline ? Math.max(500, Math.min(3000, 8 * cost.baseline)) : 3000;
  return gpuDeadline(draw, ms).catch(() => null);
}

export async function selectRenderer({
  key,
  run,
  draw,
  confirmed,
  sample,
  valid,
  transition,
  sharedMs,
  defer,
}: {
  key: string;
  run: (trial?: boolean) => Promise<Result>;
  draw: (trial: boolean, attempt: GPUAttempt) => Promise<Result | null>;
  confirmed: (result: Result) => Result;
  sample: (calibrated?: boolean) => true | "transparent" | "detail";
  valid: (candidate: Result, ref: Result) => boolean;
  transition: () => Promise<boolean>;
  sharedMs?: () => number;
  defer?: DeferTrial | undefined;
}) {
  if (!key) return explain(await run(), "settings");
  const generation = deviceGeneration;
  let cost = costs.get(key);
  if (!cost) {
    if (costs.size >= 128) costs.delete(costs.keys().next().value!);
    cost = { reference: [], trial: [], drawing: 0, slow: 0, baseline: 0 };
    costs.set(key, cost);
  }
  if (typeof cost.use === "string") return explain(await run(), cost.use);
  const attempt: GPUAttempt = {};
  const failed = () => gpuUnavailable ?? attempt.reason ?? "failed";
  if (cost.use === true || cost.confirm) {
    const start = performance.now();
    const result = await timedFrame(key, () => draw(false, attempt));
    if (generation !== deviceGeneration)
      return result ?? explain(await run(), gpuUnavailable ?? "device");
    if (!result) {
      // A scene cut can repeatedly trip a precision guard after calibration.
      // Stop paying for a second renderer. Transparent frames don't count,
      // and a replacement device has a different key.
      const input = sample(true);
      if (input === true) {
        cost.misses = (cost.misses ?? 0) + 1;
        if (cost.misses >= 3) cost.use = failed();
      }
      return explain(await run(), input === true ? failed() : input);
    }
    cost.misses = 0;
    const elapsed = performance.now() - start;
    budgetGroup(key, result);
    const baseline = cost.baseline;
    if (!cost.confirm) {
      // A scene change or a busy device can reverse a clear calibration win.
      // Ignore isolated spikes. Re-time the reference on ordinary frames so
      // a slowdown affecting both backends cannot force a permanent fallback.
      // Let each fast frame cancel one slow sample. Jitter cannot mask
      // sustained losses, and a lone slow frame costs no extra draws.
      cost.slow = Math.max(0, cost.slow + (elapsed > 1.05 * baseline + 0.1 ? 1 : -1));
      if (cost.slow >= 5) {
        reviewReference(cost, { original: baseline });
        return explain(result, "checking");
      }
      return explain(confirmed(result), "faster");
    }
    // Confirm close, noisy or overlapping trials on ordinary frames.
    // Pixel checks already passed. Each frame is rendered only once.
    cost.confirm.push(elapsed);
    if (elapsed > 2 * baseline || cost.confirm.length >= 3) {
      const candidate = cost.confirm.length >= 3 ? median(cost.confirm) : Infinity;
      delete cost.confirm;
      const faster = candidate < 0.95 * baseline;
      if (faster && cost.review && candidate >= 0.95 * cost.review.original) {
        // The win depends on the reference also slowing down. Check it
        // once more in case contention cleared while drawing these frames.
        reviewReference(cost, { ...cost.review, candidate });
      } else {
        // A recovered winner still beats the old baseline. Don't let a
        // temporary reference stall hide a future slowdown.
        if (faster && cost.review) cost.baseline = Math.min(baseline, cost.review.original);
        cost.use = faster || "speed";
        delete cost.review;
      }
    }
    return explain(result, "checking");
  }
  // Alpha is a property of a frame, not a workload. A transparent title
  // card must not permanently disqualify the following opaque video.
  const input = sample();
  if (input !== true) return explain(await run(), input);
  const start = performance.now();
  // A busy worker cannot enqueue another comparison. Avoid copying the
  // original EMA or capturing a full vector raster for an unused trial.
  const busy = defer?.busy?.();
  const ref = await run(!busy && cost.review === undefined && cost.reference.length >= 2);
  if (generation !== deviceGeneration) return explain(ref, gpuUnavailable ?? "device");
  const duration = performance.now() - start;
  cost.drawing += duration;
  if (cost.reference.length < 6) {
    cost.reference.push(duration);
    rememberSteps(cost, ref);
  }
  if (cost.review !== undefined) {
    // Ignore the first draw after switching back, then take a warm median.
    if (cost.reference.length >= 4) {
      cost.baseline = referenceTime(cost);
      // Reuse the ordinary frame confirmation above. The five frames
      // that triggered this review can be stale by now.
      if (cost.review.candidate === undefined) cost.confirm = [];
      else {
        cost.use = cost.review.candidate < 0.95 * cost.baseline || "speed";
        delete cost.review;
      }
    }
    return explain(ref, "checking");
  }
  // Collect baseline samples on distinct frames. Rare stills never pay for compilation.
  if (cost.reference.length < 3) return explain(ref, "sampling");
  if (defer) for (const step of ref.stepTimes) step.calibrating = true;
  if (busy) return explain(ref, "checking");
  const check = async () => {
    if (generation !== deviceGeneration) return;
    const drawing = cost.drawing;
    const before = performance.now();
    const candidate = await draw(true, attempt).catch(() => null);
    // A trial can reuse a seeded raster from the reference draw. Count
    // its creation too, since an accepted frame will do that work itself.
    const elapsed = performance.now() - before + (sharedMs?.() ?? 0);
    if (generation !== deviceGeneration) return;
    if (!candidate || !valid(candidate, ref)) {
      cost.use = candidate ? "quality" : failed();
      return;
    }
    // Busy workers can skip samples. Count completed trials separately
    // from the frames shown, discarding the first GPU timing even then.
    cost.trial.push({ elapsed, overlap: cost.drawing - drawing });
    if (cost.trial.length < 4) return;
    const warm = cost.trial.slice(1);
    const baseline = referenceTime(cost);
    cost.baseline = baseline;
    const limit = 0.95 * baseline;
    // A draw on this worker can delay the GPU completion callback. Allow
    // up to one frame of overlap to justify a live check, never to win it.
    const possible = median(
      warm.map(({ elapsed, overlap }) => elapsed - Math.min(overlap, baseline)),
    );
    const safe = possible < limit && (await transition().catch(() => false));
    if (generation !== deviceGeneration) return;
    if (!safe) {
      cost.use = possible < limit ? "quality" : "speed";
    } else if (
      warm.every((t) => t.elapsed < limit) &&
      median(warm.map((t) => t.elapsed)) < 0.8 * baseline
    )
      cost.use = true;
    else cost.confirm = [];
  };
  if (defer) {
    // The reply has already reached the editor. Bound the worker's one
    // background slot even if the driver never completes this comparison.
    defer(async () => {
      await gpuDeadline(check, 5000);
    });
  } else await gpuDeadline(check, 3000);
  return explain(ref, rejection(key) ?? "checking");
}
