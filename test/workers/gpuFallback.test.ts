// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import type { WorkerFilterRequest } from "../../packages/ditherer-filters/src/workers/types";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.resetModules();
});

function video(filterName: string): WorkerFilterRequest {
  const width = 128,
    height = 128;
  return {
    width,
    height,
    chain: [{ id: "step", displayName: filterName, filterName, options: {} }],
    imageData: new Uint8Array(width * height * 4).fill(255).buffer,
    frameIndex: 0,
    isAnimating: true,
    hasVideoInput: true,
    stepOutputs: false,
    webgpu: true,
    linearize: false,
    wasmAcceleration: false,
    webglAcceleration: true,
    convertGrayscale: false,
    prevInputs: {},
    prevOutputs: {},
    emaMaps: {},
    degaussFrame: -2147483648,
  };
}

async function playback(req: WorkerFilterRequest, reason?: string) {
  const { render } = await import("../../packages/ditherer-filters/src/gpu/route");
  const trials: (() => Promise<void>)[] = [];
  for (let i = 0; i < 3; i++) {
    const frame = await render(
      req,
      async () => ({
        width: req.width,
        height: req.height,
        imageData: req.imageData,
        prevInputs: {},
        prevOutputs: {},
        emaMaps: {},
        stepTimes: [{ name: req.chain[0].displayName, ms: 5 }],
      }),
      undefined,
      (check) => trials.push(check),
    );
    expect(frame.imageData).toBe(req.imageData);
    if (reason) expect(frame.stepTimes[0].webgpuReason).toBe(reason);
  }
  return trials;
}

it.each(["missing", "denied"])(
  "stops offering probes and bitmaps when WebGPU access is %s",
  async (mode) => {
    const requestAdapter = vi.fn(async () => {
      if (mode === "missing") return null;
      throw new Error("access denied");
    });
    vi.stubGlobal("navigator", { gpu: { requestAdapter } });
    const [check] = await playback(video("Vignette"));
    await check();
    expect(requestAdapter).toHaveBeenCalledOnce();
    expect(await playback(video("Bloom"), "adapter")).toHaveLength(0);
    const { canPresent } = await import("../../packages/ditherer-filters/src/gpu/route");
    expect(canPresent(video("Invert"))).toBe(false);
  },
);

it("distinguishes a device request failure after a suitable adapter was found", async () => {
  const requestDevice = vi.fn().mockRejectedValue(new Error("device unavailable"));
  vi.stubGlobal("navigator", { gpu: { requestAdapter: async () => ({ requestDevice }) } });
  const [check] = await playback(video("Vignette"));
  await check();
  expect(await playback(video("Bloom"), "device")).toHaveLength(0);
  expect(requestDevice).toHaveBeenCalledOnce();
});

it("keeps expensive motion searches off software adapters without losing later trials", async () => {
  const createShaderModule = vi.fn(() => {
    throw Error("unexpected motion shader");
  });
  const gpu = {
    lost: new Promise(() => {}),
    limits: { maxStorageBufferBindingSize: 1 << 27, maxComputeWorkgroupsPerDimension: 65535 },
    createShaderModule,
  };
  const requestAdapter = vi.fn(async () => ({
    info: { isFallbackAdapter: true },
    requestDevice: async () => gpu,
  }));
  vi.stubGlobal("navigator", { gpu: { requestAdapter } });
  const req = video("Stable Dither");
  req.frameIndex = 1;
  req.prevInputs.step = req.imageData;
  const { stableTimeline } =
    await import("../../packages/ditherer-filters/src/filters/stableDitherState");
  const prior = new ArrayBuffer(8 * (128 * 128 + 8 * 8));
  // Replay the moving frame just completed by the reference renderer.
  for (const i of [0, 1])
    stableTimeline(req.width, req.height, 0, i, true, i > 0, false, req.chain[0].id).commit(prior);
  const [check] = await playback(req);
  await check();
  expect(requestAdapter).toHaveBeenCalledOnce();
  expect(createShaderModule).not.toHaveBeenCalled();
  expect(await playback(req, "software")).toHaveLength(0);
  expect(await playback(video("Vignette"))).toHaveLength(1);
});

it("returns the trial slot on a stuck startup and retires a device arriving after its deadline", async () => {
  vi.useFakeTimers();
  const pending = Promise.withResolvers<GPUDevice>();
  const requestDevice = vi.fn(() => pending.promise);
  vi.stubGlobal("navigator", { gpu: { requestAdapter: async () => ({ requestDevice }) } });
  const [check] = await playback(video("Vignette"));
  let released = false;
  void check().then(() => {
    released = true;
  });
  await vi.advanceTimersByTimeAsync(6000);
  expect(requestDevice).toHaveBeenCalledOnce();
  expect(released).toBe(true);
  const destroy = vi.fn();
  pending.resolve({ destroy, lost: new Promise(() => {}) } as unknown as GPUDevice);
  await vi.advanceTimersByTimeAsync(1);
  expect(destroy).toHaveBeenCalledOnce();
  expect(await playback(video("Bloom"), "timeout")).toHaveLength(0);
});

it("a stalled old trial cannot retire a replacement device or advance temporal history", async () => {
  vi.useFakeTimers();
  const first = Promise.withResolvers<void>();
  const destroy = vi.fn();
  const requestDevice = vi
    .fn(async () => ({ lost: new Promise(() => {}), destroy }))
    .mockResolvedValueOnce({ lost: first.promise, destroy });
  vi.stubGlobal("navigator", { gpu: { requestAdapter: async () => ({ requestDevice }) } });
  const device = await import("../../packages/ditherer-filters/src/gpu/device");
  await device.gpuDevice();
  const req = video("Echo Combiner");
  const history = new Float32Array(req.imageData.byteLength).fill(91);
  req.emaMaps.step = history.buffer;
  const pending = Promise.withResolvers<void>();
  const execute = vi.spyOn(device, "execute").mockImplementation(async () => {
    await pending.promise;
    return { frames: [req.imageData], previews: new Map(), output: undefined };
  });
  const [check] = await playback(req);
  let released = false;
  void check().then(() => {
    released = true;
  });
  await vi.advanceTimersByTimeAsync(1);
  expect(execute).toHaveBeenCalledOnce();
  expect(released).toBe(false);
  first.resolve();
  await first.promise;
  const replacement = await device.gpuDevice();
  expect(requestDevice).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(6000);
  expect(released).toBe(true);
  pending.resolve();
  await vi.advanceTimersByTimeAsync(1);
  expect(history.every((value) => value === 91)).toBe(true);
  expect(await device.gpuDevice()).toBe(replacement);
  expect(destroy).not.toHaveBeenCalled();
  expect(await playback(video("Vignette"))).toHaveLength(1);
});

it("releases a stalled Stable Dither search and ignores a lost device's late pipeline", async () => {
  vi.useFakeTimers();
  const lost = Promise.withResolvers<void>();
  const pending = Promise.withResolvers<GPUComputePipeline>();
  const pipeline = vi.fn(() => pending.promise);
  const submit = vi.fn();
  const destroy = vi.fn();
  const requestDevice = vi
    .fn(async () => ({ lost: new Promise(() => {}), destroy }))
    .mockResolvedValueOnce({
      lost: lost.promise,
      destroy,
      limits: { maxComputeWorkgroupsPerDimension: 65535 },
      createShaderModule: () => ({}),
      createComputePipelineAsync: pipeline,
      pushErrorScope: submit,
    } as GPUDevice);
  vi.stubGlobal("navigator", { gpu: { requestAdapter: async () => ({ requestDevice }) } });
  const { stableVectors } = await import("../../packages/ditherer-filters/src/gpu/stableDither");
  const { gpuDevice } = await import("../../packages/ditherer-filters/src/gpu/device");
  const current = new Uint8ClampedArray(16 * 16 * 4);
  const complete = vi.fn();
  void stableVectors(
    {
      current,
      previous: current,
      width: 16,
      height: 16,
      cellSize: 16,
      searchRadius: 12,
      mode: "LUMA",
    },
    500,
  ).then(complete);
  await vi.advanceTimersByTimeAsync(1);
  expect(pipeline).toHaveBeenCalledOnce();
  lost.resolve();
  await lost.promise;
  const replacement = await gpuDevice();
  await vi.advanceTimersByTimeAsync(600);
  expect(complete).toHaveBeenCalledWith(null);
  pending.resolve({} as GPUComputePipeline);
  await vi.advanceTimersByTimeAsync(1);
  expect(complete).toHaveBeenCalledOnce();
  expect(submit).not.toHaveBeenCalled();
  expect(destroy).not.toHaveBeenCalled();
  expect(await gpuDevice()).toBe(replacement);
});

it("falls back with the original average when a previously fast draw stalls", async () => {
  vi.useFakeTimers();
  const device = await import("../../packages/ditherer-filters/src/gpu/device");
  const { render } = await import("../../packages/ditherer-filters/src/gpu/route");
  const req = video("Echo Combiner");
  const history = new Float32Array(req.imageData.byteLength).fill(91);
  req.emaMaps.step = history.buffer;
  const average = new Float32Array(req.imageData.byteLength).fill(107.4);
  const reference = {
    width: req.width,
    height: req.height,
    imageData: req.imageData,
    prevInputs: {},
    prevOutputs: {},
    emaMaps: { step: average.buffer },
    stepTimes: [],
  };
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const run = vi.fn(async () => {
    now += 20;
    return reference;
  });
  const draw = { frames: [req.imageData], previews: new Map(), output: undefined };
  const execute = vi.spyOn(device, "execute").mockImplementation(async () => {
    now += 2;
    return draw;
  });
  for (let i = 0; i < 6; i++) await render(req, run);
  run.mockClear();
  const pending = Promise.withResolvers<void>();
  execute.mockImplementationOnce(async () => {
    await pending.promise;
    return draw;
  });
  let fallback = false;
  void render(req, run).then((result) => {
    fallback = result === reference;
  });
  await vi.advanceTimersByTimeAsync(1000);
  expect(fallback).toBe(true);
  expect(run).toHaveBeenCalledOnce();
  pending.resolve();
  await vi.advanceTimersByTimeAsync(1);
  expect(history.every((value) => value === 91)).toBe(true);
  expect(run).toHaveBeenCalledOnce();
});

it("retains a timed-out bitmap for pixel replay and closes any stale output", async () => {
  vi.useFakeTimers();
  const device = await import("../../packages/ditherer-filters/src/gpu/device");
  const { present } = await import("../../packages/ditherer-filters/src/gpu/route");
  const closeInput = vi.fn(),
    closeOutput = vi.fn();
  const req = video("Invert");
  req.inputBitmap = { width: req.width, height: req.height, close: closeInput } as ImageBitmap;
  req.imageData = new ArrayBuffer(0);
  const pending = Promise.withResolvers<void>();
  vi.spyOn(device, "execute").mockImplementation(async () => {
    await pending.promise;
    return { frames: [], previews: new Map(), output: { close: closeOutput } as ImageBitmap };
  });
  let fallback = false;
  void present(req).then((result) => {
    fallback = result === null;
  });
  await vi.advanceTimersByTimeAsync(4000);
  expect(fallback).toBe(true);
  expect(closeInput).not.toHaveBeenCalled();
  pending.resolve();
  await vi.advanceTimersByTimeAsync(1);
  expect(closeOutput).toHaveBeenCalledOnce();
  expect(closeInput).not.toHaveBeenCalled();
});
