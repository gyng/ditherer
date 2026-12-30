export {
  createFilterWorker,
  disposeFilterWorker,
  USE_WORKER,
  warmShader,
  workerRPC,
} from "./workers/workerRPC";
export type {
  WebGPUReason,
  WorkerChainEntry,
  WorkerFilterRequest,
  WorkerFilterResult,
  WorkerPrevOutputFrame,
  WorkerResponseMessage,
  WorkerStepTime,
} from "./workers/types";

/** Exact visible RGBA swatches with counts, or null to use a CPU implementation. */
export async function gpuHistogram(data: Uint8ClampedArray) {
  if (typeof navigator === "undefined" || !navigator.gpu) return null;
  return import("./gpu/histogram").then(({ histogram }) => histogram(data)).catch(() => null);
}
