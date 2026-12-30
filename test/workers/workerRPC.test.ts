// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerFilterRequest, WorkerFilterResult, WorkerResponseMessage } from "workers/types";

type Reply = WorkerResponseMessage | { ready: true };

class FakeWorker {
  static instances: FakeWorker[] = [];

  onmessage: ((event: MessageEvent<Reply>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();

  constructor() {
    FakeWorker.instances.push(this);
  }

  respond(data: Reply) {
    this.onmessage?.({ data } as MessageEvent<Reply>);
  }

  crash(message = "boom") {
    this.onerror?.({ message } as ErrorEvent);
  }
}

const request = {
  imageData: new ArrayBuffer(4),
  width: 1,
  height: 1,
  chain: [],
  frameIndex: 0,
  isAnimating: false,
  linearize: false,
  wasmAcceleration: false,
  webglAcceleration: false,
  convertGrayscale: false,
  prevOutputs: {},
  prevInputs: {},
  emaMaps: {},
  degaussFrame: -2147483648,
} satisfies WorkerFilterRequest;

const result = {
  imageData: new ArrayBuffer(4),
  prevOutputs: {},
  prevInputs: {},
  emaMaps: {},
  stepTimes: [],
} satisfies WorkerFilterResult;

const loadRPC = async () => {
  vi.stubGlobal("Worker", FakeWorker);
  vi.stubGlobal("OffscreenCanvas", undefined);
  vi.resetModules();
  return import("workers/workerRPC");
};

beforeEach(() => {
  FakeWorker.instances = [];
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("workerRPC lifecycle", () => {
  it("correlates successful replies and transfers ownership exactly once", async () => {
    const { workerRPC, USE_WORKER } = await loadRPC();
    const transferable = new ArrayBuffer(8);

    const response = workerRPC(request, [transferable]);
    const worker = FakeWorker.instances[0];

    expect(USE_WORKER).toBe(false);
    expect(worker.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ id: 0, width: 1, height: 1 }),
      [transferable],
    );

    worker.respond({ id: 999, result });
    worker.respond({ id: 0, result });
    await expect(response).resolves.toBe(result);

    // A duplicate response is ignored after the pending entry is removed.
    worker.respond({ id: 0, result });
    expect(worker.terminate).not.toHaveBeenCalled();
  });

  it("turns worker error replies into rejected Errors without killing the worker", async () => {
    const { workerRPC } = await loadRPC();
    const response = workerRPC(request);
    const worker = FakeWorker.instances[0];

    worker.respond({ id: 0, error: "filter exploded" });

    await expect(response).rejects.toThrow("filter exploded");
    expect(worker.terminate).not.toHaveBeenCalled();
  });

  it("rejects every pending call on a crash and creates a fresh worker next time", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { workerRPC } = await loadRPC();
    const first = workerRPC(request);
    const second = workerRPC(request);
    const firstWorker = FakeWorker.instances[0];
    const firstRejected = expect(first).rejects.toThrow("Worker crashed");
    const secondRejected = expect(second).rejects.toThrow("Worker crashed");

    firstWorker.crash();

    await firstRejected;
    await secondRejected;
    expect(firstWorker.terminate).toHaveBeenCalledOnce();
    expect(consoleError).toHaveBeenCalled();

    const recovered = workerRPC(request);
    const replacement = FakeWorker.instances[1];
    replacement.respond({ id: 2, result });
    await expect(recovered).resolves.toBe(result);
  });

  it("times out a hung worker, rejects all in-flight calls, and recovers", async () => {
    vi.useFakeTimers();
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { workerRPC } = await loadRPC();
    // While its code still loads, a worker is given longer.
    const starting = workerRPC(request);
    await vi.advanceTimersByTimeAsync(20000);
    FakeWorker.instances[0].respond({ id: 0, result });
    await expect(starting).resolves.toBe(result);

    const first = workerRPC(request);
    const second = workerRPC(request);
    const firstRejected = expect(first).rejects.toThrow("Worker timeout after 5000ms");
    const secondRejected = expect(second).rejects.toThrow("Worker timeout after 5000ms");

    await vi.advanceTimersByTimeAsync(5000);

    await firstRejected;
    await secondRejected;
    expect(FakeWorker.instances[0].terminate).toHaveBeenCalledOnce();
    expect(consoleWarn).toHaveBeenCalledWith(expect.stringContaining("rpc id=1 timed out"));

    const recovered = workerRPC(request);
    FakeWorker.instances[1].respond({ id: 3, result });
    await expect(recovered).resolves.toBe(result);
  });

  it("rejects synchronous postMessage failures without poisoning later calls", async () => {
    const { workerRPC } = await loadRPC();
    const firstWorker = (() => {
      const pending = workerRPC(request);
      const instance = FakeWorker.instances[0];
      instance.respond({ id: 0, result });
      return { pending, instance };
    })();
    await firstWorker.pending;

    firstWorker.instance.postMessage.mockImplementationOnce(() => {
      throw "clone failed";
    });
    await expect(workerRPC(request)).rejects.toThrow("clone failed");

    const recovered = workerRPC(request);
    firstWorker.instance.respond({ id: 2, result });
    await expect(recovered).resolves.toBe(result);
  });

  it("terminates the active realm, rejects pending work, and recreates on demand", async () => {
    const { disposeFilterWorker, workerRPC } = await loadRPC();
    const pending = workerRPC(request);
    const firstWorker = FakeWorker.instances[0];
    const rejected = expect(pending).rejects.toThrow("Filter worker disposed");

    disposeFilterWorker();

    await rejected;
    expect(firstWorker.terminate).toHaveBeenCalledOnce();

    const recovered = workerRPC(request);
    const replacement = FakeWorker.instances[1];
    expect(replacement).not.toBe(firstWorker);
    replacement.respond({ id: 1, result });
    await expect(recovered).resolves.toBe(result);
  });
});

it("ignores queued errors from a worker that was already replaced", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { workerRPC, disposeFilterWorker } = await loadRPC();
  const first = workerRPC(request);
  disposeFilterWorker();
  await expect(first).rejects.toThrow("disposed");
  const next = workerRPC(request);
  FakeWorker.instances[0].crash();
  FakeWorker.instances[1].respond({ id: 1, result });
  await expect(next).resolves.toBe(result);
});

it("bounds the cold step and ignores late errors from its worker", async () => {
  vi.useFakeTimers();
  const { createFilterWorker } = await loadRPC();
  const client = createFilterWorker(500);
  const first = client.run({
    ...request,
    monitor: true,
    chain: ["Ordered", "Scanline", "Bloom"].map((name, i) => ({
      id: String(i),
      filterName: name,
      displayName: name,
      options: undefined,
    })),
  });
  const stale = FakeWorker.instances[0].onerror!;
  FakeWorker.instances[0].respond({ id: 0, step: 2 } as never);
  const failed = expect(first).rejects.toMatchObject({ name: "WorkerFailure", step: 2 });
  await vi.advanceTimersByTimeAsync(10000);
  await failed;
  const next = client.run(request);
  stale({} as ErrorEvent);
  FakeWorker.instances[1].respond({ id: 1, result });
  await expect(next).resolves.toBe(result);
  client.dispose();
  expect(vi.getTimerCount()).toBe(0);
});

it("allows a driver reset but replaces a worker that stays without graphics", async () => {
  vi.useFakeTimers();
  const { createFilterWorker } = await loadRPC();
  const client = createFilterWorker();
  for (const id of [0, 1]) {
    const frame = client.run(request);
    FakeWorker.instances[0].respond({ id, error: "Graphics context interrupted" });
    await expect(frame).rejects.toThrow("Graphics context interrupted");
    if (!id) {
      expect(FakeWorker.instances[0].terminate).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(3100);
    }
  }
  expect(FakeWorker.instances[0].terminate).toHaveBeenCalledOnce();
  const next = client.run(request);
  FakeWorker.instances[1].respond({ id: 2, result });
  await expect(next).resolves.toBe(result);
  client.dispose();
  expect(vi.getTimerCount()).toBe(0);
});

it("allows a progressing editor chain to exceed the whole warm worker deadline", async () => {
  vi.useFakeTimers();
  const { workerRPC } = await loadRPC();
  const warm = workerRPC(request);
  const worker = FakeWorker.instances[0];
  worker.respond({ id: 0, result });
  await warm;
  const frame = workerRPC({ ...request, progress: true });
  for (const step of [0, 1, 2]) {
    worker.respond({ id: 1, step });
    await vi.advanceTimersByTimeAsync(4500);
  }
  worker.respond({ id: 1, result });
  await expect(frame).resolves.toBe(result);
  expect(worker.terminate).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it("distinguishes failure to load from a crash in a running filter", async () => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { workerRPC } = await loadRPC();
  const cold = workerRPC({ ...request, progress: true });
  const failed = expect(cold).rejects.toMatchObject({ name: "WorkerFailure", startup: true });
  await vi.advanceTimersByTimeAsync(30000);
  await failed;
  const next = workerRPC({ ...request, progress: true });
  const worker = FakeWorker.instances[1];
  worker.respond({ id: 1, step: 0 });
  worker.crash();
  await expect(next).rejects.toMatchObject({ name: "WorkerFailure", startup: false, step: 0 });
  expect(vi.getTimerCount()).toBe(0);
});

it("waits through a multi-second graphics reset then resumes the step watchdog", async () => {
  vi.useFakeTimers();
  const { workerRPC } = await loadRPC();
  const frame = workerRPC({ ...request, progress: true });
  const worker = FakeWorker.instances[0];
  worker.respond({ id: 0, step: 0 });
  worker.respond({ id: 0, waiting: true });
  await vi.advanceTimersByTimeAsync(9000);
  expect(worker.terminate).not.toHaveBeenCalled();
  worker.respond({ id: 0, step: 0 });
  const failed = expect(frame).rejects.toMatchObject({ name: "WorkerFailure", step: 0 });
  await vi.advanceTimersByTimeAsync(5000);
  await failed;
  expect(vi.getTimerCount()).toBe(0);
});

it("ends startup grace on the warm acknowledgement even if the first live request is lost", async () => {
  vi.useFakeTimers();
  const { createFilterWorker } = await loadRPC();
  const client = createFilterWorker(1000);
  client.warm({ confirm: true });
  const worker = FakeWorker.instances[0];
  const pending = client.run({ ...request, monitor: true, firstFrame: true });
  const failed = expect(pending).rejects.toMatchObject({ startup: false, name: "WorkerFailure" });
  await vi.advanceTimersByTimeAsync(6000);
  expect(worker.terminate).not.toHaveBeenCalled();
  worker.respond({ ready: true });
  await vi.advanceTimersByTimeAsync(4999);
  expect(worker.terminate).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(worker.terminate).toHaveBeenCalledOnce();
  await failed;
});

it("derives worker grants only from the approved filter and exact source", async () => {
  const { workerRPC } = await loadRPC();
  const { allowCode } = await import("../../packages/ditherer-filters/src/utils/codePolicy");
  const grant = { kind: "Program", text: "r = 37;" } as const;
  const send = async (program: string) => {
    const payload = {
      ...request,
      grants: [grant],
      chain: [
        {
          id: "p",
          displayName: "Program",
          filterName: "Program",
          options: { program, approved: true },
        },
      ],
    };
    const resultPromise = workerRPC(payload);
    const worker = FakeWorker.instances[0];
    const [{ id, grants }] = worker.postMessage.mock.lastCall!;
    worker.respond({ id, result });
    await resultPromise;
    return grants;
  };
  expect(await send(grant.text)).toEqual([]);
  allowCode(grant);
  expect(await send(grant.text)).toEqual([grant]);
  expect(await send(grant.text + " g = 83;")).toEqual([]);
});

it.each(["editor", "show"])(
  "times the first render separately on a fresh worker or changed %s chain",
  async (mode) => {
    vi.useFakeTimers();
    const { createFilterWorker } = await loadRPC();
    const limit = mode === "editor" ? 5000 : 1000;
    const client = createFilterWorker(limit);
    const run = (name: string, amount: number) =>
      client.run({
        ...request,
        monitor: mode === "show",
        progress: mode === "editor",
        chain: [{ id: "0", filterName: name, displayName: name, options: { amount } }],
      });
    const cold = async (id: number, name: string) => {
      const frame = run(name, 1);
      const worker = FakeWorker.instances.at(-1)!;
      worker.respond({ id, step: 0 });
      await vi.advanceTimersByTimeAsync(limit + 500);
      expect(worker.terminate).not.toHaveBeenCalled();
      worker.respond({ id, result });
      await frame;
    };
    await cold(0, "Invert");
    await cold(1, "Bloom");
    const hung = expect(run("Bloom", 0.3)).rejects.toMatchObject({
      name: "WorkerFailure",
      step: 0,
    });
    FakeWorker.instances[0].respond({ id: 2, step: 0 });
    await vi.advanceTimersByTimeAsync(limit);
    expect(FakeWorker.instances[0].terminate).toHaveBeenCalledOnce();
    await hung;
    await cold(3, "Bloom");
    client.dispose();
    expect(vi.getTimerCount()).toBe(0);
  },
);

it("closes a queued presentation bitmap when its source worker was replaced", async () => {
  const { createFilterWorker } = await loadRPC();
  const client = createFilterWorker();
  const first = client.run(request);
  const queued = FakeWorker.instances[0].onmessage!;
  client.dispose();
  await expect(first).rejects.toThrow("disposed");
  const next = client.run(request);
  const close = vi.fn();
  const bitmap = { close } as unknown as ImageBitmap;
  queued({ data: { id: 0, result: { ...result, bitmap } } } as MessageEvent<Reply>);
  FakeWorker.instances[1].respond({ id: 1, result });
  await expect(next).resolves.toBe(result);
  expect(close).toHaveBeenCalledOnce();
  client.dispose();
});
