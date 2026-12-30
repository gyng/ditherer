import type { WebGPUReason, WorkerFilterResult } from "./types";

/** Draw-local, so a late trial cannot change a different frame's explanation. */
export type GPUAttempt = {
  reason?: WebGPUReason;
  /** Keep validation outside timed rendering and off the steady-state path. */
  validate?: (check: () => boolean) => void;
};

export function explain(result: WorkerFilterResult, reason: WebGPUReason) {
  for (const step of result.stepTimes) step.webgpuReason = reason;
  return result;
}
