import React, { act, useContext } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@gyng/ditherer-filters/client", async () => {
  const actual = await vi.importActual<typeof import("@gyng/ditherer-filters/client")>(
    "@gyng/ditherer-filters/client",
  );
  return { ...actual, USE_WORKER: false, disposeFilterWorker: vi.fn() };
});

import { FilterProvider } from "context/FilterContext";
import { FilterContext, type FilterContextValue } from "context/filterContextValue";
import blocks from "filters/glitchBlocks";
import type { FilterDefinition } from "filters/types";
import { setGlobalAudioVizModulation } from "utils/audioVizBridge";
import {
  getCanvasPoolStats,
  releasePooledCanvas,
  resetCanvasPoolStats,
  takePooledCanvas,
} from "@gyng/ditherer-filters";
import * as slowFilterRegistry from "utils/slowFilterRegistry";

let root: Root;
let container: HTMLDivElement;
let latest: FilterContextValue;

const Probe = () => {
  const value = useContext(FilterContext);
  if (!value) throw new Error("FilterContext is missing");
  latest = value;
  return null;
};

const flush = async (operation: () => void | Promise<void>) => {
  await act(async () => {
    await operation();
  });
};

const makeCanvas = (width: number, height = 1) => {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
};

const render = async (input: HTMLCanvasElement) => {
  await flush(async () => {
    latest.actions.filterImageAsync(input);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

const filter = (
  name: string,
  func: FilterDefinition["func"],
  options: Record<string, unknown> = {},
): FilterDefinition => ({
  name,
  func,
  options,
  defaults: options,
  optionTypes: Object.fromEntries(
    Object.keys(options).map((key) => [
      key,
      { type: "RANGE", range: [0, 20], default: options[key] },
    ]),
  ),
});

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  history.replaceState(null, "", "/");
  setGlobalAudioVizModulation("chain", null);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await flush(() =>
    root.render(
      <FilterProvider>
        <Probe />
      </FilterProvider>,
    ),
  );
});

afterEach(async () => {
  await flush(() => root.unmount());
  container.remove();
  setGlobalAudioVizModulation("chain", null);
  vi.restoreAllMocks();
});

describe("FilterProvider cache dependency invalidation", () => {
  it("reuses a still within one Glitch tick and refreshes the chain on the next", async () => {
    let clock = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const before = vi.fn(() => makeCanvas(8));
    const damage = vi.fn(() => makeCanvas(8));
    const stage = {
      ...blocks,
      options: { ...blocks.options, newDamage: "rate", rate: 2 },
      func: damage,
    };
    await flush(() => {
      latest.actions.selectFilter("Before", filter("Before", before));
      latest.actions.chainAdd("Glitch blocks", stage);
      latest.actions.chainAdd(
        "After",
        filter("After", () => makeCanvas(8)),
      );
    });
    const input = makeCanvas(8);
    await render(input);
    clock = 1300;
    await render(input);
    expect(damage).toHaveBeenCalledTimes(1);
    clock = 1500;
    await render(input);
    expect(damage).toHaveBeenCalledTimes(2);
    expect(before).toHaveBeenCalledOnce();
  });

  it("passes both source and slot time through the export session", async () => {
    const seen: unknown[] = [];
    const capture = filter("Capture", (canvas, options) => {
      seen.push([options?._mediaTime, options?._playbackTime]);
      return canvas;
    });
    await flush(() => latest.actions.selectFilter("Capture", capture));
    await latest.actions.renderFrameForExport(makeCanvas(8), {
      sessionId: "clip",
      time: 0.045,
      mediaTime: 0.04,
    });
    expect(seen).toEqual([[0.04, 0.045]]);
  });

  it("keeps a queued output drawable when a picture changes before React commits it", async () => {
    const stage = filter("Queued output", () => takePooledCanvas(237, 33));
    await flush(() => latest.actions.selectFilter(stage.name, stage));
    const id = latest.state.chain[0].id;
    const nextInput = makeCanvas(11);
    let queued: HTMLCanvasElement | null = null;
    await flush(async () => {
      latest.actions.filterImageAsync(makeCanvas(10));
      await vi.waitFor(() => {
        queued = latest.actions.getIntermediatePreview(id);
        expect(queued).toBeTruthy();
      });
      expect(latest.state.outputImage).toBeNull();
      // Resetting for a different picture empties the pool before the
      // pending FILTER_IMAGE reaches the drawing layout effect.
      latest.actions.loadImage(nextInput);
    });
    expect(latest.state.outputImage).toBe(queued);
    expect(latest.state.outputImage).toMatchObject({ width: 237, height: 33 });
    await render(nextInput);
    expect(latest.state.outputImage).not.toBe(queued);
    expect(takePooledCanvas(237, 33)).toBe(queued);
  });

  it("defers a displayed aliased cache canvas until output handoff", async () => {
    const width = 227;
    const height = 31;
    let run = 0;
    const pooledStage = filter("Displayed pooled", () => {
      const output = takePooledCanvas(width, height) as HTMLCanvasElement;
      const red = run++ === 0;
      (output as HTMLCanvasElement & { __testPixel?: string }).__testPixel = red ? "red" : "green";
      return output;
    });
    const aliasStage = filter("Displayed alias", (input) => input);
    await flush(() => {
      latest.actions.selectFilter(pooledStage.name, pooledStage);
      latest.actions.chainAdd(aliasStage.name, aliasStage);
    });
    const input = makeCanvas(1);
    await render(input);
    const displayed = latest.state.outputImage!;
    expect((displayed as HTMLCanvasElement & { __testPixel?: string }).__testPixel).toBe("red");

    resetCanvasPoolStats();
    await flush(() => latest.actions.setLinearize(false));
    const unavailableWhileDisplayed = takePooledCanvas(width, height) as HTMLCanvasElement;
    expect(unavailableWhileDisplayed).not.toBe(displayed);
    expect((displayed as HTMLCanvasElement & { __testPixel?: string }).__testPixel).toBe("red");
    expect(getCanvasPoolStats().releases).toBe(0);
    releasePooledCanvas(unavailableWhileDisplayed);
    const releasesBeforeHandoff = getCanvasPoolStats().releases;

    await render(input);
    expect(latest.state.outputImage).not.toBe(displayed);
    expect(
      (latest.state.outputImage as HTMLCanvasElement & { __testPixel?: string }).__testPixel,
    ).toBe("green");
    expect(getCanvasPoolStats().releases).toBe(releasesBeforeHandoff + 1);
    expect(takePooledCanvas(width, height)).toBe(displayed);

    resetCanvasPoolStats();
    await flush(() => root.unmount());
    expect(getCanvasPoolStats().releases).toBe(1);
    container.remove();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  it("keeps a staged intermediate checked out until a stale deferred chain settles", async () => {
    const width = 229;
    const height = 37;
    let intermediate: HTMLCanvasElement | undefined;
    let resolveSecond: ((canvas: HTMLCanvasElement) => void) | undefined;
    const firstStage = filter("Transactional first", () => {
      intermediate = takePooledCanvas(width, height) as HTMLCanvasElement;
      return intermediate;
    });
    const deferredStage = filter(
      "Transactional deferred",
      () =>
        new Promise<HTMLCanvasElement>((resolve) => {
          resolveSecond = resolve;
        }),
    );
    await flush(() => {
      latest.actions.selectFilter(firstStage.name, firstStage);
      latest.actions.chainAdd(deferredStage.name, deferredStage);
    });
    const firstId = latest.state.chain[0].id;
    latest.actions.filterImageAsync(makeCanvas(1));
    await flush(async () => {
      await Promise.resolve();
    });
    expect(intermediate).toBeTruthy();
    expect(resolveSecond).toBeTypeOf("function");
    expect(latest.actions.getIntermediatePreview(firstId)).toBeNull();

    await flush(() => latest.actions.setLinearize(false));
    const unavailableInFlight = takePooledCanvas(width, height) as HTMLCanvasElement;
    expect(unavailableInFlight).not.toBe(intermediate);
    resolveSecond?.(intermediate!);
    await flush(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(takePooledCanvas(width, height)).toBe(intermediate);
    releasePooledCanvas(unavailableInFlight);
  });

  it("pins a warmed cached prefix until an invalidated deferred suffix settles", async () => {
    const prefixWidth = 269;
    const height = 71;
    let prefix: HTMLCanvasElement | undefined;
    let suffixRuns = 0;
    let resolveSuffix: ((canvas: HTMLCanvasElement) => void) | undefined;
    const prefixFilter = filter("Pinned prefix", () => {
      prefix = takePooledCanvas(prefixWidth, height) as HTMLCanvasElement;
      return prefix;
    });
    const middleFilter = filter(
      "Pinned middle",
      () => takePooledCanvas(prefixWidth + 2, height) as HTMLCanvasElement,
      { amount: 1 },
    );
    const suffixFilter = filter("Pinned suffix", (_input) => {
      suffixRuns += 1;
      if (suffixRuns === 1) return takePooledCanvas(prefixWidth + 4, height) as HTMLCanvasElement;
      return new Promise<HTMLCanvasElement>((resolve) => {
        resolveSuffix = resolve;
      });
    });
    await flush(() => {
      latest.actions.selectFilter(prefixFilter.name, prefixFilter);
      latest.actions.chainAdd(middleFilter.name, middleFilter);
      latest.actions.chainAdd(suffixFilter.name, suffixFilter);
    });
    const input = makeCanvas(1);
    await render(input);
    expect(prefix).toBeTruthy();

    await flush(() => latest.actions.setFilterOption("amount", 2, 1));
    latest.actions.filterImageAsync(input);
    await flush(async () => {
      await Promise.resolve();
    });
    expect(resolveSuffix).toBeTypeOf("function");
    await flush(() => latest.actions.setLinearize(false));

    const unavailableWhilePinned = takePooledCanvas(prefixWidth, height) as HTMLCanvasElement;
    expect(unavailableWhilePinned).not.toBe(prefix);
    resolveSuffix?.(takePooledCanvas(prefixWidth + 2, height) as HTMLCanvasElement);
    await flush(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(takePooledCanvas(prefixWidth, height)).toBe(prefix);
    releasePooledCanvas(unavailableWhilePinned);
  });

  it("automatically reruns static chain output when global chain audio modulation changes", async () => {
    const stage = vi.fn((input: HTMLCanvasElement | OffscreenCanvas) =>
      makeCanvas(input.width + 1),
    );
    const tail = vi.fn((input: HTMLCanvasElement | OffscreenCanvas) => makeCanvas(input.width + 1));
    const stageFilter = filter("Scheduled audio stage", stage, { amount: 1 });
    const tailFilter = filter("Scheduled audio tail", tail);
    const input = makeCanvas(2);
    await flush(() => {
      latest.actions.selectFilter(stageFilter.name, stageFilter);
      latest.actions.chainAdd(tailFilter.name, tailFilter);
      latest.actions.setInputCanvas(input);
    });
    await render(input);

    await flush(async () => {
      setGlobalAudioVizModulation("chain", {
        connections: [{ metric: "beat", target: "amount", weight: 0.5 }],
      });
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(stage).toHaveBeenCalledTimes(2);
    expect(tail).toHaveBeenCalledTimes(2);

    await flush(async () => {
      setGlobalAudioVizModulation("chain", null);
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(stage).toHaveBeenCalledTimes(3);
    expect(tail).toHaveBeenCalledTimes(3);
  });

  it("contains direct main-thread snapshot and step-callback rejection and accepts the next run", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const stage = vi.fn((input: HTMLCanvasElement | OffscreenCanvas) =>
      makeCanvas(input.width + 1),
    );
    const stageFilter = filter("Recoverable direct stage", stage);
    await flush(() => latest.actions.selectFilter(stageFilter.name, stageFilter));
    const input = makeCanvas(3);
    const inputContext = input.getContext("2d")!;
    vi.spyOn(inputContext, "getImageData").mockImplementationOnce(() => {
      throw new Error("injected input snapshot failure");
    });

    await render(input);
    expect(stage).not.toHaveBeenCalled();
    await render(input);
    expect(stage).toHaveBeenCalledOnce();

    vi.spyOn(slowFilterRegistry, "recordFilterStepMs").mockImplementationOnce(() => {
      throw new Error("injected step callback failure");
    });
    await flush(() => latest.actions.setLinearize(false));
    await render(input);
    expect(stage).toHaveBeenCalledTimes(2);
    await render(input);
    expect(stage).toHaveBeenCalledTimes(3);
    expect(latest.state.outputImage).toBeInstanceOf(HTMLCanvasElement);
    expect(error).toHaveBeenCalledWith("Main-thread filter chain failed:", expect.any(Error));
  });

  it("cleans a failed export transaction and allows the session to restart", async () => {
    const width = 271;
    const height = 73;
    let shouldFail = true;
    const stage = filter("Recoverable export stage", () => {
      const output = takePooledCanvas(width, height) as HTMLCanvasElement;
      if (shouldFail) {
        shouldFail = false;
        vi.spyOn(output.getContext("2d")!, "getImageData").mockImplementationOnce(() => {
          throw new Error("injected export output snapshot failure");
        });
      }
      return output;
    });
    await flush(() => latest.actions.selectFilter(stage.name, stage));
    resetCanvasPoolStats();

    await expect(
      latest.actions.renderFrameForExport(makeCanvas(width, height), {
        sessionId: "recoverable-export",
      }),
    ).rejects.toThrow("injected export output snapshot failure");
    const releasesAfterFailure = getCanvasPoolStats().releases;
    expect(releasesAfterFailure).toBeGreaterThanOrEqual(2);

    const recovered = await latest.actions.renderFrameForExport(makeCanvas(width, height), {
      sessionId: "recoverable-export",
      time: 1,
    });
    expect(recovered).toMatchObject({ width, height });
    latest.actions.clearExportSession("recoverable-export");
    expect(getCanvasPoolStats().releases).toBeGreaterThan(releasesAfterFailure);
  });

  it("reuses video results without ever recycling the source on a passthrough", async () => {
    const input = makeCanvas(267, 81);
    const video = document.createElement("video");
    Object.defineProperty(video, "paused", { value: false });
    let passthrough = true;
    const frame = filter("Frame", (source) =>
      passthrough ? source : takePooledCanvas(source.width, source.height),
    );
    await flush(() => {
      latest.actions.loadImage(input, 0, video);
      latest.actions.selectFilter("Frame", frame);
    });
    await render(input);
    expect(latest.state.outputImage).toBe(input);
    passthrough = false;
    resetCanvasPoolStats();
    for (let i = 0; i < 8; i++) {
      const displayed = latest.state.outputImage;
      await render(input);
      expect(latest.state.outputImage).not.toBe(displayed);
      expect(latest.state.outputImage).not.toBe(input);
    }
    expect(getCanvasPoolStats().reuses).toBeGreaterThanOrEqual(6);
  });

  it("waits for one completed frame when comparing steps hovered at different times", async () => {
    const input = makeCanvas(24, 16);
    const video = document.createElement("video");
    Object.defineProperty(video, "paused", { value: false });
    await flush(() => {
      latest.actions.loadImage(input, 0, video);
      latest.actions.selectFilter(
        "First",
        filter("First", () => makeCanvas(24, 16)),
      );
      latest.actions.chainAdd(
        "Second",
        filter("Second", () => makeCanvas(24, 16)),
      );
    });
    const [before, after] = latest.state.chain;
    const preview = latest.actions.getIntermediatePreview;
    preview(before.id, 6);
    await render(input);
    preview(after.id, 6);
    await render(input);
    // A marker may keep its previous sample while a comparison must wait.
    expect(preview(before.id, 6)?.width).toBe(6);
    expect(preview(after.id, 6)?.width).toBe(6);
    expect(preview(before.id, 18, after.id)).toBeNull();
    expect(preview(after.id, 18, before.id)).toBeNull();
    expect(preview(before.id, 18, null)).toBeNull();
    await render(input);
    expect(preview(before.id, 18, after.id)?.width).toBe(18);
    expect(preview(after.id, 18, before.id)?.width).toBe(18);
    expect(preview(null, 18, before.id)?.width).toBe(18);
  });

  it("only copies requested video previews without a worker and restores full steps on pause", async () => {
    const input = makeCanvas(24, 16);
    const video = document.createElement("video");
    let paused = false;
    Object.defineProperty(video, "paused", { get: () => paused });
    const first = vi.fn(() => makeCanvas(24, 16));
    const second = vi.fn((frame: HTMLCanvasElement | OffscreenCanvas) =>
      makeCanvas(frame.width, frame.height),
    );
    await flush(() => {
      latest.actions.loadImage(input, 0, video);
      latest.actions.selectFilter("First", filter("First", first));
      latest.actions.chainAdd("Second", filter("Second", second));
    });
    const [before, after] = latest.state.chain;
    await render(input);
    expect(latest.actions.getIntermediatePreview(before.id, 12)).toBeNull();
    expect(latest.actions.getIntermediatePreview(null, 9)).toBeNull();
    await render(input);
    expect(latest.actions.getIntermediatePreview(before.id, 6)).toMatchObject({
      width: 12,
      height: 8,
    });
    expect(latest.actions.getIntermediatePreview(null, 9)).toMatchObject({ width: 9, height: 6 });
    expect(latest.actions.getIntermediatePreview(after.id, 6)).toBeNull();
    expect(latest.state.outputImage).toMatchObject({ width: 24, height: 16 });
    paused = true;
    await render(input);
    expect(first).toHaveBeenCalledTimes(3);
    expect(latest.actions.getIntermediatePreview(before.id)).toMatchObject({
      width: 24,
      height: 16,
    });
    expect(latest.state.outputImage).toMatchObject({ width: 24, height: 16 });
  });

  it("reruns a paused-video chain when a new frame token redraws the same source canvas", async () => {
    const firstStage = vi.fn((input: HTMLCanvasElement | OffscreenCanvas) =>
      makeCanvas(input.width + 1),
    );
    const secondStage = vi.fn((input: HTMLCanvasElement | OffscreenCanvas) =>
      makeCanvas(input.width + 1),
    );
    const firstFilter = filter("Frame revision first", firstStage);
    const secondFilter = filter("Frame revision second", secondStage);
    await flush(() => {
      latest.actions.selectFilter(firstFilter.name, firstFilter);
      latest.actions.chainAdd(secondFilter.name, secondFilter);
    });

    const createElement = document.createElement.bind(document);
    let video: HTMLVideoElement | undefined;
    vi.spyOn(document, "createElement").mockImplementation(((
      tagName: string,
      options?: ElementCreationOptions,
    ) => {
      const element = createElement(tagName, options);
      if (tagName === "video") {
        video = element as HTMLVideoElement;
        Object.defineProperties(video, {
          readyState: { configurable: true, value: HTMLMediaElement.HAVE_CURRENT_DATA },
          videoWidth: { configurable: true, value: 3 },
          videoHeight: { configurable: true, value: 2 },
          paused: { configurable: true, value: true },
          currentTime: { configurable: true, writable: true, value: 0 },
        });
        video.play = vi.fn().mockResolvedValue(undefined);
        video.pause = vi.fn();
        video.load = vi.fn();
      }
      return element;
    }) as typeof document.createElement);

    const loading = latest.actions.loadVideoFromUrlAsync("test://paused-video", 0);
    expect(video).toBeTruthy();
    await flush(() => {
      video!.onloadedmetadata?.(new Event("loadedmetadata"));
    });
    await loading;
    await flush(() => {
      video!.onloadeddata?.(new Event("loadeddata"));
    });
    const sharedSource = latest.state.inputImage as HTMLCanvasElement;
    await render(sharedSource);
    const previousOutput = latest.state.outputImage;

    await flush(() => {
      video!.currentTime = 1;
      video!.onseeked?.(new Event("seeked"));
    });
    expect(latest.state.inputImage).toBe(sharedSource);
    await render(sharedSource);

    expect(firstStage).toHaveBeenCalledTimes(2);
    expect(secondStage).toHaveBeenCalledTimes(2);
    expect(latest.state.outputImage).not.toBe(previousOutput);
  });

  it("plateaus non-caching multi-stage grayscale export canvases", async () => {
    const width = 263;
    const height = 61;
    const firstFilter = filter(
      "Export pooled first",
      (input) => takePooledCanvas(input.width, input.height) as HTMLCanvasElement,
    );
    const secondFilter = filter(
      "Export pooled second",
      (input) => takePooledCanvas(input.width, input.height) as HTMLCanvasElement,
    );
    await flush(() => {
      latest.actions.selectFilter(firstFilter.name, firstFilter);
      latest.actions.chainAdd(secondFilter.name, secondFilter);
      latest.actions.setConvertGrayscale(true);
    });
    const input = makeCanvas(width, height);
    resetCanvasPoolStats();
    for (let frame = 0; frame < 6; frame += 1) {
      const rendered = await latest.actions.renderFrameForExport(input, {
        sessionId: "pooled-export",
        time: frame,
      });
      expect(rendered).toMatchObject({ width, height });
    }
    latest.actions.clearExportSession("pooled-export");
    expect(getCanvasPoolStats().allocations).toBeLessThanOrEqual(3);
    expect(getCanvasPoolStats().reuses).toBeGreaterThan(0);
  });

  it.each([
    "grayscale",
    "linearize",
    "wasm",
    "webgl",
    "scale",
    "output-scale",
    "scaling-algorithm",
    "input-canvas",
    "global-audio",
  ] as const)("reruns the complete chain after a %s change", async (change) => {
    const firstStage = vi.fn(
      (input: HTMLCanvasElement | OffscreenCanvas, options: Record<string, unknown> = {}) => {
        const runtimeOffset =
          Number(options._linearize === false) +
          Number(options._wasmAcceleration === false) * 2 +
          Number(options._webglAcceleration === false) * 4;
        return makeCanvas(input.width + 10 + runtimeOffset, input.height);
      },
    );
    const secondStage = vi.fn((input: HTMLCanvasElement | OffscreenCanvas) =>
      makeCanvas(input.width + 1, input.height),
    );
    const firstFilter = filter("Cache first", firstStage);
    const secondFilter = filter("Cache second", secondStage);
    await flush(() => {
      latest.actions.selectFilter(firstFilter.name, firstFilter);
      latest.actions.chainAdd(secondFilter.name, secondFilter);
    });
    const originalInput = makeCanvas(2);
    await render(originalInput);
    const previousOutput = latest.state.outputImage;
    const previousWidth = previousOutput?.width;

    let nextInput = originalInput;
    await flush(() => {
      if (change === "grayscale") latest.actions.setConvertGrayscale(true);
      if (change === "linearize") latest.actions.setLinearize(false);
      if (change === "wasm") latest.actions.setWasmAcceleration(false);
      if (change === "webgl") latest.actions.setWebglAcceleration(false);
      if (change === "scale") latest.actions.setScale(0.5);
      if (change === "output-scale") latest.actions.setOutputScale(2);
      if (change === "scaling-algorithm") latest.actions.setScalingAlgorithm("pixelated");
      if (change === "input-canvas") {
        nextInput = makeCanvas(7);
        latest.actions.setInputCanvas(nextInput);
      }
      if (change === "global-audio") {
        setGlobalAudioVizModulation("chain", {
          connections: [{ metric: "beat", target: "amount", weight: 0.5 }],
          normalizedMetrics: ["beat"],
        });
      }
    });
    await render(nextInput);

    expect(firstStage).toHaveBeenCalledTimes(2);
    expect(secondStage).toHaveBeenCalledTimes(2);
    expect(latest.state.outputImage).not.toBe(previousOutput);
    if (["linearize", "wasm", "webgl", "input-canvas"].includes(change)) {
      expect(latest.state.outputImage?.width).not.toBe(previousWidth);
    }
  });

  it.each(["replace", "audio-modulation"] as const)(
    "evicts an edited middle stage and every downstream stage after %s",
    async (change) => {
      const firstStage = vi.fn((input: HTMLCanvasElement | OffscreenCanvas) =>
        makeCanvas(input.width + 1),
      );
      const middleStage = vi.fn((input: HTMLCanvasElement | OffscreenCanvas) =>
        makeCanvas(input.width + 2),
      );
      const replacementStage = vi.fn((input: HTMLCanvasElement | OffscreenCanvas) =>
        makeCanvas(input.width + 6),
      );
      const lastStage = vi.fn((input: HTMLCanvasElement | OffscreenCanvas) =>
        makeCanvas(input.width + 3),
      );
      const firstFilter = filter("Dependency first", firstStage);
      const middleFilter = filter("Dependency middle", middleStage, { amount: 1 });
      const replacementFilter = filter("Dependency replacement", replacementStage, { amount: 1 });
      const lastFilter = filter("Dependency last", lastStage);
      await flush(() => {
        latest.actions.selectFilter(firstFilter.name, firstFilter);
        latest.actions.chainAdd(middleFilter.name, middleFilter);
        latest.actions.chainAdd(lastFilter.name, lastFilter);
      });
      const middleId = latest.state.chain[1].id;
      const input = makeCanvas(1);
      await render(input);
      const previousOutput = latest.state.outputImage;

      await flush(() => {
        if (change === "replace") {
          latest.actions.chainReplace(middleId, replacementFilter.name, replacementFilter);
        } else {
          latest.actions.setChainAudioModulation(middleId, {
            connections: [{ metric: "beat", target: "amount", weight: 0.5 }],
            normalizedMetrics: ["beat"],
          });
        }
      });
      await render(input);

      expect(firstStage).toHaveBeenCalledOnce();
      expect(lastStage).toHaveBeenCalledTimes(2);
      expect(latest.state.outputImage).not.toBe(previousOutput);
      if (change === "replace") {
        expect(middleStage).toHaveBeenCalledOnce();
        expect(replacementStage).toHaveBeenCalledOnce();
        expect(latest.state.outputImage?.width).toBe(11);
      } else {
        expect(middleStage).toHaveBeenCalledTimes(2);
        expect(replacementStage).not.toHaveBeenCalled();
        expect(latest.state.outputImage?.width).toBe(7);
      }
    },
  );
});

it("releases a camera replaced between metadata and the first frame", async () => {
  const video = document.createElement("video");
  video.play = vi.fn().mockResolvedValue(undefined);
  video.pause = vi.fn();
  video.load = vi.fn();
  const create = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation(((name: string) =>
    name === "video" ? video : create(name)) as typeof document.createElement);
  const stop = vi.fn();
  const loading = latest.actions.loadLiveAsync({
    getTracks: () => [{ stop }],
  } as unknown as MediaStream);
  video.onloadedmetadata?.(new Event("loadedmetadata"));
  await loading;
  latest.actions.cancelLoading();
  expect(stop).toHaveBeenCalledOnce();
  expect(video.srcObject).toBeNull();
  expect(video.onloadeddata).toBeNull();
});

it("keeps a slideshow restore pending through metadata and reports a failed first frame", async () => {
  const video = document.createElement("video");
  video.play = vi.fn().mockResolvedValue(undefined);
  video.pause = vi.fn();
  video.load = vi.fn();
  const create = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation(((name: string) =>
    name === "video" ? video : create(name)) as typeof document.createElement);
  const loading = latest.actions.loadVideoFromUrlAsync("test://restore", 0, 1, {
    waitForFrame: true,
  });
  video.onloadedmetadata?.(new Event("loadedmetadata"));
  video.onerror?.(new Event("error"));
  await expect(loading).rejects.toThrow("Failed to decode video");
  expect(video.getAttribute("src")).toBeNull();
});
