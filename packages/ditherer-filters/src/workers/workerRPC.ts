import type { WorkerFilterRequest, WorkerFilterResult, WorkerResponseMessage } from "./types";

// Per-request timeout. If the worker doesn't post back within this window we
// assume a filter has hung (infinite loop, pathological algorithm, readback
// deadlock) and terminate the worker. A fresh one spins up on the next call.
// The UI keeps the previous frame instead of locking up the tab.
const WORKER_TIMEOUT_MS = 5000;
// Until its first answer, a worker is also loading its code. On a busy computer or a slow
// connection that takes longer, and starting over would only take longer still.
const WORKER_START_MS = 30000;

type Pending = {
  resolve: (value: WorkerFilterResult) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout> | null;
};

export type FilterWorker = {
  run: (payload: WorkerFilterRequest, transfer?: Transferable[]) => Promise<WorkerFilterResult>;
  /** Starts the worker ahead of its first run. */
  warm: () => void;
  dispose: () => void;
};

/** A worker of its own, so that slow work in one does not hold up another. */
export const createFilterWorker = (timeoutMs = WORKER_TIMEOUT_MS): FilterWorker => {
  let worker: Worker | null = null;
  let nextId = 0;
  let hasAnswered = false;
  const pending = new Map<number, Pending>();

  const rejectAll = (reason: Error): void => {
    for (const [, p] of pending) {
      if (p.timer != null) clearTimeout(p.timer);
      p.reject(reason);
    }
    pending.clear();
  };

  const resetWorker = (reason: Error): void => {
    if (worker) {
      worker.onmessage = null;
      worker.onerror = null;
      try {
        worker.terminate();
      } catch {
        /* ignore */
      }
      worker = null;
    }
    hasAnswered = false;
    rejectAll(reason);
  };

  const getWorker = (): Worker => {
    if (!worker) {
      worker = new Worker(new URL("./filterWorker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (e: MessageEvent<WorkerResponseMessage>) => {
        const { id } = e.data;
        hasAnswered = true;
        const p = pending.get(id);
        if (!p) return;
        pending.delete(id);
        if (p.timer != null) clearTimeout(p.timer);
        if ("error" in e.data) {
          p.reject(new Error(e.data.error));
        } else {
          p.resolve(e.data.result);
        }
      };
      worker.onerror = (e) => {
        console.error("Filter worker error:", e);
        resetWorker(new Error("Worker crashed"));
      };
    }
    return worker;
  };

  const run = (
    payload: WorkerFilterRequest,
    transfer: Transferable[] = [],
  ): Promise<WorkerFilterResult> => {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const entry: Pending = { resolve, reject, timer: null };
      pending.set(id, entry);
      // Start the timer before postMessage so a fast-track OOM in the worker
      // that never reaches `onerror` still gets caught.
      const limit = hasAnswered ? timeoutMs : Math.max(timeoutMs, WORKER_START_MS);
      entry.timer = setTimeout(() => {
        if (!pending.has(id)) return;
        console.warn(`[worker] rpc id=${id} timed out after ${limit}ms — terminating`);
        resetWorker(new Error(`Worker timeout after ${limit}ms`));
      }, limit);
      try {
        getWorker().postMessage({ id, ...payload }, transfer);
      } catch (err) {
        if (entry.timer != null) clearTimeout(entry.timer);
        pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  };

  const dispose = (): void => {
    resetWorker(new Error("Filter worker disposed"));
  };

  return { run, warm: () => void getWorker(), dispose };
};

const mainFilterWorker = createFilterWorker();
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
