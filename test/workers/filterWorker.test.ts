import { beforeAll, describe, expect, it, vi } from "vitest";
import { runWorkerFilterRequest } from "workers/filterWorker";
import { logFilterBackend, logFilterWasmStatus } from "utils";
import * as convolveGL from "filters/convolveGL";
import * as paletteGL from "../../packages/ditherer-filters/src/palettes/paletteGL";
import { createPalette } from "../../packages/ditherer-filters/src/palettes/user";
import {
  filterIndex,
  getCanvasPoolStats,
  resetCanvasPoolStats,
  runFilterChain,
  takePooledCanvas,
} from "@gyng/ditherer-filters";
import type { FilterCanvas } from "filters/types";
import type { WorkerResponseMessage } from "workers/types";

// Node/jsdom env: use real HTMLCanvasElement from jsdom so filters that need
// a 2d context get one. Workers in prod run with OffscreenCanvas; the
// dispatcher accepts either via its WorkerCanvasFactory injection point.
const makeCanvas = (width: number, height: number): FilterCanvas => {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas as FilterCanvas;
};

const seedImageData = (width: number, height: number): ArrayBuffer => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = (i * 13) % 256;
    data[i + 1] = (i * 7) % 256;
    data[i + 2] = (i * 3) % 256;
    data[i + 3] = 255;
  }
  return data.buffer;
};

const baseRequest = () => ({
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
});

describe("runWorkerFilterRequest", () => {
  it.each(["worker", "runtime"])(
    "reports only the current %s draw, including an overlapping async fallback",
    async (path) => {
      const name = "Projection film";
      const draw = async () => {
        if (path === "runtime") {
          const result = await runFilterChain(
            makeCanvas(4, 4),
            [{ id: "a", filter: name }],
            baseRequest(),
          );
          return result.steps[0].backend;
        }
        const result = await runWorkerFilterRequest(
          {
            ...baseRequest(),
            width: 4,
            height: 4,
            imageData: seedImageData(4, 4),
            chain: [{ id: "a", filterName: name, displayName: name, options: {} }],
          },
          makeCanvas as never,
        );
        return result.stepTimes[0].backend;
      };
      const spy = vi.spyOn(filterIndex[name], "func");
      try {
        spy.mockImplementationOnce((input) => {
          logFilterBackend(name, "WebGL2", "accelerated");
          return input;
        });
        expect(await draw()).toMatch(/^WebGL2/);
        // The software fallback has no reason of its own to log.
        spy.mockImplementationOnce((input) => input);
        expect(await draw()).toMatch(/^JS/);

        let finish!: () => void;
        spy.mockImplementationOnce(
          (input) =>
            new Promise<FilterCanvas>((resolve) => {
              finish = () => resolve(input);
            }),
        );
        const older = draw();
        spy.mockImplementationOnce((input) => {
          logFilterWasmStatus(name, true, "newer frame");
          return input;
        });
        expect(await draw()).toMatch(/^WASM/);
        finish();
        expect(await older).toMatch(/^JS/);
      } finally {
        spy.mockRestore();
      }
    },
  );

  it("respects disabled WebGL for VHS blur and palette matching", async () => {
    const available = vi.spyOn(convolveGL, "convolveGLAvailable").mockReturnValue(true);
    const blur = vi.spyOn(convolveGL, "renderConvolveGL").mockReturnValue(null);
    const palette = vi.spyOn(paletteGL, "renderColorsGL").mockReturnValue(null);
    try {
      const result = await runFilterChain(
        makeCanvas(8, 6),
        [
          {
            id: "v",
            filter: "VHS emulation",
            options: { blur: true, palette: createPalette([[50, 140, 220, 255]]) },
          },
        ],
        baseRequest(),
      );
      expect(result.steps[0].error).toBeUndefined();
      expect(blur).not.toHaveBeenCalled();
      expect(palette).not.toHaveBeenCalled();
    } finally {
      palette.mockRestore();
      blur.mockRestore();
      available.mockRestore();
    }
  });

  it("distinguishes an explicit opt-out from a worker without WebGPU", async () => {
    const request = {
      ...baseRequest(),
      width: 4,
      height: 4,
      chain: [{ id: "a", filterName: "Invert", displayName: "Invert", options: {} }],
    };
    for (const webgpu of [true, false]) {
      const result = await runWorkerFilterRequest(
        { ...request, webgpu, imageData: seedImageData(4, 4) },
        makeCanvas as never,
      );
      expect(result.stepTimes[0].webgpuReason).toBe(webgpu ? "unavailable" : "disabled");
    }
  });

  beforeAll(() => {
    // JSDOM exposes HTMLCanvasElement but the dispatcher defaults to
    // OffscreenCanvas; we inject makeCanvas via the factory argument so
    // no polyfill is needed here.
    expect(typeof document).toBe("object");
  });

  it("tells a filter its place in the whole chain, also when earlier entries are not sent", async () => {
    const places: unknown[] = [];
    // One that needs no WebGL, as there is none here.
    const [filterName, plain] = Object.entries(filterIndex).find(([, f]) => !f.requiresGL)!;
    const spy = vi.spyOn(plain, "func").mockImplementation(((input, options) => {
      places.push([options?._chainEntryId, options?._chainIndex]);
      return input;
    }) as typeof plain.func);
    const entry = { filterName, displayName: filterName, options: {} };
    const request = { ...baseRequest(), imageData: seedImageData(4, 4), width: 4, height: 4 };
    try {
      await runWorkerFilterRequest(
        {
          ...request,
          chain: [
            { ...entry, id: "a", place: 2 },
            { ...entry, id: "b", place: 3 },
          ],
        },
        makeCanvas as never,
      );
    } finally {
      spy.mockRestore();
    }
    expect(places).toEqual([
      ["a", 2],
      ["b", 3],
    ]);
  });

  it("lets a read-only consumer share the final step while keeping independent buffers by default", async () => {
    const request = {
      ...baseRequest(),
      imageData: seedImageData(10, 6),
      width: 10,
      height: 6,
      chain: ["a", "b"].map((id) => ({
        id,
        filterName: "Invert",
        displayName: "Invert",
        options: filterIndex.Invert.defaults,
      })),
    };
    const separate = await runWorkerFilterRequest(request, makeCanvas);
    expect(separate.imageData).not.toBe(separate.prevOutputs.b.imageData);
    const shared = await runWorkerFilterRequest({ ...request, shareFinalOutput: true }, makeCanvas);
    expect(shared.imageData).toBe(shared.prevOutputs.b.imageData);
    expect(shared.imageData).not.toBe(shared.prevOutputs.a.imageData);
    expect(shared.imageData).toEqual(separate.imageData);
  });

  it("returns full-size steps from a filter at a lower resolution", async () => {
    const result = await runWorkerFilterRequest(
      {
        ...baseRequest(),
        imageData: seedImageData(8, 6),
        width: 8,
        height: 6,
        chain: [
          {
            id: "low",
            filterName: "Grayscale",
            displayName: "Grayscale",
            options: filterIndex.Grayscale.defaults,
            resolution: 0.5,
          },
        ],
      },
      makeCanvas,
    );
    expect([result.width, result.height]).toEqual([8, 6]);
    expect(result.prevOutputs.low).toMatchObject({ width: 8, height: 6 });
    expect(result.prevOutputs.low.imageData.byteLength).toBe(8 * 6 * 4);
    expect(result.stepTimes[0].id).toBe("low");
  });

  it("leaves out step pictures that nobody asked for", async () => {
    const step = (id: string, filterName: string) => ({
      id,
      filterName,
      displayName: filterName,
      options: filterIndex[filterName].defaults,
    });
    const result = await runWorkerFilterRequest(
      {
        ...baseRequest(),
        stepOutputs: false,
        imageData: seedImageData(4, 4),
        width: 4,
        height: 4,
        chain: [step("plain", "Grayscale")],
      },
      makeCanvas,
    );
    expect(result.prevOutputs).not.toHaveProperty("plain");
    expect(result.imageData.byteLength).toBe(64);
  });

  it("returns only requested thumbnails without shrinking history or the next filter", async () => {
    const step = (id: string, filterName: string) => ({
      id,
      filterName,
      displayName: filterName,
      options: filterIndex[filterName].defaults,
    });
    const request = {
      ...baseRequest(),
      stepOutputs: false,
      width: 12,
      height: 8,
      imageData: seedImageData(12, 8),
      chain: [step("before", "Grayscale"), step("middle", "Invert"), step("end", "Temporal Edge")],
    };
    const plain = await runWorkerFilterRequest(request, makeCanvas);
    const withPictures = await runWorkerFilterRequest(
      {
        ...request,
        chain: [
          request.chain[0],
          { ...request.chain[1], previewSize: 6 },
          { ...request.chain[2], previewSize: 3 },
        ],
      },
      makeCanvas,
    );
    expect(withPictures.previews).toEqual({
      middle: { width: 6, height: 4, imageData: expect.any(ArrayBuffer) },
      end: { width: 3, height: 2, imageData: expect.any(ArrayBuffer) },
    });
    expect(withPictures.previews?.middle.imageData.byteLength).toBe(6 * 4 * 4);
    expect(withPictures.imageData).toEqual(plain.imageData);
    expect(withPictures.prevOutputs).toEqual(plain.prevOutputs);
    expect(withPictures.prevInputs).toEqual(plain.prevInputs);
    expect(withPictures.prevOutputs.end.imageData.byteLength).toBe(12 * 8 * 4);
    expect(plain.previews).toBeUndefined();
  });

  it.each([false, true])(
    "counts the wait for a single filter's pixels once with stepOutputs=%s",
    async (stepOutputs) => {
      let elapsed = 0;
      const time = vi.spyOn(performance, "now").mockImplementation(() => elapsed);
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 4;
      const ctx = canvas.getContext("2d")!;
      const pixels = ctx.createImageData(4, 4);
      // GPU draws can return immediately and finish at the first readback.
      const read = vi.spyOn(ctx, "getImageData").mockImplementation(() => {
        elapsed += 35;
        return pixels;
      });
      const draw = vi.spyOn(filterIndex.Grayscale, "func").mockImplementation(() => {
        elapsed += 3;
        return canvas;
      });
      try {
        const result = await runWorkerFilterRequest(
          {
            ...baseRequest(),
            imageData: seedImageData(4, 4),
            width: 4,
            height: 4,
            stepOutputs,
            shareFinalOutput: true,
            chain: [{ id: "one", filterName: "Grayscale", displayName: "Grayscale", options: {} }],
          },
          makeCanvas,
        );
        expect(result.stepTimes[0].ms).toBe(38);
        expect(read).toHaveBeenCalledTimes(1);
      } finally {
        draw.mockRestore();
        read.mockRestore();
        time.mockRestore();
      }
    },
  );

  it("runs a non-GL chain end-to-end and reports step timings", async () => {
    const result = await runWorkerFilterRequest(
      {
        ...baseRequest(),
        imageData: seedImageData(4, 4),
        width: 4,
        height: 4,
        chain: [
          {
            id: "grayscale",
            filterName: "Grayscale",
            displayName: "Grayscale",
            options: filterIndex.Grayscale.defaults,
          },
        ],
      },
      makeCanvas,
    );

    expect(result.width).toBe(4);
    expect(result.height).toBe(4);
    expect(result.imageData.byteLength).toBe(4 * 4 * 4);
    expect(result.stepTimes).toHaveLength(1);
    expect(result.stepTimes[0].name).toBe("Grayscale");
    expect(result.prevInputs).toEqual({});
    expect(result.emaMaps).toEqual({});
    // The app still needs this step output for its preview/cache.
    expect(result.prevOutputs.grayscale).toBeDefined();
    expect(result.prevOutputs.grayscale.width).toBe(4);
    expect(result.prevOutputs.grayscale.height).toBe(4);
  });

  it("round-trips only declared EMA history while retaining worker previews", async () => {
    const seen: unknown[] = [];
    filterIndex["Selective worker history"] = {
      name: "Selective worker history",
      history: { ema: true },
      func: (input, options = {}) => {
        seen.push(options._ema);
        expect(options._prevInput).toBeNull();
        expect(options._prevOutput).toBeNull();
        return input;
      },
    };
    try {
      const request = {
        ...baseRequest(),
        imageData: seedImageData(2, 2),
        width: 2,
        height: 2,
        chain: [{ id: "history", filterName: "Selective worker history", displayName: "History" }],
      };
      const first = await runWorkerFilterRequest(request, makeCanvas);
      const second = await runWorkerFilterRequest(
        { ...request, frameIndex: 1, emaMaps: first.emaMaps },
        makeCanvas,
      );
      expect(seen[0]).toBeNull();
      expect(seen[1]).toBeInstanceOf(Float32Array);
      expect(second.prevInputs).toEqual({});
      expect(second.emaMaps.history.byteLength).toBe(2 * 2 * 4 * 4);
      expect(second.prevOutputs.history.width).toBe(2);
    } finally {
      delete filterIndex["Selective worker history"];
    }
  });

  it("draws the GL-unavailable stub for requiresGL filters in jsdom", async () => {
    // "Invert" is requiresGL: true — with no WebGL2 the dispatcher swaps in
    // the amber error tile rather than letting the filter pass-through.
    const result = await runWorkerFilterRequest(
      {
        ...baseRequest(),
        imageData: seedImageData(16, 16),
        width: 16,
        height: 16,
        chain: [
          {
            id: "invert",
            filterName: "Invert",
            displayName: "Invert",
            options: filterIndex.Invert.defaults,
          },
        ],
      },
      makeCanvas,
    );

    expect(result.stepTimes[0].name).toBe("Invert");
    expect(result.stepTimes[0].backend).toMatch(/^GL-unavailable/);
    // Output size matches the stub request — no crash, no size drift.
    expect(result.width).toBe(16);
    expect(result.height).toBe(16);
  });

  it("skips unknown filter names without throwing", async () => {
    const result = await runWorkerFilterRequest(
      {
        ...baseRequest(),
        imageData: seedImageData(2, 2),
        width: 2,
        height: 2,
        chain: [
          {
            id: "fake",
            filterName: "ThisFilterDoesNotExist",
            displayName: "Ghost",
            options: {},
          },
        ],
      },
      makeCanvas,
    );

    expect(result.stepTimes).toHaveLength(0);
    expect(result.width).toBe(2);
  });

  it("applies grayscale preprocessing when convertGrayscale is true", async () => {
    // The preprocess step runs before the chain; easiest smoke is to ask
    // for grayscale + an empty chain and confirm the output is free of
    // non-grayscale pixels (R == G == B per pixel).
    const result = await runWorkerFilterRequest(
      {
        ...baseRequest(),
        imageData: seedImageData(3, 3),
        width: 3,
        height: 3,
        chain: [],
        convertGrayscale: true,
      },
      makeCanvas,
    );

    const pixels = new Uint8ClampedArray(result.imageData);
    let nonGrayscale = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] !== pixels[i + 1] || pixels[i + 1] !== pixels[i + 2]) {
        nonGrayscale += 1;
      }
    }
    expect(nonGrayscale).toBe(0);
  });

  it("releases the request-owned final canvas after copying result buffers", async () => {
    const width = 251;
    const height = 47;
    let requestCanvas: FilterCanvas | undefined;
    resetCanvasPoolStats();
    const result = await runWorkerFilterRequest(
      {
        ...baseRequest(),
        imageData: seedImageData(width, height),
        width,
        height,
        chain: [],
      },
      (w, h) => {
        requestCanvas = takePooledCanvas(w, h) as FilterCanvas;
        return requestCanvas;
      },
    );

    expect(result.imageData.byteLength).toBe(width * height * 4);
    expect(getCanvasPoolStats().releases).toBe(1);
    expect(takePooledCanvas(width, height)).toBe(requestCanvas);
  });

  it("plateaus pooled canvases across repeated grayscale worker requests", async () => {
    const width = 257;
    const height = 59;
    resetCanvasPoolStats();
    for (let index = 0; index < 6; index += 1) {
      await runWorkerFilterRequest(
        {
          ...baseRequest(),
          imageData: seedImageData(width, height),
          width,
          height,
          chain: [],
          convertGrayscale: true,
        },
        (w, h) => takePooledCanvas(w, h) as FilterCanvas,
      );
    }
    expect(getCanvasPoolStats().allocations).toBeLessThanOrEqual(2);
    expect(getCanvasPoolStats().reuses).toBeGreaterThan(0);
  });
});

it("posts playback frames before sampling WebGPU and never queues trials behind a slow one", async () => {
  const gpu = await import("../../packages/ditherer-filters/src/gpu/chain");
  const name = "Sharpen";
  let time = 0;
  const original = filterIndex[name];
  filterIndex[name] = {
    ...original,
    history: {},
    func(input) {
      time += 10;
      return input;
    },
  };
  const trial = vi.spyOn(gpu, "computeChain").mockImplementation(async (req) => {
    time += 1;
    return {
      width: req.width,
      height: req.height,
      // vitest-canvas-mock reads blank pixels from the reference canvas.
      imageData: new ArrayBuffer(req.width * req.height * 4),
      prevInputs: {},
      prevOutputs: {},
      emaMaps: {},
      stepTimes: [{ id: "a", name, ms: 1, backend: "WebGPU" }],
    };
  });
  const replies: string[] = [];
  const reply = vi.spyOn(self, "postMessage").mockImplementation(((
    data: WorkerResponseMessage,
    transfer: Transferable[],
  ) => {
    if (!("result" in data)) return;
    const { result } = structuredClone(data, { transfer });
    expect(result.imageData.byteLength).toBe(128 * 129 * 4);
    replies.push(result.stepTimes[0].backend ?? "");
  }) as typeof self.postMessage);
  vi.useFakeTimers();
  vi.stubGlobal("navigator", { gpu: {} });
  vi.stubGlobal("OffscreenCanvas", function (width: number, height: number) {
    return makeCanvas(width, height);
  });
  const clock = vi.spyOn(performance, "now").mockImplementation(() => time);
  const send = (id: number) =>
    self.onmessage!(
      new MessageEvent("message", {
        data: {
          ...baseRequest(),
          id,
          width: 128,
          height: 129,
          imageData: seedImageData(128, 129),
          webgpu: true,
          webglAcceleration: true,
          isAnimating: true,
          hasVideoInput: true,
          stepOutputs: false,
          chain: [{ id: "a", filterName: name, displayName: name, options: {} }],
        },
      }),
    );
  try {
    // Load the optional module before timing repeated playback requests.
    await runWorkerFilterRequest(
      {
        ...baseRequest(),
        width: 1,
        height: 1,
        webgpu: true,
        chain: [],
        imageData: seedImageData(1, 1),
      },
      makeCanvas,
    );
    for (let i = 0; i < 7; i++) await send(i);
    expect(replies).toHaveLength(7);
    expect(trial).not.toHaveBeenCalled();
    await vi.runAllTimersAsync();
    expect(trial).toHaveBeenCalledTimes(1);
    for (let i = 7; i < 10; i++) {
      await send(i);
      expect(replies.at(-1)).not.toBe("WebGPU");
      await vi.runAllTimersAsync();
    }
    await send(10);
    expect(replies.at(-1)).toBe("WebGPU");
  } finally {
    clock.mockRestore();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    reply.mockRestore();
    trial.mockRestore();
    filterIndex[name] = original;
  }
});

it("holds a transferred editor request until the graphics restoration event", async () => {
  const { watchGL } = await import("gl/lifetime");
  const canvas = new EventTarget();
  const gl = { pixelStorei: vi.fn() } as unknown as WebGL2RenderingContext;
  watchGL(canvas, gl, () => {}, false);
  const reply = vi.spyOn(self, "postMessage").mockImplementation(() => {});
  vi.useFakeTimers();
  vi.stubGlobal("OffscreenCanvas", function (width: number, height: number) {
    return makeCanvas(width, height);
  });
  try {
    canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
    const pending = self.onmessage!(
      new MessageEvent("message", {
        data: {
          ...baseRequest(),
          id: 123,
          progress: true,
          chain: [],
          width: 1,
          height: 1,
          imageData: seedImageData(1, 1),
        },
      }),
    );
    await vi.advanceTimersByTimeAsync(8000);
    expect(reply.mock.calls.map((c) => c[0])).toEqual([{ id: 123, waiting: true }]);
    canvas.dispatchEvent(new Event("webglcontextrestored"));
    await pending;
    expect(reply.mock.lastCall?.[0]).toMatchObject({ id: 123, result: { width: 1, height: 1 } });
  } finally {
    canvas.dispatchEvent(new Event("webglcontextrestored"));
    vi.unstubAllGlobals();
    vi.useRealTimers();
    reply.mockRestore();
  }
});

it("shows a transferred video snapshot before a replacement worker loads its optional GPU code", async () => {
  const original = self.onmessage;
  vi.resetModules();
  vi.useFakeTimers();
  const loading = Promise.withResolvers<Record<string, unknown>>();
  vi.doMock("../../packages/ditherer-filters/src/gpu/route", () => loading.promise);
  vi.stubGlobal("navigator", { gpu: {} });
  const canvas = document.createElement("canvas");
  canvas.width = 3;
  canvas.height = 2;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#4271b2";
  ctx.fillRect(0, 0, 3, 2);
  const request = {
    ...baseRequest(),
    webgpu: true,
    webglAcceleration: true,
    isAnimating: true,
    hasVideoInput: true,
    stepOutputs: false,
    width: 3,
    height: 2,
    imageData: new ArrayBuffer(0),
    inputBitmap: canvas as unknown as ImageBitmap,
    chain: [],
  };
  const fresh = await import("workers/filterWorker");
  const frame = fresh.runWorkerFilterRequest(request, makeCanvas, undefined, () => {});
  try {
    let frameBytes: ArrayBuffer | undefined;
    void frame.then((result) => {
      frameBytes = result.imageData;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(frameBytes).toEqual(ctx.getImageData(0, 0, 3, 2).data.buffer);
  } finally {
    loading.resolve({
      canPresent: () => false,
      render: (_req: unknown, run: (input: unknown) => unknown) => run(_req),
    });
    vi.doUnmock("../../packages/ditherer-filters/src/gpu/route");
    vi.unstubAllGlobals();
    vi.useRealTimers();
    self.onmessage = original;
    await frame;
  }
});
