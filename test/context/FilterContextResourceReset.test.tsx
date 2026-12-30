import React, { act, useContext } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const resourceMocks = vi.hoisted(() => ({
  disposeSharedFilterResources: vi.fn(),
  releaseJpegArtifactFloatTextures: vi.fn(),
  disposeFilterWorker: vi.fn(),
  workerRPC: vi.fn(),
}));

vi.mock("@gyng/ditherer-filters", async () => {
  const actual =
    await vi.importActual<typeof import("@gyng/ditherer-filters")>("@gyng/ditherer-filters");
  return {
    ...actual,
    disposeSharedFilterResources: resourceMocks.disposeSharedFilterResources,
    releaseJpegArtifactFloatTextures: resourceMocks.releaseJpegArtifactFloatTextures,
  };
});

vi.mock("@gyng/ditherer-filters/client", async () => {
  const actual = await vi.importActual<typeof import("@gyng/ditherer-filters/client")>(
    "@gyng/ditherer-filters/client",
  );
  return {
    ...actual,
    USE_WORKER: true,
    disposeFilterWorker: resourceMocks.disposeFilterWorker,
    workerRPC: resourceMocks.workerRPC,
  };
});

import { webGPUAcceleration } from "@src/ui/editorSettings";
import { FilterProvider } from "context/FilterContext";
import { FilterContext, type FilterContextValue } from "context/filterContextValue";
import {
  filterIndex,
  getCanvasPoolStats,
  releasePooledCanvas,
  resetCanvasPoolStats,
  takePooledCanvas,
} from "@gyng/ditherer-filters";
import type { ActionOptionDefinition, FilterDefinition } from "filters/types";
import * as slowFilterRegistry from "utils/slowFilterRegistry";

let latest: FilterContextValue;
const Probe = () => {
  const value = useContext(FilterContext);
  if (!value) throw new Error("FilterContext is missing");
  latest = value;
  return null;
};

afterEach(() => {
  document.body.replaceChildren();
  // Otherwise the next provider starts with this one's chain.
  history.replaceState(null, "", "/");
  vi.restoreAllMocks();
});

describe("FilterProvider processing reset", () => {
  const mountProvider = async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    resourceMocks.workerRPC.mockReset();
    await act(async () => {
      root.render(
        <FilterProvider>
          <Probe />
        </FilterProvider>,
      );
    });
    return root;
  };

  it("uses the current WebGPU preference and starts each new video with pixels", async () => {
    const root = await mountProvider();
    const saved = webGPUAcceleration.read();
    const image = { close: vi.fn() };
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => image),
    );
    const source = async () => {
      const input = document.createElement("canvas");
      input.width = 640;
      input.height = 480;
      const video = document.createElement("video");
      video.pause = vi.fn();
      video.load = vi.fn();
      Object.defineProperty(video, "paused", { value: false });
      await act(async () => latest.actions.loadImage(input, 0, video));
      return async () => {
        await act(async () => latest.actions.filterImageAsync(input));
        return resourceMocks.workerRPC.mock.calls.at(-1)![0];
      };
    };
    try {
      webGPUAcceleration.set(true);
      const draw = await source();
      await act(async () => latest.actions.selectFilter("Invert", filterIndex.Invert));
      resourceMocks.workerRPC.mockImplementation(async (req) => ({
        width: req.width,
        height: req.height,
        imageData: new ArrayBuffer(req.width * req.height * 4),
        bitmapEligible: !!req.webgpu,
        prevOutputs: {},
        prevInputs: {},
        emaMaps: {},
        stepTimes: [],
      }));
      expect((await draw()).inputBitmap).toBeUndefined();
      webGPUAcceleration.set(false);
      const disabled = await draw();
      expect(disabled.webgpu).toBe(false);
      expect(disabled.inputBitmap).toBeUndefined();
      webGPUAcceleration.set(true);
      // The first worker had already offered a bitmap for this chain.
      const replacement = await source();
      expect((await replacement()).inputBitmap).toBeUndefined();
      expect((await replacement()).inputBitmap).toBe(image);
      expect(image.close).toHaveBeenCalledOnce();
    } finally {
      webGPUAcceleration.set(saved);
      vi.unstubAllGlobals();
      await act(async () => root.unmount());
    }
  });

  it("sends a Degauss press only to the chosen step, even if it moves between frames", async () => {
    const root = await mountProvider();
    vi.useFakeTimers();
    const input = document.createElement("canvas");
    input.width = 24;
    input.height = 16;
    const filter = filterIndex["CRT Degauss"];
    const press = filter.optionTypes!.degauss as ActionOptionDefinition;
    resourceMocks.workerRPC.mockImplementation(async (req) => ({
      imageData: req.imageData,
      width: req.width,
      height: req.height,
      prevInputs: {},
      emaMaps: {},
      prevOutputs: {},
      stepTimes: [],
    }));
    const draw = async () => {
      await act(async () => latest.actions.filterImageAsync(input));
      return resourceMocks.workerRPC.mock.lastCall![0];
    };
    try {
      await act(async () => latest.actions.loadImage(input));
      await act(async () => latest.actions.selectFilter(filter.name, filter));
      await act(async () => latest.actions.chainAdd(filter.name, filter));
      await act(async () => latest.actions.chainSetActive(0));
      expect(latest.actions.isAnimating()).toBe(false);
      const fire = () =>
        act(async () =>
          press.action(latest.actions, input, filter.func, { ...filter.options, duration: 6 }),
        );
      await fire();
      const first = await draw();
      expect(first.chain[0].options._crtBurstFrame).toBe(first.frameIndex);
      expect(first.chain[1].options._crtBurstFrame).toBeUndefined();
      expect(latest.state.chain[0].filter.options).not.toHaveProperty("_crtBurstFrame");
      await act(async () => latest.actions.chainReorder(0, 1));
      const next = await draw();
      expect(next.chain[0].options._crtBurstFrame).toBeUndefined();
      expect(next.chain[1].options._crtBurstFrame).toBe(first.frameIndex);
      await act(async () => latest.actions.chainSetActive(1));
      await fire();
      const again = await draw();
      expect(again.chain[1].options._crtBurstFrame).toBe(again.frameIndex);
      expect(again.frameIndex).toBeGreaterThan(first.frameIndex);
      for (let i = 1; i < 6; i++) await draw();
      expect((await draw()).chain[1].options._crtBurstFrame).toBeUndefined();
    } finally {
      await act(async () => root.unmount());
      vi.useRealTimers();
    }
  });

  it("keeps a Degauss press through a busy first draw and slow pulse frames", async () => {
    const root = await mountProvider();
    vi.useFakeTimers();
    const input = document.createElement("canvas");
    input.width = 24;
    input.height = 16;
    const filter = filterIndex["CRT Degauss"];
    const press = filter.optionTypes!.degauss as ActionOptionDefinition;
    const duration = 12;
    resourceMocks.workerRPC.mockImplementation(async (req) => {
      // The first draw outlasts the whole pulse. Even warm draws miss ticks at 20 fps.
      await new Promise<void>((resolve) => setTimeout(resolve, req.frameIndex ? 100 : 1000));
      return {
        imageData: req.imageData,
        width: req.width,
        height: req.height,
        prevInputs: {},
        emaMaps: {},
        prevOutputs: {},
        stepTimes: [],
      };
    });
    try {
      await act(async () => latest.actions.loadImage(input));
      await act(async () => latest.actions.setInputCanvas(input));
      await act(async () => latest.actions.selectFilter(filter.name, filter));
      await act(async () => {
        latest.actions.filterImageAsync(input);
        press.action(latest.actions, input, filter.func, { ...filter.options, duration });
        await vi.advanceTimersByTimeAsync(4000);
      });
      const requests = resourceMocks.workerRPC.mock.calls.map(([req]) => req);
      const pulse = requests.filter((req) => req.chain[0].options._crtBurstFrame !== undefined);
      expect(pulse).toHaveLength(duration);
      expect(pulse.map((req) => req.frameIndex - req.chain[0].options._crtBurstFrame)).toEqual(
        Array.from({ length: duration }, (_, index) => index),
      );
      expect(requests.at(-1).isAnimating).toBe(false);
      expect(latest.actions.isAnimating()).toBe(false);
    } finally {
      await act(async () => root.unmount());
      vi.useRealTimers();
    }
  });

  it("requests only visible video previews and never resumes a still from a thumbnail", async () => {
    const root = await mountProvider();
    const input = document.createElement("canvas");
    input.width = 24;
    input.height = 16;
    const video = document.createElement("video");
    let paused = false;
    Object.defineProperty(video, "paused", { get: () => paused });
    await act(async () => latest.actions.loadImage(input, 0, video));
    await act(async () => latest.actions.chainAdd("Invert", filterIndex.Invert));
    const id = latest.state.chain[0].id;
    const picture = { width: 12, height: 8, imageData: new ArrayBuffer(12 * 8 * 4) };
    resourceMocks.workerRPC.mockImplementation(async (req) => ({
      imageData: req.imageData,
      width: 24,
      height: 16,
      prevInputs: {},
      emaMaps: {},
      prevOutputs: {},
      stepTimes: [],
      ...(req.chain[0].previewSize ? { previews: { [id]: picture } } : {}),
    }));
    const draw = async () => {
      await act(async () => latest.actions.filterImageAsync(input));
      return resourceMocks.workerRPC.mock.calls.at(-1)![0];
    };
    const first = await draw();
    expect(first.stepOutputs).toBe(false);
    expect(first.chain[0].previewSize).toBeUndefined();
    latest.actions.getIntermediatePreview(null, 12);
    latest.actions.getIntermediatePreview(id, 12);
    latest.actions.getIntermediatePreview(id, 6);
    const requested = await draw();
    expect(requested.stepOutputs).toBe(false);
    expect(requested.chain[0].previewSize).toBe(12);
    expect(requested.chain[1].previewSize).toBeUndefined();
    const before = latest.actions.getIntermediatePreview(null, 12);
    expect(before).not.toBe(input);
    expect(before?.width).toBe(12);
    expect((await draw()).chain[0].previewSize).toBeUndefined();
    expect(latest.actions.getIntermediatePreview(id, 6)?.width).toBe(12);
    paused = true;
    const still = await draw();
    expect(still.stepOutputs).toBe(true);
    expect(still.chain[0].id).toBe(id);
    expect(still.width).toBe(24);
    await act(async () => root.unmount());
  });

  it("keeps one display canvas for a still and its shared final step until both let go", async () => {
    const root = await mountProvider();
    const input = document.createElement("canvas");
    input.width = 243;
    input.height = 83;
    await act(async () => latest.actions.loadImage(input));
    const id = latest.state.chain[0].id;
    resourceMocks.workerRPC.mockImplementation(async (req) => ({
      width: req.width,
      height: req.height,
      imageData: req.imageData,
      prevInputs: {},
      emaMaps: {},
      stepTimes: [],
      prevOutputs: {
        [id]: {
          width: req.width,
          height: req.height,
          imageData: req.shareFinalOutput ? req.imageData : req.imageData.slice(0),
        },
      },
    }));
    await act(async () => latest.actions.filterImageAsync(input));
    const displayed = latest.state.outputImage;
    const preview = latest.actions.getIntermediatePreview(id);
    await act(async () => latest.actions.selectFilter("Invert", filterIndex.Invert));
    const held = takePooledCanvas(input.width, input.height);
    await act(async () => latest.actions.filterImageAsync(input));
    const released = takePooledCanvas(input.width, input.height);
    await act(async () => root.unmount());
    expect(preview).toBe(displayed);
    expect(held).not.toBe(displayed);
    expect(released).toBe(displayed);
    releasePooledCanvas(held);
    releasePooledCanvas(released);
  });

  it("recycles video results only after the display hands off to the next frame", async () => {
    const root = await mountProvider();
    const input = document.createElement("canvas");
    input.width = 251;
    input.height = 81;
    const video = document.createElement("video");
    Object.defineProperty(video, "paused", { value: false });
    await act(async () => latest.actions.loadImage(input, 0, video));
    resourceMocks.workerRPC.mockImplementation(async (req) => ({
      width: req.width,
      height: req.height,
      imageData: req.imageData,
      prevInputs: {},
      prevOutputs: {},
      emaMaps: {},
      stepTimes: [],
    }));
    resetCanvasPoolStats();
    for (let frame = 0; frame < 8; frame++) {
      const displayed = latest.state.outputImage;
      await act(async () => latest.actions.filterImageAsync(input));
      expect(latest.state.outputImage).toMatchObject({ width: 251, height: 81 });
      expect(latest.state.outputImage).not.toBe(displayed);
    }
    const pool = getCanvasPoolStats();
    await act(async () => root.unmount());
    expect(pool.allocations).toBeLessThanOrEqual(2);
    expect(pool.reuses).toBeGreaterThanOrEqual(6);
  });

  it("disposes both processing realms on source reset and unmount", async () => {
    const root = await mountProvider();
    resourceMocks.disposeSharedFilterResources.mockClear();
    resourceMocks.disposeFilterWorker.mockClear();

    await act(async () => {
      latest.actions.loadImage(document.createElement("canvas"));
    });
    expect(resourceMocks.disposeSharedFilterResources).toHaveBeenCalledOnce();
    expect(resourceMocks.disposeFilterWorker).toHaveBeenCalledOnce();

    resourceMocks.disposeSharedFilterResources.mockClear();
    resourceMocks.disposeFilterWorker.mockClear();
    await act(async () => root.unmount());
    expect(resourceMocks.disposeSharedFilterResources).toHaveBeenCalledOnce();
    expect(resourceMocks.disposeFilterWorker).toHaveBeenCalledOnce();
  });

  it("releases both realms only when the last JPEG codec user leaves the chain", async () => {
    const root = await mountProvider();
    await act(async () => {
      latest.actions.chainAdd("JPEG Artifact", filterIndex["JPEG Artifact"]);
      latest.actions.chainAdd("Mavica FD7", filterIndex["Mavica FD7"]);
    });
    const jpegId = latest.state.chain.find((entry) => entry.displayName === "JPEG Artifact")?.id;
    const mavicaId = latest.state.chain.find((entry) => entry.displayName === "Mavica FD7")?.id;
    expect(jpegId).toBeTruthy();
    expect(mavicaId).toBeTruthy();
    resourceMocks.releaseJpegArtifactFloatTextures.mockClear();
    resourceMocks.disposeFilterWorker.mockClear();

    await act(async () => latest.actions.chainRemove(jpegId!));
    expect(resourceMocks.releaseJpegArtifactFloatTextures).not.toHaveBeenCalled();
    expect(resourceMocks.disposeFilterWorker).not.toHaveBeenCalled();

    await act(async () => latest.actions.chainRemove(mavicaId!));
    expect(latest.state.chain).toHaveLength(1);
    expect(resourceMocks.releaseJpegArtifactFloatTextures).toHaveBeenCalledOnce();
    expect(resourceMocks.disposeFilterWorker).toHaveBeenCalledOnce();

    await act(async () => root.unmount());
  });

  it("keeps an idle worker warm across option edits", async () => {
    const root = await mountProvider();
    resourceMocks.disposeFilterWorker.mockClear();

    await act(async () => latest.actions.setFilterOption("serpentine", false));

    expect(resourceMocks.disposeFilterWorker).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });

  it("shows the run in progress when a setting changes, and then draws the new value", async () => {
    const root = await mountProvider();
    const answer = (level: number) => ({
      imageData: new Uint8ClampedArray([level, level, level, 255]).buffer,
      width: 1,
      height: 1,
      stepTimes: [],
      prevOutputs: {},
      prevInputs: {},
      emaMaps: {},
    });
    let finishFirst: ((value: unknown) => void) | undefined;
    resourceMocks.workerRPC.mockReturnValueOnce(
      new Promise((resolve) => {
        finishFirst = resolve;
      }),
    );
    resourceMocks.workerRPC.mockResolvedValue(answer(20));
    const input = document.createElement("canvas");
    input.width = 1;
    input.height = 1;
    await act(async () => latest.actions.setInputCanvas(input));
    latest.actions.filterImageAsync(input);
    resourceMocks.disposeFilterWorker.mockClear();

    const { id } = latest.state.chain[0];
    for (const strength of [0.8, 0.5]) {
      await act(async () => {
        latest.actions.chainSetMix(id, { strength });
        latest.actions.filterImageAsync(input);
      });
    }
    expect(resourceMocks.disposeFilterWorker).not.toHaveBeenCalled();
    expect(resourceMocks.workerRPC).toHaveBeenCalledOnce();

    await act(async () => finishFirst?.(answer(10)));
    expect(latest.state.outputImage).toMatchObject({ width: 1, height: 1 });
    await vi.waitFor(() => expect(resourceMocks.workerRPC).toHaveBeenCalledTimes(2));
    expect(resourceMocks.workerRPC.mock.calls[1][0].chain[0].mix).toEqual({ strength: 0.5 });
    await act(async () => root.unmount());
  });

  const pending = () => {
    let resolve!: (value: unknown) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise((onResolve, onReject) => {
      resolve = onResolve;
      reject = onReject;
    });
    return { promise, resolve, reject };
  };
  const pixel = new Uint8ClampedArray([9, 9, 9, 255]);
  const inputPixel = () =>
    Object.assign(document.createElement("canvas"), { width: 1, height: 1 }) as HTMLCanvasElement;

  const success = {
    imageData: pixel.slice().buffer,
    width: 1,
    height: 1,
    stepTimes: [],
    prevOutputs: {},
    prevInputs: {},
    emaMaps: {},
  };

  it("drops the old group timing when a still resumes inside a WebGPU draw", async () => {
    const root = await mountProvider();
    const input = inputPixel();
    await act(async () => {
      latest.actions.selectFilter("Invert", filterIndex.Invert);
      latest.actions.chainAdd("Grayscale", filterIndex.Grayscale);
      latest.actions.chainAdd("Posterize", filterIndex.Posterize);
    });
    const [first, middle, last] = latest.state.chain.map(({ id, displayName: name }) => ({
      id,
      name,
    }));
    const frame = { width: 1, height: 1, imageData: pixel.slice().buffer };
    const posterize = { ...last, backend: "WebGL2", ms: 2 };
    resourceMocks.workerRPC
      .mockResolvedValueOnce({
        ...success,
        prevOutputs: { [first.id]: frame, [middle.id]: frame, [last.id]: frame },
        stepTimes: [
          { ...first, backend: "WebGPU", ms: 9, groupSize: 3, budgetMs: 0 },
          { ...middle, backend: "Fused", ms: 0, budgetMs: 9 },
          { ...last, backend: "Fused", ms: 0 },
        ],
      })
      .mockResolvedValueOnce({
        ...success,
        prevOutputs: { [last.id]: frame },
        stepTimes: [posterize],
      });
    await act(async () => latest.actions.filterImageAsync(input));
    await act(async () => latest.actions.setFilterOption("levels", 6, 2));
    await act(async () => latest.actions.filterImageAsync(input));
    expect(resourceMocks.workerRPC.mock.calls[1][0].chain).toHaveLength(1);
    expect(latest.state.stepTimes).toEqual([
      { ...first, ms: 0, cached: true },
      { ...middle, ms: 0, cached: true },
      posterize,
    ]);
    await act(async () => root.unmount());
  });

  const crash = Object.assign(new Error("Worker crashed"), {
    name: "WorkerFailure",
    startup: false,
    step: 0,
  });
  const stall = Object.assign(new Error("Worker timeout after 5000ms"), {
    name: "WorkerFailure",
    startup: false,
    step: 0,
  });
  const startup = Object.assign(new Error("Worker crashed"), {
    name: "WorkerFailure",
    startup: true,
  });
  const withWorker = async (
    test: (input: HTMLCanvasElement, main: ReturnType<typeof vi.fn>) => Promise<void>,
  ) => {
    const root = await mountProvider();
    const input = inputPixel();
    const main = vi.fn((image) => image);
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
    await act(async () =>
      latest.actions.chainReplace(latest.state.chain[0].id, "Lengthy", {
        name: "Lengthy",
        options: {},
        defaults: {},
        optionTypes: {},
        func: main,
      }),
    );
    await act(async () => latest.actions.setInputCanvas(input));
    vi.useFakeTimers();
    try {
      await test(input, main);
    } finally {
      await act(async () => root.unmount());
      vi.useRealTimers();
    }
  };
  const draw = (input: HTMLCanvasElement) =>
    act(async () => latest.actions.filterImageAsync(input));
  const elapsed = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });

  it("requests progress and recovers a video from one crash, resetting the count on success", () =>
    withWorker(async (input, main) => {
      const video = document.createElement("video");
      await act(async () => latest.actions.loadImage(input, 0, video));
      for (let i = 1; i <= 2; i++) {
        resourceMocks.workerRPC.mockRejectedValueOnce(crash).mockResolvedValueOnce(success);
        const before = latest.state.outputImage;
        await draw(input);
        expect(latest.state.outputImage).toBe(before);
        await elapsed(300);
        expect(latest.state.outputImage).not.toBe(before);
        expect(resourceMocks.workerRPC).toHaveBeenCalledTimes(2 * i);
        expect(resourceMocks.workerRPC.mock.lastCall?.[0]).toMatchObject({
          progress: true,
          hasVideoInput: true,
        });
      }
      expect(main).not.toHaveBeenCalled();
    }));

  it("uses the main thread when the worker never starts, including later video frames", () =>
    withWorker(async (input, main) => {
      await act(async () => latest.actions.loadImage(input, 0, document.createElement("video")));
      resourceMocks.workerRPC.mockRejectedValue(startup);
      await draw(input);
      await elapsed(900);
      expect(main).toHaveBeenCalledOnce();
      expect(latest.state.outputImage).toBe(input);
      await draw(input);
      expect(main).toHaveBeenCalledTimes(2);
      expect(resourceMocks.workerRPC).toHaveBeenCalledTimes(2);
    }));

  it.each([
    [stall, stall],
    [stall, startup],
    [crash, crash],
  ])("stops repeated %s, protects export and resumes after an edit", (first, last) =>
    withWorker(async (input, main) => {
      await act(async () => latest.actions.loadImage(input, 0, document.createElement("video")));
      resourceMocks.workerRPC.mockRejectedValueOnce(first).mockRejectedValue(last);
      await draw(input);
      await elapsed(600);
      for (let i = 0; i < 5; i++) await draw(input);
      expect(resourceMocks.workerRPC).toHaveBeenCalledTimes(2);
      expect(latest.filterError).toMatch(/Lengthy.*turn off/i);
      await expect(
        latest.actions.renderFrameForExport(input, { sessionId: "export" }),
      ).rejects.toThrow("Lengthy");
      expect(main).not.toHaveBeenCalled();
      await act(async () => latest.actions.setFilterOption("amount", 2));
      resourceMocks.workerRPC.mockResolvedValue(success);
      await draw(input);
      expect(latest.filterError).toBeFalsy();
      expect(latest.state.outputImage).toBeTruthy();
    }),
  );

  it("gives an edit during the retry its own chance to recover", () =>
    withWorker(async (input, main) => {
      const retry = pending();
      resourceMocks.workerRPC
        .mockRejectedValueOnce(stall)
        .mockReturnValueOnce(retry.promise)
        .mockRejectedValueOnce(crash)
        .mockResolvedValueOnce(success);
      await draw(input);
      await elapsed(200);
      await act(async () => latest.actions.setFilterOption("amount", 3));
      await draw(input);
      await act(async () => retry.reject(stall));
      await elapsed(300);
      expect(latest.state.outputImage).toBeTruthy();
      expect(resourceMocks.workerRPC).toHaveBeenCalledTimes(4);
      expect(main).not.toHaveBeenCalled();
    }));

  it("drops retry state on a new picture and on chain changes", () =>
    withWorker(async (input, main) => {
      resourceMocks.workerRPC.mockRejectedValue(stall);
      await draw(input);
      await elapsed(200);
      await act(async () => latest.actions.loadImage(inputPixel()));
      await draw(input);
      await elapsed(200);
      await act(async () => latest.actions.chainAdd("Invert", filterIndex.Invert));
      resourceMocks.workerRPC.mockRejectedValueOnce(crash).mockResolvedValue(success);
      await draw(input);
      await elapsed(400);
      expect(resourceMocks.workerRPC).toHaveBeenCalledTimes(6);
      expect(latest.state.outputImage).toBeTruthy();
      expect(main).not.toHaveBeenCalled();
    }));

  it("keeps the previous result while the worker waits for graphics, without spending its crash retry", () =>
    withWorker(async (input, main) => {
      resourceMocks.workerRPC.mockResolvedValueOnce(success);
      await draw(input);
      const before = latest.state.outputImage;
      const waiting = pending();
      resourceMocks.workerRPC.mockRejectedValueOnce(crash).mockReturnValueOnce(waiting.promise);
      await draw(input);
      await elapsed(8000);
      expect(latest.state.outputImage).toBe(before);
      expect(resourceMocks.workerRPC).toHaveBeenCalledTimes(3);
      await act(async () => waiting.resolve(success));
      expect(latest.state.outputImage).not.toBe(before);
      expect(main).not.toHaveBeenCalled();
    }));
  it.each([
    Object.assign(new Error("Worker timeout"), { name: "WorkerFailure" }),
    new Error("Graphics context interrupted"),
  ])(
    "keeps the last editor pixels and retries %s without running the failed filter here",
    async (failure) => {
      const root = await mountProvider();
      const input = inputPixel();
      const success = {
        imageData: pixel.slice().buffer,
        width: 1,
        height: 1,
        stepTimes: [],
        prevOutputs: {},
        prevInputs: {},
        emaMaps: {},
      };
      resourceMocks.workerRPC.mockResolvedValueOnce(success);
      await act(async () => latest.actions.filterImageAsync(input));
      const first = latest.state.outputImage;
      expect(first).toBeTruthy();
      vi.useFakeTimers();
      try {
        resourceMocks.workerRPC.mockRejectedValueOnce(failure).mockResolvedValueOnce(success);
        await act(async () => latest.actions.filterImageAsync(inputPixel()));
        expect(latest.state.outputImage).toBe(first);
        await act(async () => vi.advanceTimersByTimeAsync(200));
        expect(resourceMocks.workerRPC).toHaveBeenCalledTimes(3);
        expect(latest.state.outputImage).not.toBe(first);
      } finally {
        vi.useRealTimers();
        await act(async () => root.unmount());
      }
    },
  );

  it("tells the worker whether the picture is a video", async () => {
    const root = await mountProvider();
    const input = inputPixel();
    resourceMocks.workerRPC.mockReturnValue(new Promise(() => {}));
    await act(async () => latest.actions.loadImage(input, 0, document.createElement("video")));
    await act(async () => latest.actions.filterImageAsync(input));

    expect(resourceMocks.workerRPC.mock.lastCall?.[0]).toMatchObject({ hasVideoInput: true });
    await act(async () => root.unmount());
  });

  it("does not reuse steps drawn with a setting that changed during the run", async () => {
    const root = await mountProvider();
    const input = inputPixel();
    await act(async () => latest.actions.chainAdd("Invert", filterIndex.Invert));
    await act(async () => latest.actions.setInputCanvas(input));
    const [first, second] = latest.state.chain;
    const run = pending();
    resourceMocks.workerRPC.mockReturnValueOnce(run.promise);
    resourceMocks.workerRPC.mockReturnValue(new Promise(() => {}));
    latest.actions.filterImageAsync(input);

    await act(async () => latest.actions.chainSetMix(first.id, { strength: 0.5 }));
    await act(async () =>
      run.resolve({
        imageData: pixel.slice().buffer,
        width: 1,
        height: 1,
        stepTimes: [],
        prevOutputs: Object.fromEntries(
          [first, second].map(({ id }) => [
            id,
            { imageData: pixel.slice().buffer, width: 1, height: 1 },
          ]),
        ),
        prevInputs: {},
        emaMaps: {},
      }),
    );
    await act(async () => latest.actions.chainSetMix(second.id, { strength: 0.5 }));
    latest.actions.filterImageAsync(input);

    const [again] =
      resourceMocks.workerRPC.mock.calls[resourceMocks.workerRPC.mock.calls.length - 1];
    expect(again.chain.map((entry: { id: string }) => entry.id)).toEqual([first.id, second.id]);
    await act(async () => root.unmount());
  });

  it("does not try a failed setting again once it has changed", async () => {
    const root = await mountProvider();
    const input = inputPixel();
    await act(async () => latest.actions.setInputCanvas(input));
    const run = pending();
    resourceMocks.workerRPC.mockReturnValueOnce(run.promise);
    resourceMocks.workerRPC.mockReturnValue(new Promise(() => {}));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    latest.actions.filterImageAsync(input);
    await act(async () => {
      latest.actions.chainSetMix(latest.state.chain[0].id, { strength: 0.5 });
      latest.actions.filterImageAsync(input);
    });
    await act(async () => run.reject(new Error("Worker timeout")));

    expect(resourceMocks.workerRPC).toHaveBeenCalledTimes(2);
    expect(resourceMocks.workerRPC.mock.calls[1][0].chain[0].mix).toEqual({ strength: 0.5 });
    expect(error).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });

  it("gives up on a slow run some time after its setting has changed", async () => {
    const root = await mountProvider();
    const input = inputPixel();
    await act(async () => latest.actions.setInputCanvas(input));
    const answer = {
      imageData: pixel.slice().buffer,
      width: 1,
      height: 1,
      stepTimes: [],
      prevOutputs: {},
      prevInputs: {},
      emaMaps: {},
    };
    resourceMocks.workerRPC.mockResolvedValueOnce(answer);
    await act(async () => latest.actions.filterImageAsync(input));
    resourceMocks.workerRPC.mockReturnValue(new Promise(() => {}));
    resourceMocks.disposeFilterWorker.mockClear();
    vi.useFakeTimers();
    try {
      await act(async () => {
        latest.actions.filterImageAsync(input);
        latest.actions.chainSetMix(latest.state.chain[0].id, { strength: 0.5 });
        latest.actions.filterImageAsync(input);
      });
      await act(async () => vi.advanceTimersByTime(2000));
      expect(resourceMocks.disposeFilterWorker).not.toHaveBeenCalled();
      await act(async () => vi.advanceTimersByTime(1000));
      expect(resourceMocks.disposeFilterWorker).toHaveBeenCalledOnce();
      expect(resourceMocks.workerRPC).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
    await act(async () => root.unmount());
  });

  it("ignores a disposed worker rejection and accepts work from the fresh generation", async () => {
    const root = await mountProvider();
    let rejectPending: ((error: Error) => void) | undefined;
    resourceMocks.workerRPC.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectPending = reject;
      }),
    );
    const staleInput = document.createElement("canvas");
    staleInput.width = 1;
    staleInput.height = 1;
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);

    latest.actions.filterImageAsync(staleInput);
    expect(resourceMocks.workerRPC).toHaveBeenCalledOnce();
    await act(async () => {
      latest.actions.loadImage(document.createElement("canvas"));
      rejectPending?.(new Error("Filter worker disposed"));
      await Promise.resolve();
    });
    expect(error).not.toHaveBeenCalledWith(
      "Worker failed, falling back to main thread:",
      expect.anything(),
    );

    resourceMocks.workerRPC.mockResolvedValueOnce({
      imageData: new Uint8ClampedArray(4).buffer,
      width: 1,
      height: 1,
      stepTimes: [],
      prevOutputs: {},
      prevInputs: {},
      emaMaps: {},
    });
    await act(async () => {
      latest.actions.filterImageAsync(staleInput);
      await Promise.resolve();
    });
    expect(resourceMocks.workerRPC).toHaveBeenCalledTimes(2);
    expect(latest.state.outputImage).toMatchObject({ width: 1, height: 1 });

    await act(async () => root.unmount());
  });

  it("drops an async main-thread fallback that resolves after worker disposal", async () => {
    const root = await mountProvider();
    let resolveFallback: ((canvas: HTMLCanvasElement) => void) | undefined;
    const staleOutput = document.createElement("canvas");
    staleOutput.width = 7;
    staleOutput.height = 5;
    const temporalSnapshots: Record<string, unknown>[] = [];
    const asyncFilter: FilterDefinition = {
      name: "Deferred fallback",
      func: (filterInput, options = {}) => {
        temporalSnapshots.push({
          prevOutput: options._prevOutput,
          prevInput: options._prevInput,
          ema: options._ema,
        });
        if (temporalSnapshots.length === 1) {
          return new Promise<HTMLCanvasElement>((resolve) => {
            resolveFallback = resolve;
          });
        }
        const output = document.createElement("canvas");
        output.width = filterInput.width;
        output.height = filterInput.height;
        return output;
      },
      options: {},
      defaults: {},
      optionTypes: {},
    };
    await act(async () => {
      latest.actions.chainReplace(latest.state.chain[0].id, asyncFilter.name, asyncFilter);
    });
    const entryId = latest.state.chain[0].id;
    resourceMocks.workerRPC.mockRejectedValueOnce(new Error("injected worker failure"));
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const input = document.createElement("canvas");
    input.width = 1;
    input.height = 1;

    latest.actions.filterImageAsync(input);
    await act(async () => {
      await Promise.resolve();
    });
    expect(resolveFallback).toBeTypeOf("function");
    await act(async () => {
      latest.actions.loadImage(document.createElement("canvas"));
      resolveFallback?.(staleOutput);
      await Promise.resolve();
    });

    expect(error).toHaveBeenCalledWith(
      "Worker failed, falling back to main thread:",
      expect.any(Error),
    );
    expect(latest.state.outputImage).not.toBe(staleOutput);
    expect(latest.actions.getIntermediatePreview(entryId)).toBeNull();

    resourceMocks.workerRPC.mockRejectedValueOnce(new Error("second worker failure"));
    await act(async () => {
      latest.actions.filterImageAsync(input);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(temporalSnapshots[1]).toEqual({ prevOutput: null, prevInput: null, ema: null });

    resourceMocks.workerRPC.mockRejectedValueOnce(new Error("third worker failure"));
    await act(async () => {
      latest.actions.filterImageAsync(input);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(temporalSnapshots[2]?.prevOutput).toBeInstanceOf(Uint8ClampedArray);
    expect(temporalSnapshots[2]?.prevInput).toBeInstanceOf(Uint8ClampedArray);
    expect(temporalSnapshots[2]?.ema).toBeInstanceOf(Float32Array);
    await act(async () => root.unmount());
  });

  it("contains a rejected main-thread fallback and accepts the next worker request", async () => {
    const root = await mountProvider();
    const width = 277;
    const height = 79;
    const failingFilter: FilterDefinition = {
      name: "Rejected fallback stage",
      func: () => {
        const output = takePooledCanvas(width, height) as HTMLCanvasElement;
        vi.spyOn(output.getContext("2d")!, "getImageData").mockImplementationOnce(() => {
          throw new Error("injected fallback output snapshot failure");
        });
        return output;
      },
      options: {},
      defaults: {},
      optionTypes: {},
    };
    await act(async () => {
      latest.actions.chainReplace(latest.state.chain[0].id, failingFilter.name, failingFilter);
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    resourceMocks.workerRPC.mockRejectedValueOnce(new Error("injected worker failure"));
    resetCanvasPoolStats();
    const input = document.createElement("canvas");
    input.width = width;
    input.height = height;
    latest.actions.filterImageAsync(input);
    await vi.waitFor(() =>
      expect(error).toHaveBeenCalledWith("Main-thread worker fallback failed:", expect.any(Error)),
    );
    expect(getCanvasPoolStats().releases).toBeGreaterThan(0);

    resourceMocks.workerRPC.mockResolvedValueOnce({
      imageData: new Uint8ClampedArray(width * height * 4).buffer,
      width,
      height,
      stepTimes: [],
      prevOutputs: {},
      prevInputs: {},
      emaMaps: {},
    });
    await act(async () => {
      latest.actions.filterImageAsync(input);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(resourceMocks.workerRPC).toHaveBeenCalledTimes(2);
    expect(latest.state.outputImage).toMatchObject({ width, height });
    await act(async () => root.unmount());
  });

  it("keeps cached previews and temporal state unchanged when a worker result is malformed", async () => {
    const root = await mountProvider();
    const width = 263;
    const height = 59;
    let resolveFallback: ((canvas: HTMLCanvasElement) => void) | undefined;
    let fallbackPreviousOutputLength: number | undefined;
    const firstFilter: FilterDefinition = {
      name: "Worker transaction prefix",
      func: (input) => input,
      options: {},
      defaults: {},
      optionTypes: {},
    };
    const suffixFilter: FilterDefinition = {
      name: "Worker transaction suffix",
      func: (input, options = {}) => {
        fallbackPreviousOutputLength =
          options._prevOutput instanceof Uint8ClampedArray ? options._prevOutput.length : undefined;
        return new Promise<HTMLCanvasElement>((resolve) => {
          resolveFallback = () => resolve(input as HTMLCanvasElement);
        });
      },
      options: { amount: 1 },
      defaults: { amount: 1 },
      optionTypes: { amount: { type: "RANGE", range: [0, 2], default: 1 } },
    };
    await act(async () => {
      latest.actions.chainReplace(latest.state.chain[0].id, firstFilter.name, firstFilter);
      latest.actions.chainAdd(suffixFilter.name, suffixFilter);
    });
    const [prefixId, suffixId] = latest.state.chain.map((entry) => entry.id);
    const validPixels = width * height * 4;
    const validFrame = { imageData: new Uint8ClampedArray(validPixels).buffer, width, height };
    resourceMocks.workerRPC.mockResolvedValueOnce({
      imageData: new Uint8ClampedArray(validPixels).buffer,
      width,
      height,
      stepTimes: [],
      prevOutputs: { [prefixId]: validFrame, [suffixId]: validFrame },
      prevInputs: {},
      emaMaps: {},
    });
    const input = document.createElement("canvas");
    input.width = width;
    input.height = height;
    await act(async () => {
      latest.actions.filterImageAsync(input);
      await Promise.resolve();
      await Promise.resolve();
    });
    const cachedPrefix = latest.actions.getIntermediatePreview(prefixId)!;
    expect(cachedPrefix).toBeInstanceOf(HTMLCanvasElement);

    await act(async () => latest.actions.setFilterOption("amount", 2, 1));
    expect(latest.actions.getIntermediatePreview(prefixId)).toBe(cachedPrefix);
    const cachedPrefixContext = cachedPrefix.getContext("2d")!;
    const originalCachedPrefixWrite = cachedPrefixContext.putImageData.bind(cachedPrefixContext);
    const cachedPrefixWrite = vi.fn(originalCachedPrefixWrite);
    cachedPrefixContext.putImageData = cachedPrefixWrite;
    resourceMocks.workerRPC.mockResolvedValueOnce({
      imageData: new Uint8ClampedArray(validPixels).buffer,
      width,
      height,
      stepTimes: [],
      prevOutputs: {
        [prefixId]: validFrame,
        [suffixId]: { imageData: new Uint8ClampedArray(8).buffer, width: 2, height: 2 },
      },
      prevInputs: {},
      emaMaps: {},
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    resetCanvasPoolStats();
    latest.actions.filterImageAsync(input);
    await vi.waitFor(() => expect(resolveFallback).toBeTypeOf("function"));

    expect(cachedPrefixWrite).not.toHaveBeenCalled();
    expect(latest.actions.getIntermediatePreview(prefixId)).toBe(cachedPrefix);
    expect(fallbackPreviousOutputLength).toBe(validPixels);
    expect(getCanvasPoolStats().releases).toBeGreaterThanOrEqual(2);
    expect(error).toHaveBeenCalledWith(
      "Worker failed, falling back to main thread:",
      expect.any(Error),
    );

    await act(async () => {
      resolveFallback?.(input);
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => root.unmount());
  });

  it("releases worker transaction canvases when result putImageData rejects", async () => {
    const root = await mountProvider();
    const width = 271;
    const height = 67;
    const passFilter: FilterDefinition = {
      name: "Worker putImageData fallback",
      func: (input) => input,
      options: {},
      defaults: {},
      optionTypes: {},
    };
    await act(async () => {
      latest.actions.chainReplace(latest.state.chain[0].id, passFilter.name, passFilter);
    });
    resourceMocks.workerRPC.mockResolvedValueOnce({
      imageData: new Uint8ClampedArray(width * height * 4).buffer,
      width,
      height,
      stepTimes: [],
      prevOutputs: {},
      prevInputs: {},
      emaMaps: {},
    });
    const input = document.createElement("canvas");
    input.width = width;
    input.height = height;
    const createElement = document.createElement.bind(document);
    let injected = false;
    vi.spyOn(document, "createElement").mockImplementation(((
      tagName: string,
      options?: ElementCreationOptions,
    ) => {
      const element = createElement(tagName, options);
      if (tagName === "canvas" && !injected) {
        injected = true;
        vi.spyOn(
          (element as HTMLCanvasElement).getContext("2d")!,
          "putImageData",
        ).mockImplementationOnce(() => {
          throw new Error("injected worker putImageData failure");
        });
      }
      return element;
    }) as typeof document.createElement);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    resetCanvasPoolStats();

    expect(() => latest.actions.filterImageAsync(input)).not.toThrow();
    await vi.waitFor(() =>
      expect(error).toHaveBeenCalledWith(
        "Worker failed, falling back to main thread:",
        expect.any(Error),
      ),
    );
    await vi.waitFor(() => expect(latest.state.outputImage).toBe(input));
    expect(getCanvasPoolStats().releases).toBeGreaterThanOrEqual(1);
    await act(async () => root.unmount());
  });

  it("does not commit worker previews or temporal maps before timing bookkeeping succeeds", async () => {
    const root = await mountProvider();
    const width = 267;
    const height = 61;
    const pixelCount = width * height * 4;
    let resolveFallback: ((canvas: HTMLCanvasElement) => void) | undefined;
    let fallbackTemporal: Record<string, unknown> | undefined;
    const fallbackFilter: FilterDefinition = {
      name: "Worker timing fallback",
      func: (input, options = {}) => {
        fallbackTemporal = {
          prevOutput: options._prevOutput,
          prevInput: options._prevInput,
          ema: options._ema,
        };
        return new Promise<HTMLCanvasElement>((resolve) => {
          resolveFallback = () => resolve(input as HTMLCanvasElement);
        });
      },
      options: {},
      defaults: {},
      optionTypes: {},
    };
    await act(async () => {
      latest.actions.chainReplace(latest.state.chain[0].id, fallbackFilter.name, fallbackFilter);
    });
    const entryId = latest.state.chain[0].id;
    resourceMocks.workerRPC.mockResolvedValueOnce({
      imageData: new Uint8ClampedArray(pixelCount).buffer,
      width,
      height,
      stepTimes: [{ name: fallbackFilter.name, filterName: fallbackFilter.name, ms: 1 }],
      prevOutputs: {
        [entryId]: { imageData: new Uint8ClampedArray(pixelCount).buffer, width, height },
      },
      prevInputs: { [entryId]: new Uint8ClampedArray(pixelCount).buffer },
      emaMaps: { [entryId]: new Float32Array(pixelCount).buffer },
    });
    vi.spyOn(slowFilterRegistry, "recordFilterStepMs").mockImplementationOnce(() => {
      throw new Error("injected worker timing failure");
    });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const input = document.createElement("canvas");
    input.width = width;
    input.height = height;
    resetCanvasPoolStats();

    latest.actions.filterImageAsync(input);
    await vi.waitFor(() => expect(resolveFallback).toBeTypeOf("function"));
    expect(latest.actions.getIntermediatePreview(entryId)).toBeNull();
    expect(fallbackTemporal).toEqual({ prevOutput: null, prevInput: null, ema: null });
    expect(getCanvasPoolStats().releases).toBeGreaterThanOrEqual(2);

    await act(async () => {
      resolveFallback?.(input);
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => root.unmount());
  });

  it("contains synchronous worker option serialization failure and accepts the next request", async () => {
    const root = await mountProvider();
    const passFilter: FilterDefinition = {
      name: "Worker serialization fallback",
      func: (input) => input,
      options: {},
      defaults: {},
      optionTypes: {},
    };
    await act(async () => {
      latest.actions.chainReplace(latest.state.chain[0].id, passFilter.name, passFilter);
    });
    Object.defineProperty(latest.state.chain[0].filter.options!, "injected", {
      configurable: true,
      enumerable: true,
      get: () => {
        throw new Error("injected worker serialization failure");
      },
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const input = document.createElement("canvas");
    input.width = 1;
    input.height = 1;

    expect(() => latest.actions.filterImageAsync(input)).not.toThrow();
    await vi.waitFor(() =>
      expect(error).toHaveBeenCalledWith("Main-thread worker fallback failed:", expect.any(Error)),
    );
    expect(resourceMocks.workerRPC).not.toHaveBeenCalled();

    delete latest.state.chain[0].filter.options!.injected;
    resourceMocks.workerRPC.mockResolvedValueOnce({
      imageData: new Uint8ClampedArray(4).buffer,
      width: 1,
      height: 1,
      stepTimes: [],
      prevOutputs: {},
      prevInputs: {},
      emaMaps: {},
    });
    await act(async () => {
      latest.actions.filterImageAsync(input);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(resourceMocks.workerRPC).toHaveBeenCalledOnce();
    expect(latest.state.outputImage).toMatchObject({ width: 1, height: 1 });
    await act(async () => root.unmount());
  });

  it("contains a synchronous workerRPC throw and unpins processing for fallback and retry", async () => {
    const root = await mountProvider();
    const passFilter: FilterDefinition = {
      name: "Synchronous workerRPC fallback",
      func: (input) => input,
      options: {},
      defaults: {},
      optionTypes: {},
    };
    await act(async () => {
      latest.actions.chainReplace(latest.state.chain[0].id, passFilter.name, passFilter);
    });
    resourceMocks.workerRPC.mockImplementationOnce(() => {
      throw new Error("injected synchronous workerRPC failure");
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const input = document.createElement("canvas");
    input.width = 1;
    input.height = 1;

    expect(() => latest.actions.filterImageAsync(input)).not.toThrow();
    await vi.waitFor(() => expect(latest.state.outputImage).toBe(input));
    expect(error).toHaveBeenCalledWith(
      "Worker failed, falling back to main thread:",
      expect.any(Error),
    );

    resourceMocks.workerRPC.mockResolvedValueOnce({
      imageData: new Uint8ClampedArray(4).buffer,
      width: 1,
      height: 1,
      stepTimes: [],
      prevOutputs: {},
      prevInputs: {},
      emaMaps: {},
    });
    await act(async () => {
      latest.actions.filterImageAsync(input);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(resourceMocks.workerRPC).toHaveBeenCalledTimes(2);
    await act(async () => root.unmount());
  });
});
