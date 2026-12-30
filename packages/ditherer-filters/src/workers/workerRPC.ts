import { launchWorker } from "./launchWorker.js";
import { filterCode, codeAllowed } from "../utils/codePolicy";
import type { WorkerFilterRequest, WorkerFilterResult, WorkerResponseMessage } from "./types";

// Inactivity timeout. If the worker doesn't post back within this window we
// assume a filter has hung (infinite loop, pathological algorithm, readback
// deadlock) and terminate the worker. A fresh one spins up on the next call.
// The UI keeps the previous frame instead of locking up the tab.
const WORKER_TIMEOUT_MS = 5000;
// Until its first answer, a worker is also loading its code. On a busy computer or a slow
// connection that takes longer, and starting over would only take longer still.
const WORKER_START_MS = 30000;
// Loading the module warms neither the graphics driver nor the filter programs.
// Bound input setup separately so a dropped message is still detected promptly.
const FIRST_INPUT_MS = 5000;
const FIRST_STEP_MS = 10000;

type Pending = {
  step?: number;
  progress: (step: number | null | undefined) => void;
  resolve: (value: WorkerFilterResult) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout> | null;
};

export type FilterWorker = {
  run: (payload: WorkerFilterRequest, transfer?: Transferable[]) => Promise<WorkerFilterResult>;
  /** Starts the worker ahead of its first run. */
  warm: (options?: { confirm: boolean; shader?: string }) => void;
  readonly starting: boolean;
  dispose: () => void;
};

/** A worker of its own, so that slow work in one does not hold up another. */
export const createFilterWorker = (
  timeoutMs = WORKER_TIMEOUT_MS,
  startMs = WORKER_START_MS,
): FilterWorker => {
  let worker: Worker | null = null;
  let nextId = 0;
  let hasAnswered = false;
  // Keep only the last completed layout. Live knobs and clock values change
  // every frame and must never keep renewing the cold allowance.
  let drawn: { id: string; name: string; source?: string | undefined }[] = [];
  let confirmStartup = false;
  let lostAt: number | undefined;
  const pending = new Map<number, Pending>();

  const rejectAll = (reason: Error): void => {
    for (const [, p] of pending) {
      if (p.timer != null) clearTimeout(p.timer);
      p.reject(
        reason.name === "WorkerFailure"
          ? Object.assign(new Error(reason.message), {
              name: reason.name,
              step: p.step,
              startup: !hasAnswered,
            })
          : reason,
      );
    }
    pending.clear();
  };

  const resetWorker = (reason: Error): void => {
    if (worker) {
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      try {
        worker.terminate();
      } catch {
        /* ignore */
      }
      worker = null;
    }
    rejectAll(reason);
    hasAnswered = false;
    drawn = [];
    lostAt = undefined;
  };

  const getWorker = (): Worker => {
    if (!worker) {
      worker = launchWorker();
      const owner = worker;
      worker.onmessage = (e: MessageEvent<WorkerResponseMessage | { ready: true }>) => {
        if ("ready" in e.data) {
          if (owner !== worker) return;
          // End script loading grace. The first draw is still cold.
          hasAnswered = true;
          for (const entry of pending.values()) entry.progress(undefined);
          return;
        }
        const { id } = e.data;
        // A queued reply can outlive its source worker. Release any frame
        // that no longer belongs to an active request.
        const p = owner === worker ? pending.get(id) : undefined;
        if (!p) {
          if ("result" in e.data) e.data.result.bitmap?.close();
          return;
        }
        hasAnswered = true;
        if ("waiting" in e.data) {
          p.progress(null);
          return;
        }
        if ("step" in e.data) {
          p.progress(e.data.step);
          return;
        }
        pending.delete(id);
        if (p.timer != null) clearTimeout(p.timer);
        if ("error" in e.data) {
          p.reject(new Error(e.data.error));
          if (e.data.error === "Graphics context interrupted") {
            lostAt ??= performance.now();
            if (performance.now() - lostAt >= 3000) resetWorker(new Error(e.data.error));
          }
        } else {
          lostAt = undefined;
          p.resolve(e.data.result);
        }
      };
      worker.onmessageerror = () => {
        if (owner === worker)
          resetWorker(
            Object.assign(new Error("Unreadable worker reply"), { name: "WorkerFailure" }),
          );
      };
      worker.onerror = (e) => {
        if (owner !== worker) return;
        e.preventDefault?.();
        console.error("Filter worker error:", e);
        resetWorker(Object.assign(new Error("Worker crashed"), { name: "WorkerFailure" }));
      };
      if (confirmStartup) worker.postMessage({ warm: true });
    }
    return worker;
  };

  const run = (
    payload: WorkerFilterRequest,
    transfer: Transferable[] = [],
  ): Promise<WorkerFilterResult> => {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const changed =
        payload.chain.length !== drawn.length ||
        payload.chain.some(
          (step, i) =>
            step.id !== drawn[i].id ||
            step.filterName !== drawn[i].name ||
            filterCode(step.filterName, step.options)?.text !== drawn[i].source,
        );
      const cold = changed || payload.firstFrame;
      const inputLimit = cold ? Math.max(timeoutMs, FIRST_INPUT_MS) : timeoutMs;
      const stepLimit = cold ? Math.max(timeoutMs, FIRST_STEP_MS) : timeoutMs;
      const entry: Pending = {
        resolve(result) {
          if (changed)
            drawn = payload.chain.map((step) => ({
              id: step.id,
              name: step.filterName,
              source: filterCode(step.filterName, step.options)?.text,
            }));
          resolve(result);
        },
        reject,
        timer: null,
        progress(step) {
          if (step == null) delete entry.step;
          else entry.step = step;
          if (entry.timer != null) clearTimeout(entry.timer);
          arm(
            step === null || payload.retry
              ? Math.max(timeoutMs, startMs)
              : step === undefined
                ? inputLimit
                : stepLimit,
          );
        },
      };
      pending.set(id, entry);
      // Start the timer before postMessage so a fast-track OOM in the worker
      // that never reaches `onerror` still gets caught.
      const arm = (limit: number) => {
        entry.timer = setTimeout(() => {
          if (!pending.has(id)) return;
          const phase =
            entry.step === undefined
              ? hasAnswered
                ? "input"
                : "script"
              : (payload.chain[entry.step]?.displayName ?? "step " + entry.step);
          console.warn(`[worker] rpc id=${id} timed out after ${limit}ms — terminating (${phase})`);
          resetWorker(
            Object.assign(new Error(`Worker timeout after ${limit}ms`), { name: "WorkerFailure" }),
          );
        }, limit);
      };
      arm(hasAnswered ? inputLimit : Math.max(timeoutMs, startMs));
      try {
        const grants = payload.chain.flatMap((entry) => {
          const code = filterCode(entry.filterName, entry.options);
          return code?.kind === "Program" && codeAllowed(code) ? [code] : [];
        });
        getWorker().postMessage({ id, ...payload, grants }, transfer);
      } catch (err) {
        if (entry.timer != null) clearTimeout(entry.timer);
        pending.delete(id);
        const error = err instanceof Error ? err : new Error(String(err));
        reject(
          worker
            ? error
            : Object.assign(new Error(error.message), { name: "WorkerFailure", startup: true }),
        );
      }
    });
  };

  const dispose = (): void => {
    resetWorker(new Error("Filter worker disposed"));
  };

  return {
    run,
    warm(options) {
      if (options?.shader) {
        worker?.postMessage({ warm: true, shader: options.shader });
        return;
      }
      confirmStartup = options?.confirm ?? false;
      getWorker();
    },
    get starting() {
      return !!worker && !hasAnswered;
    },
    dispose,
  };
};

const mainFilterWorker = createFilterWorker();
export const warmShader = (shader: string) => mainFilterWorker.warm({ confirm: false, shader });
export const workerRPC = mainFilterWorker.run;
export const disposeFilterWorker = mainFilterWorker.dispose;

export const USE_WORKER = typeof OffscreenCanvas !== "undefined";

// Pre-warm the worker so the first filter call doesn't pay startup cost
if (USE_WORKER) {
  try {
    mainFilterWorker.warm();
  } catch {
    /* ignore */
  }
}
