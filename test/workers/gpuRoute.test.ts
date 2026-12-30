// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { canPresent, mixedSpans, render } from "../../packages/ditherer-filters/src/gpu/route";
import { computeChain, planChain } from "../../packages/ditherer-filters/src/gpu/chain";
import type {
  WorkerFilterRequest,
  WorkerFilterResult,
} from "../../packages/ditherer-filters/src/workers/types";

vi.mock(import("../../packages/ditherer-filters/src/gpu/chain"), async (original) => ({
  ...(await original()),
  computeChain: vi.fn(),
}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it.each([
  ["Sharpen", 4, 1, true, "still"],
  ["Pixelate", 10, 0, false, "still"],
  ["Vignette", 2, 2, true, "still"],
  ["rgbStripe", 2, 3, true, "still"],
  ["Rotate", 2, 4, false, "still"],
  ["Random", 2, 1, false, "still"],
  ["Threshold Map", 2, 2, false, "still"],
  ["Night vision", 2, 1, false, "alpha"],
  ["Relight", 2, 2, false, "many"],
  ["Bloom", 1, 0, false, "missing preview"],
  ["Flip", 1, 32, false, "preview"],
  ["Sepia", 1, 1, true, "preview"],
  ["Temporal Edge", 1, 2, false, "history"],
  ["Long Exposure", 1, 0, false, "shape"],
] as const)(
  "only switches %s for a faster, compatible result",
  async (filterName, elapsed, error, accept, mode) => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const width = 128,
      height = 128,
      imageData = new Uint8Array(width * height * 4).fill(255).buffer;
    const req: WorkerFilterRequest = {
      width,
      height,
      imageData,
      chain: [{ id: "a", displayName: filterName, filterName, options: {} }],
      frameIndex: 0,
      isAnimating: true,
      linearize: false,
      wasmAcceleration: false,
      webglAcceleration: true,
      convertGrayscale: false,
      prevInputs: {},
      prevOutputs: {},
      emaMaps: {},
      degaussFrame: -2147483648,
    };
    const preview = mode === "preview" || mode === "missing preview";
    if (preview) {
      req.chain[0].previewSize = 1;
      req.stepOutputs = false;
    }
    const result = (pixels: ArrayBuffer): WorkerFilterResult => ({
      width,
      height,
      imageData,
      stepTimes: [],
      prevInputs: mode === "history" ? { a: pixels } : {},
      emaMaps: {},
      prevOutputs: preview || mode === "history" ? {} : { a: { imageData: pixels, width, height } },
      ...(preview ? { previews: { a: { imageData: pixels, width: 1, height: 1 } } } : {}),
    });
    const frame = preview ? imageData.slice(0, 4) : imageData;
    const reference = result(frame);
    const pixels = frame.slice(0);
    const bytes = new Uint8Array(pixels);
    bytes[mode === "alpha" ? 3 : 0] -= error;
    if (mode === "many") {
      for (let i = 4; i < bytes.length; i += 20) bytes[i] -= error;
    }
    const candidate = result(pixels);
    if (mode === "missing preview") delete candidate.previews;
    if (mode === "shape") candidate.prevOutputs.a = { imageData, width: 64, height: 256 };
    const run = async () => {
      now += 10;
      return reference;
    };
    vi.mocked(computeChain).mockImplementation(async () => {
      now += elapsed;
      return candidate;
    });
    expect(await render(req, run)).toBe(reference);
    expect(computeChain).not.toHaveBeenCalled();
    for (let i = 0; i < 8; i++) await render(req, run);
    expect(computeChain).toHaveBeenCalled();
    expect(await render(req, run)).toBe(accept ? candidate : reference);
    if (accept) {
      // Equal dimensions, filter names and palette lengths do not imply
      // equal rounding behavior at the next quantization boundary.
      const other = {
        ...req,
        chain: req.chain.map((e) => ({ ...e, options: { strength: 3, threshold: 20 } })),
      };
      expect(await render(other, run)).toBe(reference);
      const portrait = { ...req, width: 64, height: 256 };
      expect(await render(portrait, run)).toBe(reference);
      vi.mocked(computeChain).mockRejectedValueOnce(new Error("device lost"));
      expect(await render(req, run)).toBe(reference);
    }
  },
);

function videoRequest(filterName: string, width: number): WorkerFilterRequest {
  const height = 128;
  return {
    width,
    height,
    imageData: new Uint8Array(width * height * 4).fill(255).buffer,
    chain: [{ id: "a", filterName, displayName: filterName, options: {} }],
    frameIndex: 0,
    isAnimating: true,
    hasVideoInput: true,
    stepOutputs: false,
    linearize: false,
    webglAcceleration: true,
    wasmAcceleration: false,
    convertGrayscale: false,
    prevInputs: {},
    prevOutputs: {},
    emaMaps: {},
    degaussFrame: -2147483648,
  };
}

function frame({ width, height, imageData }: WorkerFilterRequest): WorkerFilterResult {
  return { width, height, imageData, prevInputs: {}, prevOutputs: {}, emaMaps: {}, stepTimes: [] };
}

it.each(["speed", "quality", "drift", "settings", "faster"] as const)(
  "explains a %s decision on subsequent frames without changing the renderer label",
  async (decision) => {
    const req = videoRequest("Bloom", 372);
    req.chain[0].options = { testDecision: decision };
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const run = async (r: WorkerFilterRequest) => {
      now += 10;
      return { ...frame(r), stepTimes: [{ name: "Bloom", backend: "WebGL2", ms: 10 }] };
    };
    vi.mocked(computeChain).mockImplementation(async (r, _trial, _vector, attempt) => {
      now += decision === "speed" ? 12 : 2;
      if (decision === "drift" || decision === "settings") {
        if (attempt) attempt.reason = decision;
        return null;
      }
      const image = r.imageData.slice(0);
      if (decision === "quality") new Uint8Array(image)[3] = 0;
      return {
        ...frame(r),
        imageData: image,
        stepTimes: [{ name: "Bloom", backend: "WebGPU", ms: 2 }],
      };
    });
    const queue: (() => Promise<void>)[] = [];
    for (let i = 0; i < 9; i++) {
      await render(req, run, undefined, (fn) => queue.push(fn));
      for (const compare of queue.splice(0)) await compare();
    }
    const last = await render(req, run);
    expect(last.stepTimes[0]).toMatchObject({
      backend: decision === "faster" ? "WebGPU" : "WebGL2",
      webgpuReason: decision,
    });
    const fresh = await render({ ...req, width: 186, height: 256 }, run);
    expect(fresh.stepTimes[0].webgpuReason).toBe("sampling");
  },
);

it("explains why paused diffusion keeps its scan instead of reporting a speed result", async () => {
  const req = { ...videoRequest("Floyd-Steinberg", 385), isAnimating: false };
  const result = await render(req, async () => ({
    ...frame(req),
    stepTimes: [{ name: "Floyd-Steinberg", ms: 3, backend: "WASM" }],
  }));
  expect(result.stepTimes[0].webgpuReason).toBe("playback");
});

it("keeps explanations on the rendered entries when a missing step is skipped", async () => {
  const req = { ...videoRequest("Floyd-Steinberg", 144), isAnimating: false };
  req.chain.unshift({ id: "lost", displayName: "Missing", filterName: "Missing", options: {} });
  req.chain.push({ id: "b", displayName: "Sharpen", filterName: "Sharpen", options: {} });
  const result = await render(req, async () => ({
    ...frame(req),
    stepTimes: [
      { id: "a", name: "Floyd-Steinberg", ms: 3, backend: "WASM" },
      { id: "b", name: "Sharpen", ms: 1, backend: "WebGL2" },
    ],
  }));
  expect(result.stepTimes.map((t) => t.webgpuReason)).toEqual(["playback", "settings"]);
});

it.each([
  { trial: [9, 9, 9], ordinary: [11, 10, 12], keep: false },
  { trial: [7, 6, 13], ordinary: [11, 11, 7], keep: false },
  { trial: [9, 9, 9], ordinary: [7, 12, 7], keep: true },
])(
  "verifies a narrow or inconsistent win on single-render frames ($ordinary)",
  async ({ trial, ordinary, keep }) => {
    const req = videoRequest("Bloom", 400 + ordinary[0] + trial[0]);
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const run = vi.fn(async (r: WorkerFilterRequest) => {
      now += 10;
      return frame(r);
    });
    const timings = [55, ...trial];
    vi.mocked(computeChain).mockImplementation(async (r) => {
      now += timings.shift() ?? 9;
      return frame(r);
    });
    for (let i = 0; i < 6; i++) await render(req, run);
    expect(canPresent(req)).toBe(false);
    run.mockClear();
    vi.mocked(computeChain).mockClear();
    timings.push(...ordinary);
    for (let i = 0; i < 3; i++) await render(req, run);
    expect(run).not.toHaveBeenCalled();
    expect(computeChain).toHaveBeenCalledTimes(3);
    expect(canPresent(req)).toBe(keep);
    await render(req, run);
    expect(run).toHaveBeenCalledTimes(keep ? 0 : 1);
  },
);

it("does not mistake slow reference draws during contention for a sustained win", async () => {
  const req = videoRequest("Halation", 415);
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const times = [80, 6, 6, 13, 17, 12];
  const run = vi.fn(async (r: WorkerFilterRequest) => {
    now += times.shift() ?? 6;
    return frame(r);
  });
  vi.mocked(computeChain).mockImplementation(async (r) => {
    now += 8;
    return frame(r);
  });
  for (let i = 0; i < 10; i++) await render(req, run);
  expect(canPresent(req)).toBe(false);
  run.mockClear();
  await render(req, run);
  expect(run).toHaveBeenCalledOnce();
});

async function onAdapter(
  fallback: boolean,
  test: (disconnect: () => Promise<void>) => Promise<void>,
) {
  let lose!: () => void;
  const lost = new Promise<void>((resolve) => {
    lose = resolve;
  });
  vi.stubGlobal("navigator", {
    gpu: {
      requestAdapter: async () => ({
        info: { isFallbackAdapter: fallback },
        requestDevice: async () => ({ lost }),
      }),
    },
  });
  try {
    const { gpuDevice } = await import("../../packages/ditherer-filters/src/gpu/device");
    expect((await gpuDevice())?.device.lost).toBe(lost);
    await test(async () => {
      lose();
      await lost;
    });
  } finally {
    lose();
    vi.unstubAllGlobals();
  }
}

it.each([
  [false, "Gaussian Blur", true],
  [true, "Gaussian Blur", false],
  [false, "Chroma key", false],
] as const)(
  "limits automatic bitmap trials to opaque output on hardware (fallback %s, %s) and rechecks after loss",
  async (fallback, name, offered) => {
    await onAdapter(fallback, async (disconnect) => {
      const req = videoRequest(name, 179);
      let time = 0;
      vi.spyOn(performance, "now").mockImplementation(() => time);
      const run = vi.fn(async (r: WorkerFilterRequest) => {
        time += 10;
        return frame(r);
      });
      vi.mocked(computeChain).mockImplementation(async (r) => {
        time += 2;
        return frame(r);
      });
      for (let i = 0; i < 6; i++) expect((await render(req, run)).bitmapEligible).toBeFalsy();
      run.mockClear();
      expect(!!(await render(req, run)).bitmapEligible).toBe(offered);
      expect(run).not.toHaveBeenCalled();
      // Even an explicit request must preserve transparency.
      expect(canPresent(req)).toBe(name !== "Chroma key");
      await disconnect();
      run.mockClear();
      expect(canPresent(req)).toBe(false);
      await render(req, run);
      expect(run).toHaveBeenCalledOnce();
    });
  },
);

it.each([
  ["LUT", "Levels", 1, true],
  ["Pixelate", "Ordered", 0, false],
  ["Invert", "Ordered", 0, true],
  ["Vignette", "Sharpen", 0, true],
] as const)(
  "checks software precision before switching %s and %s",
  async (first, second, delta, accept) => {
    await onAdapter(true, async () => {
      const req = videoRequest(first, 363);
      req.linearize = true;
      req.chain.push({ id: "b", filterName: second, displayName: second, options: {} });
      new Uint8Array(req.imageData)[0] = 12;
      let now = 0;
      vi.spyOn(performance, "now").mockImplementation(() => now);
      function sample(r: WorkerFilterRequest, error: number) {
        const result = frame(r);
        result.imageData = r.imageData.slice(0);
        new Uint8Array(result.imageData)[0] ^= error;
        if (r.stepOutputs) {
          result.prevOutputs.a = { width: r.width, height: r.height, imageData: r.imageData };
          result.prevOutputs.b = { width: r.width, height: r.height, imageData: result.imageData };
        }
        return result;
      }
      const run = async (r: WorkerFilterRequest) => {
        now += 10;
        return sample(r, 0);
      };
      vi.mocked(computeChain).mockImplementation(async (r) => {
        now += 2;
        return sample(r, delta);
      });
      for (let i = 0; i < 7; i++) await render(req, run);
      expect(canPresent(req)).toBe(accept);
    });
  },
);

it.each([3, 13])(
  "confirms overlapping trials with actual %i ms video frames before keeping WebGPU",
  async (ms) => {
    const req = videoRequest("Vignette", 180 + ms);
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const run = vi.fn(async (r: WorkerFilterRequest) => {
      now += 10;
      return frame(r);
    });
    const skip = () => {};
    for (let i = 0; i < 2; i++) await render(req, run, undefined, skip);
    for (let i = 0; i < 4; i++) {
      let finish!: () => void;
      const blocked = new Promise<void>((resolve) => {
        finish = resolve;
      });
      vi.mocked(computeChain).mockImplementation(async (r) => {
        await blocked;
        now += 3;
        return frame(r);
      });
      let check!: () => Promise<void>;
      await render(req, run, undefined, (work) => {
        check = work;
      });
      const pending = check();
      // A reference draw blocks delivery of the sample completion for 10 ms.
      await render(req, run, undefined, skip);
      finish();
      await pending;
    }
    vi.mocked(computeChain).mockImplementation(async (r) => {
      now += ms;
      return frame(r);
    });
    run.mockClear();
    expect(canPresent(req)).toBe(false);
    for (let i = 0; i < 3; i++)
      expect((await render(req, run, undefined, skip)).bitmapEligible).toBeFalsy();
    expect(run).not.toHaveBeenCalled();
    expect(canPresent(req)).toBe(ms < 10);
    expect(!!(await render(req, run, undefined, skip)).bitmapEligible).toBe(ms < 10);
    expect(run).toHaveBeenCalledTimes(ms < 10 ? 0 : 1);
  },
);

it("keeps byte and bitmap playback on the original renderer for invalid or unsupported packed options", async () => {
  const request = (filterName: string, options: WorkerFilterRequest["chain"][number]["options"]) =>
    ({
      width: 640,
      height: 360,
      chain: [{ id: "a", displayName: filterName, filterName, options }],
      isAnimating: true,
      hasVideoInput: true,
      stepOutputs: false,
      linearize: false,
      webglAcceleration: true,
    }) as WorkerFilterRequest;
  for (const req of [
    request("Invert", { invertA: true }),
    request("Posterize", { levels: 1 }),
    request("Posterize", { levels: 3.5 }),
    request("Posterize", { levels: NaN }),
    request("Posterize", { levels: 5, palette: { options: { levels: 2 } } }),
    request("Brightness/Contrast", { gamma: Infinity }),
  ]) {
    expect(canPresent(req)).toBe(false);
    expect(planChain(req)).toBeNull();
  }
  const valid = request("Posterize", { levels: 3 });
  expect(canPresent(valid)).toBe(true);
  expect(planChain(valid)).toBeTruthy();
});

it.each([
  { names: ["Edge Trace"], error: 3 },
  { names: ["Bloom", "Gaussian Blur", "Sepia"], error: 4 },
  { names: ["Spherize", "Ripple"], error: 1 },
])(
  "keeps the reference for $names that only matches a nearly flat opening frame",
  async ({ names, error }) => {
    const width = 192,
      height = 128;
    const request: WorkerFilterRequest = {
      width,
      height,
      imageData: new Uint8Array(width * height * 4).fill(255).buffer,
      chain: names.map((filterName, index) => ({
        id: String(index),
        filterName,
        displayName: filterName,
        options: {},
      })),
      frameIndex: 0,
      isAnimating: true,
      stepOutputs: false,
      linearize: true,
      webglAcceleration: true,
      wasmAcceleration: false,
      convertGrayscale: false,
      prevInputs: {},
      prevOutputs: {},
      emaMaps: {},
      degaussFrame: -2147483648,
    };
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    // Two almost-white values keep real samples identical between renderers.
    new Uint8Array(request.imageData)[0] = 254;
    const reference = (req: WorkerFilterRequest) => ({
      width: req.width,
      height: req.height,
      imageData: req.imageData,
      stepTimes: [],
      prevInputs: {},
      prevOutputs: {},
      emaMaps: {},
    });
    const run = async (req: WorkerFilterRequest) => {
      now += 10;
      return reference(req);
    };
    vi.mocked(computeChain).mockImplementation(async (req) => {
      now += 2;
      const output = new Uint8Array(req.imageData.slice(0));
      const index = output.findIndex((v) => v < 250);
      if (index !== -1) output[index] += error;
      return { ...reference(req), imageData: output.buffer };
    });
    for (let i = 0; i < 9; i++) await render(request, run);
    const next = request.imageData.slice(0);
    new Uint8Array(next)[0] = 30;
    const output = await render({ ...request, imageData: next }, run);
    expect(new Uint8Array(output.imageData)[0]).toBe(30);
  },
);

it("waits for a detailed frame before trusting a multi-step video after a plain title", async () => {
  const req = videoRequest("LUT", 307);
  req.chain.push({ id: "b", displayName: "Sharpen", filterName: "Sharpen", options: {} });
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const run = async (r: WorkerFilterRequest) => {
    now += 10;
    return frame(r);
  };
  // This discrepancy only occurs at video resolution, after the solid
  // opening. A smaller synthetic sample alone cannot catch it.
  vi.mocked(computeChain).mockImplementation(async (r) => {
    now += 2;
    const output = new Uint8Array(r.imageData.slice(0));
    if (r.width === req.width && output[0] === 64) output[0] += 4;
    return { ...frame(r), imageData: output.buffer };
  });
  for (let i = 0; i < 10; i++) await render(req, run);
  expect(canPresent(req)).toBe(false);
  for (const first of [64, 80]) {
    const pixels = Uint8Array.from(new Uint8Array(req.imageData), (value, i) =>
      i % 4 === 3 ? value : (i + first) & 255,
    );
    const clip = { ...req, imageData: pixels.buffer, linearize: first === 80 };
    for (let i = 0; i < 8; i++) {
      const out = await render(clip, run);
      expect(new Uint8Array(out.imageData)[0]).toBe(first);
    }
    expect(canPresent(clip)).toBe(first === 80);
  }
});

it.each([0, 1])(
  "requires exact input before a hard threshold even if the final colors match (delta %i)",
  async (delta) => {
    const req = videoRequest("Grayscale", 325 + delta);
    req.linearize = true;
    req.chain.push({ id: "b", filterName: "Ordered", displayName: "Ordered", options: {} });
    new Uint8Array(req.imageData)[0] = 12;
    let time = 0;
    vi.spyOn(performance, "now").mockImplementation(() => time);
    function sample(r: WorkerFilterRequest, diff: number) {
      const result = frame(r);
      if (r.stepOutputs) {
        const input = new Uint8Array(r.imageData.slice(0));
        input[0] ^= diff;
        result.prevOutputs.a = { width: r.width, height: r.height, imageData: input.buffer };
        result.prevOutputs.b = { width: r.width, height: r.height, imageData: r.imageData };
      }
      return result;
    }
    const run = async (r: WorkerFilterRequest) => {
      time += 10;
      return sample(r, 0);
    };
    vi.mocked(computeChain).mockImplementation(async (r) => {
      time += 2;
      return sample(r, delta);
    });
    for (let i = 0; i < 7; i++) await render(req, run);
    expect(canPresent(req)).toBe(delta === 0);
  },
);

it("keeps transparent mixed inputs intact and out of timing decisions", async () => {
  const width = 256,
    height = 128;
  const req: WorkerFilterRequest = {
    width,
    height,
    imageData: new Uint8Array(width * height * 4).fill(0).buffer,
    chain: ["Floyd-Steinberg", "Vignette", "Flip"].map((filterName, i) => ({
      id: String(i),
      filterName,
      displayName: filterName,
      options: {},
    })),
    frameIndex: 0,
    isAnimating: true,
    stepOutputs: false,
    linearize: false,
    webglAcceleration: true,
    wasmAcceleration: false,
    convertGrayscale: false,
    prevInputs: {},
    prevOutputs: {},
    emaMaps: {},
    degaussFrame: -2147483648,
  };
  const run = vi.fn(async (part: WorkerFilterRequest) => ({
    ...part,
    prevOutputs: {},
    stepTimes: [],
  }));
  await render(req, run);
  expect(run).toHaveBeenCalledTimes(1);
  expect(run.mock.calls[0][0].chain).toEqual(req.chain);
});

it.each([8, 18])(
  "rechecks an accepted GPU after sustained slowdown against a fresh %i ms baseline",
  async (cpu) => {
    const req = videoRequest("Bloom", 500 + cpu);
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    let reference = 10,
      gpu = 4;
    const run = vi.fn(async (r: WorkerFilterRequest) => {
      now += reference;
      return frame(r);
    });
    vi.mocked(computeChain).mockImplementation(async (r) => {
      now += gpu;
      return frame(r);
    });
    for (let i = 0; i < 10; i++) await render(req, run);
    expect(canPresent(req)).toBe(true);
    run.mockClear();
    vi.mocked(computeChain).mockClear();
    // Spikes between ordinary frames should not trigger new comparisons.
    for (let i = 0; i < 10; i++) {
      gpu = i % 4 === 0 ? 35 : 5;
      await render(req, run);
    }
    expect(run).not.toHaveBeenCalled();
    reference = cpu;
    gpu = 13;
    for (let i = 0; i < 20; i++) await render(req, run);
    expect(run).toHaveBeenCalled();
    // Changing renderers must not advance a new frame twice.
    expect(run.mock.calls.length + vi.mocked(computeChain).mock.calls.length).toBe(30);
    expect(canPresent(req)).toBe(cpu > gpu);
    run.mockClear();
    for (let i = 0; i < 12; i++) await render(req, run);
    expect(run).toHaveBeenCalledTimes(cpu > gpu ? 0 : 12);
  },
);

it.each([
  { busyCPU: 10, cpu: 10, gpu: 2, keep: true },
  { busyCPU: 20, cpu: 10, gpu: 2, keep: true },
  { busyCPU: 20, cpu: 10, gpu: 13, keep: false },
  { busyCPU: 20, cpu: 20, gpu: 13, keep: true },
  { busyCPU: 10, cpu: 10, gpu: 80, keep: false },
])(
  "settles after contention at $busyCPU ms on a $cpu ms reference and a $gpu ms GPU",
  async ({ busyCPU, cpu, gpu, keep }) => {
    const req = videoRequest("Bloom", 740 + busyCPU + cpu + gpu);
    let now = 0,
      reference = 10,
      graphics = 2;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const run = vi.fn(async (r: WorkerFilterRequest) => {
      now += reference;
      return frame(r);
    });
    const draw = vi.mocked(computeChain).mockImplementation(async (r) => {
      now += graphics;
      return frame(r);
    });
    const play = async () => {
      let trial: (() => Promise<void>) | undefined;
      await render(req, run, undefined, (check) => {
        trial = check;
      });
      await trial?.();
    };
    for (let i = 0; i < 10; i++) await play();
    expect(canPresent(req)).toBe(true);
    run.mockClear();
    draw.mockClear();
    // The GPU can recover as soon as the renderer switches back, or the
    // reference itself can be slow only for the duration of its timing run.
    for (let i = 0; i < 20; i++) {
      graphics = i < 5 ? 13 : gpu;
      reference = i < 9 ? busyCPU : cpu;
      await play();
    }
    expect(run.mock.calls.length + draw.mock.calls.length).toBe(20);
    if (gpu === 80) expect(draw.mock.calls.length).toBeLessThanOrEqual(6);
    expect(canPresent(req)).toBe(keep);
    run.mockClear();
    draw.mockClear();
    for (let i = 0; i < 100; i++) await play();
    expect(run).toHaveBeenCalledTimes(keep ? 0 : 100);
    expect(draw).toHaveBeenCalledTimes(keep ? 100 : 0);
    // A shared stall must not raise the threshold for all later frames.
    if (keep) {
      graphics = cpu * 1.3;
      for (let i = 0; i < 20; i++) await play();
      expect(canPresent(req)).toBe(false);
    }
  },
);

it("keeps a comparison from a lost device off its successor when the reference is still drawing", async () => {
  await onAdapter(false, async (disconnect) => {
    const req = videoRequest("Bloom", 791);
    const run = async () => frame(req);
    await render(req, run);
    await render(req, run);
    const checks: (() => Promise<void>)[] = [];
    await render(
      req,
      async () => {
        await disconnect();
        return frame(req);
      },
      undefined,
      (check) => checks.push(check),
    );
    for (const check of checks) await check();
    expect(computeChain).not.toHaveBeenCalled();
    expect(canPresent(req)).toBe(false);
  });
});

it.each([3, 14])(
  "measures a packed %i ms worker path, including actual thumbnail requests",
  async (gpu) => {
    const req = videoRequest("Invert", 480 + gpu);
    req.chain[0].previewSize = 48;
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const run = vi.fn(async (r: WorkerFilterRequest) => {
      now += 9;
      return frame(r);
    });
    vi.mocked(computeChain).mockImplementation(async (r) => {
      now += gpu;
      return frame(r);
    });
    const deferred: (() => Promise<void>)[] = [];
    for (let i = 0; i < 10; i++) {
      const result = await render(req, run, undefined, (check) => deferred.push(check));
      if (i === 0) {
        expect(run).toHaveBeenCalled();
        expect(computeChain).not.toHaveBeenCalled();
        expect(result.bitmapEligible).toBeFalsy();
      }
      for (const work of deferred.splice(0)) await work();
    }
    expect(canPresent(req, true)).toBe(gpu < 9);
    run.mockClear();
    await render(req, run, undefined, () => {});
    expect(run).toHaveBeenCalledTimes(gpu < 9 ? 0 : 1);
    // Explicit packed use with WebGL off still works.
    run.mockClear();
    const onlyGpu = { ...req, webglAcceleration: false };
    await render(onlyGpu, run, undefined, () => {});
    expect(run).not.toHaveBeenCalled();
    expect(canPresent(onlyGpu, true)).toBe(true);
  },
);

it("requires an exact mixed prefix even after the same complete chain won calibration with a rounded pixel", async () => {
  const req = videoRequest("Invert", 382);
  req.chain.push({ id: "b", displayName: "Flip", filterName: "Flip", options: {} });
  new Uint8Array(req.imageData)[0] = 50;
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const run = vi.fn(async (r: WorkerFilterRequest) => {
    now += 10;
    return frame(r);
  });
  vi.mocked(computeChain).mockImplementation(async (r) => {
    now += 2;
    const out = frame(r);
    out.imageData = r.imageData.slice(0);
    new Uint8Array(out.imageData)[0] ^= 1;
    return out;
  });
  for (let i = 0; i < 8; i++) await render(req, run);
  expect(canPresent(req)).toBe(true);
  const mixed = {
    ...req,
    chain: [
      ...req.chain,
      { id: "c", displayName: "Unsupported", filterName: "Unsupported", options: {} },
    ],
  };
  for (let i = 0; i < 8; i++) {
    const result = await render(mixed, run);
    expect(new Uint8Array(result.imageData)[0]).toBe(50);
  }
  run.mockClear();
  await render(mixed, run);
  expect(run).toHaveBeenCalledOnce();
  expect(run.mock.calls[0][0].chain).toHaveLength(3);
  expect(canPresent(req)).toBe(true);
});

it("does not reuse a playback calibration for a still from the same source", async () => {
  const req = videoRequest("Vignette", 391);
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const run = vi.fn(async (r: WorkerFilterRequest) => {
    now += 10;
    return frame(r);
  });
  vi.mocked(computeChain).mockImplementation(async (r) => {
    now += 2;
    return frame(r);
  });
  for (let i = 0; i < 8; i++) await render(req, run);
  expect(canPresent(req)).toBe(true);
  run.mockClear();
  await render({ ...req, isAnimating: false }, run);
  expect(run).toHaveBeenCalledOnce();
});

it("recovers from repeated slow WebGPU frames interrupted by occasional fast ones", async () => {
  const req = videoRequest("Bloom", 577);
  let now = 0,
    gpu = 3;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const run = vi.fn(async (r: WorkerFilterRequest) => {
    now += 5;
    return frame(r);
  });
  vi.mocked(computeChain).mockImplementation(async (r) => {
    now += gpu;
    return frame(r);
  });
  for (let i = 0; i < 9; i++) await render(req, run);
  expect(canPresent(req)).toBe(true);
  for (let i = 0; i < 20; i++) {
    gpu = i % 4 === 0 ? 4 : 6;
    await render(req, run);
  }
  expect(canPresent(req)).toBe(false);
});

it("exposes pending calibration and keeps a grouped draw's budget on the expensive warm step", async () => {
  const req = videoRequest("Invert", 615);
  req.chain.push({ id: "b", displayName: "Bloom", filterName: "Bloom", options: {} });
  new Uint8Array(req.imageData)[0] = 12;
  let now = 0,
    n = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const run = async (r: WorkerFilterRequest) => {
    const first = n++ < 2 ? 160 : 2;
    now += first + 48;
    return {
      ...frame(r),
      stepTimes: [
        { name: "Invert", ms: first },
        { name: "Bloom", ms: 48 },
      ],
    };
  };
  vi.mocked(computeChain).mockImplementation(async (r) => {
    now += 11;
    return {
      ...frame(r),
      stepTimes: [
        { name: "Invert", ms: 11, backend: "WebGPU" },
        { name: "Bloom", ms: 0, backend: "Fused" },
      ],
    };
  });
  const statuses = [];
  const work: (() => Promise<void>)[] = [];
  for (let i = 0; i < 7; i++) {
    const result = await render(req, run, undefined, (fn) => work.push(fn));
    statuses.push(!!result.stepTimes[0].calibrating);
    for (const compare of work.splice(0)) await compare();
  }
  expect(statuses).toEqual([false, false, true, true, true, true, false]);
  const check = (result: WorkerFilterResult) => {
    expect(result.stepTimes.map((s) => s.ms)).toEqual([11, 0]);
    expect(result.stepTimes[0].groupSize).toBe(2);
    expect(result.stepTimes.map((s) => s.budgetMs ?? s.ms)).toEqual([0, 11]);
  };
  check(await render(req, run));
  const { present } = await import("../../packages/ditherer-filters/src/gpu/route");
  check((await present(req))!);
});

function step(filterName: string, options: Record<string, unknown> = {}) {
  return { id: filterName, displayName: filterName, filterName, options };
}
// CRT quantizes levels before rounding, so it must stay on the original renderer.
const customColor = step("rgbStripe", {
  palette: { name: "nearest", options: { levels: 4 } },
});
it.each([false, true])(
  "calibrates a supported suffix after a non-identity palette, even with an unsupported prefix (%s)",
  async (withUnknown) => {
    const req = videoRequest("Sepia", 647 + Number(withUnknown));
    req.chain = [
      ...(withUnknown ? [step("External")] : []),
      customColor,
      step("Vignette"),
      step("Sharpen"),
    ];
    new Uint8Array(req.imageData)[0] = 32;
    expect(planChain(req)).toBeNull();
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const calls: string[][] = [];
    const run = async (r: WorkerFilterRequest) => {
      now += 10;
      calls.push(r.chain.map((e) => e.filterName));
      return frame(r);
    };
    vi.mocked(computeChain).mockImplementation(async (r) => {
      now += 1;
      if (!planChain(r)) return null;
      return {
        ...frame(r),
        stepTimes: r.chain.map(({ filterName }) => ({
          name: filterName,
          ms: 1,
          backend: "WebGPU",
        })),
      };
    });
    for (let i = 0; i < 7; i++) await render(req, run);
    calls.length = 0;
    const result = await render(req, run);
    expect(result.stepTimes.map((s) => s.name)).toEqual(["Vignette", "Sharpen"]);
    expect(calls).toEqual([withUnknown ? ["External", "rgbStripe"] : ["rgbStripe"]]);
    expect(canPresent(req)).toBe(false);
  },
);
it("finds a suffix within the frame storage limit without splitting a high-precision grade", () => {
  const req = { ...videoRequest("Vignette", 2048), height: 3420, stepOutputs: true };
  const fits = (chain: WorkerFilterRequest["chain"]) => !!planChain({ ...req, chain });
  const tail = [step("Sepia"), step("Sharpen")];
  const fitsTail = [step("Vignette"), ...tail];
  expect(fits(fitsTail)).toBe(false);
  expect(fits(tail)).toBe(true);
  expect(mixedSpans(fitsTail, false, fits)).toEqual([{ from: 1, end: 3 }]);
  const grade = [step("Brightness/Contrast", { highPrecision: true }), ...tail];
  expect(mixedSpans(grade, false, fits)).toEqual([]);
});
it("stops splitting a losing suffix when the reference prefix changes dimensions", async () => {
  const req = videoRequest("Pixel Art Upscale", 287);
  req.chain.push(step("Bloom"), step("Sepia"));
  new Uint8Array(req.imageData)[0] = 12;
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const calls: string[][] = [];
  const run = async (r: WorkerFilterRequest) => {
    now += 5;
    calls.push(r.chain.map((e) => e.filterName));
    if (r.chain[0].filterName !== "Pixel Art Upscale") return frame(r);
    const width = r.width * 2,
      height = r.height * 2;
    const imageData = new Uint8Array(width * height * 4).fill(255);
    imageData[0] = 12;
    return { ...frame(r), width, height, imageData: imageData.buffer };
  };
  vi.mocked(computeChain).mockImplementation(async (r) => {
    now += 15;
    return frame(r);
  });
  for (let i = 0; i < 10; i++) await render(req, run);
  expect(computeChain).toHaveBeenCalled();
  calls.length = 0;
  const result = await render(req, run);
  expect(result.width).toBe(req.width * 2);
  expect(calls).toEqual([["Pixel Art Upscale", "Bloom", "Sepia"]]);
});

it("does not separate a fallback from a mask, branch or history", () => {
  const tail = [step("Vignette"), step("Sharpen")];
  for (const entry of [
    { ...customColor, mix: { strength: 0.5 } },
    { ...customColor, branch: { id: "b" } },
  ]) {
    expect(mixedSpans([entry, ...tail], false)).toEqual([]);
  }
  expect(mixedSpans([customColor, step("Long Exposure"), ...tail], false)).toEqual([]);
});

it.each([true, false])(
  "measures a moving video grade across frames and keeps it only when faster (%s)",
  async (win) => {
    const req = videoRequest("Vignette", 739 + Number(win));
    new Uint8Array(req.imageData)[0] = 12;
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const run = vi.fn(async (r: WorkerFilterRequest) => {
      now += 10;
      return frame(r);
    });
    vi.mocked(computeChain).mockImplementation(async (r) => {
      now += win ? 2 : 21;
      return frame(r);
    });
    for (let i = 0; i < 9; i++) {
      req.chain = [
        step("Brightness/Contrast", { brightness: i, gamma: 1 }),
        step("Vignette", { strength: i / 10 }),
      ];
      const result = await render(req, run);
      if (i < 6) expect(result.bitmapEligible).toBeFalsy();
    }
    expect(computeChain).toHaveBeenCalled();
    expect(canPresent(req)).toBe(win);
    if (!win) return;
    for (const change of [
      [
        step("Brightness/Contrast", { brightness: 10, gamma: 0.7 }),
        step("Vignette", { strength: 1 }),
      ],
      [
        step("Brightness/Contrast", { brightness: 10, gamma: 1 }),
        step("Vignette", { strength: 4 }),
      ],
      [
        step("Brightness/Contrast", { brightness: 10, gamma: 1 }),
        step("Vignette", { strength: 1, palette: { options: { levels: 4 } } }),
      ],
    ])
      expect(canPresent({ ...req, chain: change })).toBe(false);
    expect(canPresent({ ...req, stepOutputs: true })).toBe(false);
  },
);
it("does not assume a safe grade before a subsequent threshold", async () => {
  const req = videoRequest("Brightness/Contrast", 747);
  new Uint8Array(req.imageData)[0] = 12;
  const run = async (r: WorkerFilterRequest) => frame(r);
  for (let i = 0; i < 12; i++) {
    req.chain = [step("Brightness/Contrast", { brightness: i }), step("Posterize", { levels: 3 })];
    await render(req, run);
  }
  expect(computeChain).not.toHaveBeenCalled();
});

it.each(["null", "reject"])(
  "stops paying for recurring %s draws but recovers after a transient miss",
  async (mode) => {
    const req = videoRequest("Sharpen", mode === "null" ? 529 : 530);
    let now = 0,
      failing = false;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const run = vi.fn(async (r: WorkerFilterRequest) => {
      now += 10;
      return frame(r);
    });
    const gpu = vi.mocked(computeChain).mockImplementation(async (r) => {
      now += 2;
      if (new Uint8Array(r.imageData)[3] !== 255) return null;
      if (failing) {
        if (mode === "reject") throw Error("frame unavailable");
        return null;
      }
      return frame(r);
    });
    for (let i = 0; i < 8; i++) await render(req, run);
    expect(canPresent(req)).toBe(true);
    failing = true;
    await render(req, run);
    failing = false;
    // A long transparent overlay should not blacklist the next opaque frame.
    const overlay = { ...req, imageData: req.imageData.slice(0) };
    new Uint8Array(overlay.imageData)[3] = 0;
    for (let i = 0; i < 6; i++) await render(overlay, run);
    run.mockClear();
    await render(req, run);
    expect(run).not.toHaveBeenCalled();
    // A cut now repeatedly fails the shader's precision guard.
    failing = true;
    for (let i = 0; i < 8; i++) await render(req, run);
    expect(canPresent(req)).toBe(false);
    gpu.mockClear();
    run.mockClear();
    await render(req, run);
    expect(run).toHaveBeenCalledOnce();
    expect(gpu).not.toHaveBeenCalled();
  },
);

it("skips trial snapshots on ordinary frames while the background slot is occupied", async () => {
  const req = videoRequest("Echo Combiner", 538);
  const prepared: boolean[] = [];
  const run = async (
    r: WorkerFilterRequest,
    _offset: number,
    _silent?: boolean,
    trial?: boolean,
  ) => {
    prepared.push(!!trial);
    return frame(r);
  };
  let busy = true;
  const defer = Object.assign(vi.fn(), { busy: () => busy });
  for (let i = 0; i < 8; i++) await render(req, run, undefined, defer);
  expect(prepared.some(Boolean)).toBe(false);
  expect(defer).not.toHaveBeenCalled();
  busy = false;
  await render(req, run, undefined, defer);
  expect(prepared.at(-1)).toBe(true);
  expect(defer).toHaveBeenCalledOnce();
});

it("times a GPU-built Median Cut palette independently and offers bitmap playback after a win", async () => {
  const { choosePalette } = await import("../../packages/ditherer-filters/src/utils/pictureColors");
  const req = videoRequest("Median Cut", 640);
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const run = vi.fn(async (r: WorkerFilterRequest) => {
    choosePalette(r.chain[0].options!, () => {
      now += 9;
      return [[255, 255, 255, 255]];
    });
    now++;
    return frame(r);
  });
  vi.mocked(computeChain).mockImplementation(async (r) => {
    now += 4;
    return frame(r);
  });
  for (let i = 0; i < 10; i++) await render(req, run);
  run.mockClear();
  expect((await render(req, run)).bitmapEligible).toBe(true);
  expect(canPresent(req)).toBe(true);
  expect(run).not.toHaveBeenCalled();
  req.chain[0].options = { sampleRate: 16 };
  expect(canPresent(req)).toBe(false);
});

it.each(["Median Cut", "Octree Quantize"])(
  "shares only the sampled frame's %s swatches with a deferred matcher",
  async (name) => {
    const { filterIndex } = await import("filters/index");
    const gl = await import("../../packages/ditherer-filters/src/utils/adaptivePaletteGL");
    vi.spyOn(gl, "renderAdaptivePaletteGL").mockImplementation((input) => input);
    const filter = filterIndex[name];
    const req = videoRequest(name, 171);
    req.chain[0].options = { ...filter.defaults, sampleRate: 16 };
    const run = async (r: WorkerFilterRequest) => {
      const pixels = new Uint8ClampedArray(r.imageData);
      const source = {
        width: r.width,
        height: r.height,
        getContext: () => ({ getImageData: () => ({ data: pixels }) }),
      } as unknown as HTMLCanvasElement;
      await filter.func(source, r.chain[0].options);
      return frame(r);
    };
    const pending: Array<() => Promise<void>> = [];
    const defer = Object.assign((check: () => Promise<void>) => pending.push(check), {
      busy: () => pending.length > 0,
    });
    for (let i = 0; i < 3; i++) await render(req, run, undefined, defer);
    // Another frame can reach the same worker while the match is waiting.
    const next = { ...req, imageData: req.imageData.slice(0), frameIndex: 4 };
    new Uint32Array(next.imageData).fill(0xff000000);
    await render(next, run, undefined, defer);
    const read = (r: WorkerFilterRequest) => {
      const pass = planChain(r)!.stages[0].passes[0];
      // Only the deferred matcher can use the completed palette without
      // scanning a source again. Ordinary draws must read the current bytes.
      return pass.inputArgs!(next.imageData, r.width, r.height, pass.args);
    };
    let sampled: number[] | null | undefined;
    vi.mocked(computeChain).mockImplementationOnce(async (r) => {
      sampled = read(r);
      return frame(r);
    });
    await pending[0]();
    expect(sampled).toEqual([1, 255, 255, 255]);
    expect(read(next)).toEqual([1, 0, 0, 0]);
  },
);

it.each([false, true])(
  "requires a consistent phase direction on periodic signals before switching FFT dephase (different=%s)",
  async (different) => {
    const req = videoRequest("FFT Dephase", different ? 321 : 322);
    req.chain[0].options = { amount: 0.35 };
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const reference = async (r: WorkerFilterRequest) => {
      now += 10;
      return frame(r);
    };
    vi.mocked(computeChain).mockImplementation(async (r) => {
      now += 2;
      const pixels = new Uint8Array(r.imageData);
      const periodic =
        pixels[0] !== pixels[4] &&
        pixels.every((v, i) => i < 4 * r.width || v === pixels[i % (2 * r.width * 4)]);
      if (different && periodic)
        return { ...frame(r), imageData: pixels.map((v, i) => (i % 4 === 3 ? v : 255 - v)).buffer };
      return frame(r);
    });
    for (let i = 0; i < 11; i++) await render(req, reference);
    expect(canPresent(req)).toBe(!different);
  },
);

it("can use a faster, correct Jarvis scan after a title even when the other renderer loses detail", async () => {
  const { filterIndex } = await import("filters/index");
  const { runWorkerFilterRequest } = await import("workers/filterWorker");
  const { Canvas, ImageData } = await import("canvas");
  const slate = videoRequest("Jarvis", 144);
  slate.chain[0].options = { ...filterIndex.Jarvis.defaults };
  new Uint32Array(slate.imageData).fill(0xff555555);
  const video = { ...slate, imageData: slate.imageData.slice(0) };
  const pixels = new Uint32Array(video.imageData);
  for (let i = 0; i < pixels.length; i++) pixels[i] = 0xff000000 + (i % 256) * 0x010101;
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  // Simulate a faster GPU with a real Jarvis scan. The other renderer
  // loses all detail. It shouldn't be asked to redraw a synthetic frame.
  let extraDraws = 0;
  const run = async (r: WorkerFilterRequest) => {
    if (r.imageData !== slate.imageData && r.imageData !== video.imageData) extraDraws++;
    now += 10;
    return { ...frame(r), imageData: new Uint8Array(r.imageData.byteLength).fill(255).buffer };
  };
  vi.mocked(computeChain).mockImplementation(async (r) => {
    now += 1;
    return r.imageData === slate.imageData ? null : runWorkerFilterRequest(r);
  });
  vi.stubGlobal("OffscreenCanvas", Canvas);
  vi.stubGlobal("ImageData", ImageData);
  try {
    expect(planChain(video)).toBeTruthy();
    for (let i = 0; i < 7; i++) await render(slate, run);
    expect(computeChain).not.toHaveBeenCalled();
    for (let i = 0; i < 11; i++) await render(video, run);
    expect(canPresent(video)).toBe(true);
    expect(extraDraws).toBe(0);
    for (let i = 0; i < 5; i++) await render(slate, run);
    expect(canPresent(video)).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("keeps the current Stained Glass panes when checking a faster video renderer", async () => {
  const { filterIndex } = await import("filters/index");
  const req = videoRequest("Stained Glass", 301);
  req.chain[0].options = { ...filterIndex["Stained Glass"].defaults };
  new Uint8Array(req.imageData)[0] = 25;
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  // A new reference scene replaces the panes retained by the next video frame.
  let paneColor = 0;
  const reference = async (r: WorkerFilterRequest) => {
    now += 10;
    paneColor = new Uint8Array(r.imageData)[0];
    return frame(r);
  };
  vi.mocked(computeChain).mockImplementation(async (r) => {
    now += 1;
    return frame(r);
  });
  for (let i = 0; i < 10; i++) {
    await render({ ...req, frameIndex: i }, reference);
    expect(paneColor).toBe(25);
  }
});
