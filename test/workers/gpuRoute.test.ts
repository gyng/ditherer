// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { canPresent, render } from "../../packages/ditherer-filters/src/gpu/route";
import { computeChain } from "../../packages/ditherer-filters/src/gpu/chain";
import type {
  WorkerFilterRequest,
  WorkerFilterResult,
} from "../../packages/ditherer-filters/src/workers/types";

vi.mock("../../packages/ditherer-filters/src/gpu/chain", () => ({ computeChain: vi.fn() }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it.each([
  ["Sharpen", 4, 1, true, "still"],
  ["Pixelate", 10, 0, false, "still"],
  ["Vignette", 2, 2, false, "still"],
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
      degaussFrame: -1,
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
    new Uint8Array(pixels)[0] -= error;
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
    degaussFrame: -1,
  };
}

function frame({ width, height, imageData }: WorkerFilterRequest): WorkerFilterResult {
  return { width, height, imageData, prevInputs: {}, prevOutputs: {}, emaMaps: {}, stepTimes: [] };
}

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

it.each([false, true])(
  "offers bitmap trials only on a measured hardware adapter and rechecks after device loss (fallback %s)",
  async (fallback) => {
    await onAdapter(fallback, async (disconnect) => {
      const req = videoRequest("Gaussian Blur", 179);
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
      expect(!!(await render(req, run)).bitmapEligible).toBe(!fallback);
      // Explicit requests still work on software.
      expect(canPresent(req)).toBe(true);
      await disconnect();
      run.mockClear();
      expect(canPresent(req)).toBe(false);
      await render(req, run);
      expect(run).toHaveBeenCalledOnce();
    });
  },
);

it.each([
  ["LUT", "Levels", 1, false],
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
  const { planChain } = await vi.importActual<
    typeof import("../../packages/ditherer-filters/src/gpu/chain")
  >("../../packages/ditherer-filters/src/gpu/chain");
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
  { names: ["Bloom", "Gaussian Blur", "Sepia"], error: 3 },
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
      degaussFrame: -1,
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
    if (r.width === req.width && output[0] === 64) output[0] += 3;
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
    degaussFrame: -1,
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
