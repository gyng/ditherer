import React, { act, useContext } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FilterProvider } from "context/FilterContext";
import { FilterContext, type FilterContextValue } from "context/filterContextValue";
import { filterIndex, filterList } from "@gyng/ditherer-filters";
import type { FilterDefinition } from "filters/types";
import { getGlobalAudioVizModulation, setGlobalAudioVizModulation } from "utils/audioVizBridge";
import { applyAudioModulationToOptions } from "utils/autoViz";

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

const mountProvider = async () => {
  await flush(() =>
    root.render(
      <FilterProvider>
        <Probe />
      </FilterProvider>,
    ),
  );
};

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  history.replaceState(null, "", "/");
  setGlobalAudioVizModulation("chain", null);
  setGlobalAudioVizModulation("screensaver", null);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      readText: vi.fn(),
      writeText: vi.fn().mockResolvedValue(undefined),
    },
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await mountProvider();
});

afterEach(async () => {
  await flush(() => root.unmount());
  container.remove();
  setGlobalAudioVizModulation("chain", null);
  setGlobalAudioVizModulation("screensaver", null);
  vi.restoreAllMocks();
});

describe("FilterProvider action contract", () => {
  it("applies scalar settings and exports a shareable v1 state", async () => {
    await flush(() => {
      latest.actions.setConvertGrayscale(true);
      latest.actions.setLinearize(true);
      latest.actions.setWasmAcceleration(false);
      latest.actions.setWebglAcceleration(false);
      latest.actions.setRandomCycleSeconds(4);
      latest.actions.setScale(0.75);
      latest.actions.setOutputScale(1.5);
      latest.actions.setRealtimeFiltering(false);
      latest.actions.setInputVolume(0.25);
      latest.actions.setInputPlaybackRate(1.5);
      latest.actions.setScalingAlgorithm("pixelated");
    });

    expect(latest.state).toMatchObject({
      convertGrayscale: true,
      linearize: true,
      wasmAcceleration: false,
      webglAcceleration: false,
      randomCycleSeconds: 4,
      scale: 0.75,
      outputScale: 1.5,
      realtimeFiltering: false,
      videoVolume: 0.25,
      videoPlaybackRate: 1.5,
      scalingAlgorithm: "pixelated",
    });

    const exported = JSON.parse(latest.actions.exportState(latest.state));
    expect(exported).toMatchObject({
      convertGrayscale: true,
      linearize: true,
      wasmAcceleration: false,
      r: 4,
    });
    expect(exported).not.toHaveProperty("v");
    expect(latest.actions.getExportUrl(latest.state)).toContain("#!");
  });

  it("mutates a chain through add, reorder, toggle, replace, duplicate, and remove", async () => {
    const initialId = latest.state.chain[0].id;
    await flush(() => latest.actions.chainAdd("Binarize", filterIndex.Binarize));
    const addedId = latest.state.chain[1].id;
    expect(latest.state.chain.map((entry) => entry.displayName)).toEqual([
      "Floyd-Steinberg",
      "Binarize",
    ]);

    await flush(() => {
      latest.actions.chainSetActive(1);
      latest.actions.setFilterOption("threshold", 64, 1);
      latest.actions.chainToggle(addedId);
      latest.actions.chainDuplicate(addedId);
    });
    expect(latest.state.chain).toHaveLength(3);
    expect(latest.state.chain[1].enabled).toBe(false);

    await flush(() => latest.actions.chainReorder(2, 0));
    expect(latest.state.chain[0].displayName).toBe("Binarize");

    await flush(() => latest.actions.chainReplace(initialId, "Grayscale", filterIndex.Grayscale));
    expect(latest.state.chain.some((entry) => entry.displayName === "Grayscale")).toBe(true);

    await flush(() =>
      latest.actions.setChainAudioModulation(addedId, {
        connections: [{ metric: "beat", target: "threshold", weight: 0.5 }],
        normalizedMetrics: ["beat"],
      }),
    );
    expect(
      latest.state.chain.find((entry) => entry.id === addedId)?.audioMod?.connections,
    ).toHaveLength(1);

    await flush(() => latest.actions.chainRemove(addedId));
    expect(latest.state.chain.some((entry) => entry.id === addedId)).toBe(false);
  });

  it("round-trips v2 state and global audio modulation through clipboard and JSON", async () => {
    await flush(() => {
      latest.actions.chainAdd("Binarize", filterIndex.Binarize);
      latest.actions.setFilterOption("thresholdR", 96, 1);
      latest.actions.chainToggle(latest.state.chain[0].id);
    });
    setGlobalAudioVizModulation("chain", {
      connections: [
        { metric: "bass", target: `${latest.state.chain[1].id}:thresholdR`, weight: -0.25 },
      ],
      normalizedMetrics: ["bass"],
    });

    const json = latest.actions.exportState(latest.state);
    const parsed = JSON.parse(json);
    expect(parsed).toMatchObject({ v: 2, chain: expect.any(Array), av: expect.any(Object) });
    expect(parsed.chain.map((entry: { i?: string }) => entry.i)).toEqual(
      latest.state.chain.map((entry) => entry.id),
    );

    latest.actions.copyChainToClipboard();
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining('"v":2'));

    vi.mocked(navigator.clipboard.readText).mockResolvedValue(json);
    await flush(() => latest.actions.pasteChainFromClipboard());
    expect(latest.state.chain).toHaveLength(2);
    expect(latest.state.chain[1].filter.options?.thresholdR).toBe(96);
    const restoredEntry = latest.state.chain[1];
    const restoredGlobal = getGlobalAudioVizModulation("chain");
    expect(restoredGlobal?.connections[0].target).toBe(`${restoredEntry.id}:thresholdR`);
    const modulated = applyAudioModulationToOptions(
      restoredEntry.filter.options ?? {},
      restoredEntry.filter.optionTypes ?? {},
      restoredGlobal!,
      {
        normalize: false,
        rawMetrics: { bass: 1 },
        normalizedMetrics: { bass: 1 },
      } as never,
      restoredEntry.id,
    );
    expect(modulated.thresholdR).not.toBe(96);

    await flush(() =>
      latest.actions.importState(
        JSON.stringify({
          selected: { displayName: "Grayscale", filter: { name: "Grayscale" } },
          convertGrayscale: false,
          linearize: false,
          wasmAcceleration: true,
        }),
      ),
    );
    expect(latest.state.chain[0].displayName).toBe("Grayscale");
  });

  it("round-trips a disabled single entry through v2", async () => {
    const entryId = latest.state.chain[0].id;
    await flush(() => latest.actions.chainToggle(entryId));

    const json = latest.actions.exportState(latest.state);
    expect(JSON.parse(json)).toMatchObject({
      v: 2,
      chain: [{ i: entryId, e: false }],
    });

    await flush(() => latest.actions.importState(json));
    expect(latest.state.chain).toHaveLength(1);
    expect(latest.state.chain[0]).toMatchObject({ id: entryId, enabled: false });
  });

  it("keeps the resolution chosen for a filter, and leaves Auto out", async () => {
    const entryId = latest.state.chain[0].id;
    expect(latest.state.chain[0]).not.toHaveProperty("resolution");
    await flush(() => latest.actions.chainSetResolution(entryId, 0.5));
    const json = latest.actions.exportState(latest.state);
    await flush(() => latest.actions.chainSetResolution(entryId, null));
    expect(latest.state.chain[0]).not.toHaveProperty("resolution");

    await flush(() => latest.actions.importState(json));
    expect(latest.state.chain[0].resolution).toBe(0.5);

    const odd = JSON.parse(json);
    odd.chain[0].s = 40;
    await flush(() => latest.actions.importState(JSON.stringify(odd)));
    expect(latest.state.chain[0]).not.toHaveProperty("resolution");
  });

  it("keeps paint and text in projects and undo steps, but not in looks", async () => {
    const stroke = { kind: "brush" as const, color: "#ff0000", size: 0.1, points: [0.5, 0.5] };
    const layers = [{ id: "a", kind: "paint" as const, x: 0, y: 0, strokes: [stroke] }];
    const blank = latest.actions.exportState(latest.state, { forUndo: true });
    await flush(() => latest.actions.setLayers(layers));
    const token = latest.state.inputFrameToken;
    await flush(() => latest.actions.setLayers([], true));
    expect(latest.state).toMatchObject({ layers, layersDraft: [] });
    expect(latest.state.inputFrameToken).not.toBe(token);

    const look = latest.actions.exportState(latest.state);
    const project = latest.actions.exportState(latest.state, { withLayers: true });
    expect(look).not.toContain("strokes");
    await flush(() => latest.actions.importState(look));
    expect(latest.state.layers).toEqual(layers);
    await flush(() => latest.actions.importState(blank));
    expect(latest.state).toMatchObject({ layers: [], layersDraft: null });
    await flush(() => latest.actions.importState(project));
    expect(latest.state.layers).toEqual(layers);
  });

  it("keeps the strength and mask of a filter, and drops ones that do nothing", async () => {
    const entryId = latest.state.chain[0].id;
    const mix = { strength: 0.4, mask: { by: "dark" as const, at: 0.3, soft: 0.1 } };
    await flush(() => latest.actions.chainSetMix(entryId, mix));
    const json = latest.actions.exportState(latest.state);
    await flush(() => latest.actions.chainSetMix(entryId, { strength: 1 }));
    expect(latest.state.chain[0]).not.toHaveProperty("mix");

    await flush(() => latest.actions.importState(json));
    expect(latest.state.chain[0].mix).toEqual(mix);
    await flush(() => latest.actions.chainDuplicate(entryId));
    expect(latest.state.chain[1].mix).toEqual(mix);
  });

  it("brings back entries that share a filter but start from other settings", async () => {
    const entry = filterList.find(({ displayName }) => displayName === "E-ink (grayscale)")!;
    await flush(() => latest.actions.selectFilter(entry.displayName, entry));
    const { mode } = latest.state.chain[0].filter.options!;
    expect(mode).not.toBe(filterIndex[entry.filter.name].options!.mode);

    await flush(() =>
      latest.actions.importState(latest.actions.exportState(latest.state, { forUndo: true })),
    );
    expect(latest.state.chain[0].displayName).toBe(entry.displayName);
    expect(latest.state.chain[0].filter.options!.mode).toBe(mode);
  });

  it("round-trips single-entry per-entry and ID-qualified global modulation through v2", async () => {
    const entryId = latest.state.chain[0].id;
    await flush(() =>
      latest.actions.setChainAudioModulation(entryId, {
        connections: [{ metric: "beat", target: "temporalBleed", weight: 0.5 }],
        normalizedMetrics: ["beat"],
      }),
    );
    setGlobalAudioVizModulation("chain", {
      connections: [{ metric: "bass", target: `${entryId}:animSpeed`, weight: -0.25 }],
      normalizedMetrics: ["bass"],
    });
    setGlobalAudioVizModulation("screensaver", {
      connections: [{ metric: "beat", target: `${entryId}:voteWindow`, weight: 0.25 }],
      normalizedMetrics: ["beat"],
    });

    const json = latest.actions.exportState(latest.state);
    expect(JSON.parse(json)).toMatchObject({
      v: 2,
      chain: [
        {
          i: entryId,
          m: { c: [{ k: "beat", o: "temporalBleed", w: 0.5 }], z: ["beat"] },
        },
      ],
      av: {
        chain: { m: { c: [{ o: `${entryId}:animSpeed` }] } },
        screensaver: { m: { c: [{ o: `${entryId}:voteWindow` }] } },
      },
    });

    await flush(() => latest.actions.importState(json));
    const restoredEntry = latest.state.chain[0];
    expect(restoredEntry.id).toBe(entryId);
    expect(restoredEntry.audioMod?.connections[0]).toMatchObject({
      target: "temporalBleed",
      weight: 0.5,
    });
    const restoredChainGlobal = getGlobalAudioVizModulation("chain");
    expect(restoredChainGlobal?.connections[0].target).toBe(`${entryId}:animSpeed`);
    expect(getGlobalAudioVizModulation("screensaver")?.connections[0].target).toBe(
      `${entryId}:voteWindow`,
    );

    const modulated = applyAudioModulationToOptions(
      restoredEntry.filter.options ?? {},
      restoredEntry.filter.optionTypes ?? {},
      restoredChainGlobal!,
      {
        normalize: false,
        rawMetrics: { bass: 1 },
        normalizedMetrics: { bass: 1 },
      } as never,
      restoredEntry.id,
    );
    expect(modulated.animSpeed).not.toBe(restoredEntry.filter.options?.animSpeed);
  });

  it("stores custom palettes and handles absent and present video controls", async () => {
    await flush(() => {
      latest.actions.saveCurrentColorPalette("My Palette", [[1, 2, 3, 255]]);
      latest.actions.deleteCurrentColorPalette("My Palette");
      latest.actions.toggleVideo();
    });
    expect(localStorage.getItem("_palette_MyPalette")).toBeNull();

    const play = vi.fn().mockResolvedValue(undefined);
    const pause = vi.fn();
    const video = Object.assign(document.createElement("video"), { play, pause });
    Object.defineProperty(video, "paused", { configurable: true, value: true });
    await flush(() => latest.actions.loadImage(document.createElement("canvas"), 1, video));
    latest.actions.toggleVideo();
    expect(play).toHaveBeenCalledOnce();

    Object.defineProperty(video, "paused", { configurable: true, value: false });
    latest.actions.toggleVideo();
    expect(pause).toHaveBeenCalledOnce();
  });

  it("renders isolated export frames and clears temporal sessions", async () => {
    await expect(
      latest.actions.renderFrameForExport(null, { sessionId: "none" }),
    ).resolves.toBeNull();

    const input = document.createElement("canvas");
    input.width = 4;
    input.height = 3;
    await flush(() => latest.actions.setConvertGrayscale(true));
    const first = await latest.actions.renderFrameForExport(input, {
      sessionId: "export",
      time: 0,
    });
    const second = await latest.actions.renderFrameForExport(input, {
      sessionId: "export",
      time: 1,
    });
    expect(first).toBeInstanceOf(HTMLCanvasElement);
    expect(second).toBeInstanceOf(HTMLCanvasElement);
    expect(first).toMatchObject({ width: 4, height: 3 });
    latest.actions.clearExportSession("export");
    expect(latest.actions.getIntermediatePreview("missing")).toBeNull();
  });

  it("runs synchronous, asynchronous, failing, and unavailable-GL chain steps safely", async () => {
    const makeOutput = (input: HTMLCanvasElement | OffscreenCanvas) => {
      const output = document.createElement("canvas");
      output.width = input.width;
      output.height = input.height;
      return output;
    };
    const syncFilter: FilterDefinition = {
      name: "Test sync",
      func: (input) => makeOutput(input),
      defaults: { amount: 1 },
      options: { amount: 1 },
      optionTypes: { amount: { type: "RANGE", range: [0, 2], default: 1 } },
    };
    const asyncFilter: FilterDefinition = {
      name: "Test async",
      func: async (input) => makeOutput(input),
      defaults: {},
      options: {},
      optionTypes: {},
    };
    const throwingFilter: FilterDefinition = {
      name: "Test failure",
      func: () => {
        throw new Error("expected filter failure");
      },
      defaults: {},
      options: {},
      optionTypes: {},
    };
    const glFilter: FilterDefinition = {
      name: "Test GL only",
      func: () => {
        throw new Error("GL-only function must not run without WebGL2");
      },
      defaults: {},
      options: {},
      optionTypes: {},
      requiresGL: true,
    };
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await flush(() => {
      latest.actions.selectFilter("Test sync", syncFilter);
      latest.actions.chainAdd("Test async", asyncFilter);
      latest.actions.chainAdd("Test failure", throwingFilter);
      latest.actions.chainAdd("Test GL only", glFilter);
    });
    const input = document.createElement("canvas");
    input.width = 5;
    input.height = 4;
    await flush(async () => {
      latest.actions.setInputCanvas(input);
      latest.actions.filterImageAsync(input);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(error).toHaveBeenCalledWith('Filter "Test failure" threw:', expect.any(Error));
    expect(latest.state.outputImage).toBeInstanceOf(HTMLCanvasElement);
    expect(latest.state.outputImage).toMatchObject({ width: 5, height: 4 });
    expect(latest.actions.getIntermediatePreview(latest.state.chain[0].id)).toBeInstanceOf(
      HTMLCanvasElement,
    );

    await flush(async () => {
      latest.actions.filterImageAsync(input);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(latest.state.stepTimes).toHaveLength(4);
  });

  it("contains malformed clipboard state and mutates palette-backed filters safely", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.mocked(navigator.clipboard.readText).mockResolvedValue("not json");
    await latest.actions.pasteChainFromClipboard();
    expect(warn).toHaveBeenCalledWith("Failed to paste chain:", expect.any(SyntaxError));

    expect(() => latest.actions.importState("not json")).toThrow(SyntaxError);

    await flush(() => latest.actions.selectFilter("Ordered", filterIndex.Ordered));
    const palette = latest.state.chain[0].filter.options?.palette as {
      options?: { colors?: number[][]; [key: string]: unknown };
    };
    expect(palette?.options).toBeTruthy();
    const originalLength = palette.options?.colors?.length ?? 0;

    await flush(() => {
      latest.actions.setFilterPaletteOption("colorDistanceAlgorithm", "RGB_NEAREST");
      latest.actions.addPaletteColor([1, 2, 3, 255]);
    });
    const updated = latest.state.chain[0].filter.options?.palette as {
      options?: { colors?: number[][]; colorDistanceAlgorithm?: string };
    };
    expect(updated.options?.colorDistanceAlgorithm).toBe("RGB_NEAREST");
    expect(updated.options?.colors).toHaveLength(originalLength + 1);

    await flush(() => latest.actions.selectFilter("Grayscale", filterIndex.Grayscale));
    await flush(() => {
      latest.actions.setFilterPaletteOption("missing", true);
      latest.actions.addPaletteColor([0, 0, 0, 255]);
    });
    expect(warn).toHaveBeenCalledWith("Tried to set option on null palette", expect.any(Object));
    expect(warn).toHaveBeenCalledWith("Tried to add color to null palette", expect.any(Object));
  });

  it("ignores primitive imports and filters malformed global audio modulation", async () => {
    const baseline = {
      connections: [{ metric: "beat" as const, target: "amount", weight: 0.25 }],
      normalizedMetrics: ["beat" as const],
    };
    const screensaverBaseline = {
      connections: [{ metric: "bass" as const, target: "threshold", weight: -0.25 }],
      normalizedMetrics: ["bass" as const],
    };
    setGlobalAudioVizModulation("chain", baseline);
    setGlobalAudioVizModulation("screensaver", screensaverBaseline);
    const chainBefore = latest.state.chain;

    await flush(() => {
      expect(() => latest.actions.importState("null")).not.toThrow();
      expect(() => latest.actions.importState("2")).not.toThrow();
    });
    expect(latest.state.chain).toBe(chainBefore);
    expect(getGlobalAudioVizModulation("chain")).toEqual(baseline);
    expect(getGlobalAudioVizModulation("screensaver")).toEqual(screensaverBaseline);

    await flush(() => {
      latest.actions.importState(JSON.stringify({ v: 2, chain: [null, { n: "missing" }] }));
      latest.actions.importState(
        JSON.stringify({
          selected: { filter: { name: "missing" } },
          convertGrayscale: false,
        }),
      );
    });
    expect(latest.state.chain).toBe(chainBefore);
    expect(getGlobalAudioVizModulation("chain")).toEqual(baseline);
    expect(getGlobalAudioVizModulation("screensaver")).toEqual(screensaverBaseline);

    await flush(() =>
      latest.actions.importState(
        JSON.stringify({
          v: 2,
          chain: [{ n: "Invert" }],
          g: false,
          l: true,
          w: true,
          av: {
            chain: {
              m: {
                c: [
                  null,
                  { k: null, o: "amount", w: 1 },
                  { k: "beat", o: null, w: 1 },
                  { k: "beat", o: "amount", w: "invalid" },
                  { k: "bass", o: "amount", w: -0.5 },
                ],
                z: [null, "bass", 7],
              },
            },
          },
        }),
      ),
    );
    expect(getGlobalAudioVizModulation("chain")).toEqual({
      connections: [{ metric: "bass", target: "amount", weight: -0.5 }],
      normalizedMetrics: ["bass"],
    });
  });

  it.each(["__proto__", "constructor", "toString"])(
    "rejects inherited registry name %s without clearing audio sidecars",
    async (name) => {
      const chainBaseline = {
        connections: [{ metric: "beat" as const, target: "amount", weight: 0.25 }],
        normalizedMetrics: ["beat" as const],
      };
      const screensaverBaseline = {
        connections: [{ metric: "bass" as const, target: "threshold", weight: -0.25 }],
        normalizedMetrics: ["bass" as const],
      };
      setGlobalAudioVizModulation("chain", chainBaseline);
      setGlobalAudioVizModulation("screensaver", screensaverBaseline);
      const chainBefore = latest.state.chain;

      await flush(() =>
        latest.actions.importState(
          JSON.stringify({
            v: 2,
            chain: [{ n: name }],
            av: { chain: { m: { c: [{ k: "beat", o: "amount", w: 1 }] } } },
          }),
        ),
      );
      expect(latest.state.chain).toBe(chainBefore);
      expect(getGlobalAudioVizModulation("chain")).toEqual(chainBaseline);
      expect(getGlobalAudioVizModulation("screensaver")).toEqual(screensaverBaseline);

      await flush(() =>
        latest.actions.importState(
          JSON.stringify({
            selected: { filter: { name } },
            convertGrayscale: false,
          }),
        ),
      );
      expect(latest.state.chain).toBe(chainBefore);
      expect(getGlobalAudioVizModulation("chain")).toEqual(chainBaseline);
      expect(getGlobalAudioVizModulation("screensaver")).toEqual(screensaverBaseline);
    },
  );

  it("starts, advances, and stops explicit and auto-owned animation loops", async () => {
    const callbacks: FrameRequestCallback[] = [];
    let nextHandle = 1;
    const request = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      callbacks.push(callback);
      return nextHandle++;
    });
    const cancel = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);
    const input = document.createElement("canvas");
    input.width = 2;
    input.height = 2;
    await flush(() => latest.actions.setInputCanvas(input));

    latest.actions.startAnimLoop(null);
    expect(latest.actions.isAnimating()).toBe(true);
    callbacks.shift()?.(16);
    expect(latest.actions.isAnimating()).toBe(false);

    latest.actions.startAnimLoop(input, 10);
    expect(latest.actions.isAnimating()).toBe(true);
    callbacks.shift()?.(50);
    callbacks.shift()?.(150);
    latest.actions.stopAnimLoop();
    expect(latest.actions.isAnimating()).toBe(false);
    expect(cancel).toHaveBeenCalled();

    const autoFilter: FilterDefinition = {
      name: "Auto",
      func: (canvas) => canvas as HTMLCanvasElement,
      defaults: {},
      options: {},
      optionTypes: {},
      autoAnimate: true,
      autoAnimateFps: 12,
    };
    await flush(() => latest.actions.chainAdd("Auto", autoFilter));
    expect(latest.actions.isAnimating()).toBe(true);
    const autoId = latest.state.chain.at(-1)!.id;
    await flush(() => latest.actions.chainToggle(autoId));
    expect(latest.actions.isAnimating()).toBe(false);

    // A copy that is off moves only once it is on.
    const copied = latest.state.chain.at(-1)!;
    await flush(() => latest.actions.chainRemove(autoId));
    await flush(() => latest.actions.chainPaste([copied], latest.state.chain[0].id));
    expect(latest.actions.isAnimating()).toBe(false);
    const pastedId = latest.state.chain.find(({ displayName }) => displayName === "Auto")!.id;
    await flush(() => latest.actions.chainToggle(pastedId));
    expect(latest.actions.isAnimating()).toBe(true);
    await flush(() => latest.actions.chainToggle(pastedId));
    expect(latest.actions.isAnimating()).toBe(false);
    expect(request).toHaveBeenCalled();
  });

  it("bounds degauss and burst animation lifecycles without overlapping active loops", async () => {
    const callbacks: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      callbacks.push(callback);
      return callbacks.length;
    });
    const input = document.createElement("canvas");
    input.width = 1;
    input.height = 1;

    latest.actions.triggerDegauss(null);
    latest.actions.triggerDegauss(input);
    expect(callbacks).toHaveLength(1);
    callbacks.shift()?.(0);

    latest.actions.triggerBurst(null, 2, 10);
    latest.actions.triggerBurst(input, 2, 10);
    expect(latest.actions.isAnimating()).toBe(true);
    callbacks.shift()?.(100);
    expect(latest.actions.isAnimating()).toBe(false);
    callbacks.shift()?.(101);

    latest.actions.triggerBurst(input, 0);
    callbacks.shift()?.(200);
    expect(latest.actions.isAnimating()).toBe(false);
    callbacks.shift()?.(201);
  });

  it("extends a short burst on a second press and cancels it on a new picture", async () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((draw) => frames.push(draw));
    const input = document.createElement("canvas");
    await flush(() => latest.actions.setInputCanvas(input));
    latest.actions.triggerBurst(input, 2, 20);
    await flush(() => frames.shift()?.(100));
    latest.actions.triggerBurst(input, 3, 20);
    await flush(() => frames.shift()?.(200));
    await flush(() => frames.shift()?.(300));
    expect(latest.actions.isAnimating()).toBe(true);
    await flush(() => frames.shift()?.(400));
    await flush(() => frames.shift()?.(500));
    expect(latest.actions.isAnimating()).toBe(false);
    latest.actions.triggerBurst(input, 3, 20);
    await flush(() => latest.actions.loadImage(document.createElement("canvas")));
    expect(latest.actions.isAnimating()).toBe(false);
  });

  it("starts and retires auto-animation when a chain entry is replaced", async () => {
    const callbacks: FrameRequestCallback[] = [];
    const cancel = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      callbacks.push(callback);
      return callbacks.length;
    });
    const autoFilter: FilterDefinition = {
      name: "Replacement auto",
      func: (canvas) => canvas as HTMLCanvasElement,
      defaults: { animSpeed: 24 },
      options: { animSpeed: 24 },
      optionTypes: { animSpeed: { type: "RANGE", range: [1, 60], default: 24 } },
      autoAnimate: true,
    };
    const staticFilter: FilterDefinition = {
      name: "Replacement static",
      func: (canvas) => canvas as HTMLCanvasElement,
      defaults: {},
      options: {},
      optionTypes: {},
    };
    const id = latest.state.chain[0].id;

    await flush(() => latest.actions.chainReplace(id, "Replacement auto", autoFilter));
    expect(latest.actions.isAnimating()).toBe(false);

    const input = document.createElement("canvas");
    input.width = 1;
    input.height = 1;
    await flush(() => latest.actions.setInputCanvas(input));
    await flush(() => latest.actions.chainReplace(id, "Replacement auto", autoFilter));
    expect(latest.actions.isAnimating()).toBe(true);
    callbacks.shift()?.(50);

    await flush(() => latest.actions.chainReplace(id, "Replacement static", staticFilter));
    expect(latest.actions.isAnimating()).toBe(false);
    expect(cancel).toHaveBeenCalled();
  });

  it("serializes aliases and option-only filters while containing clipboard and export failures", async () => {
    const optionOnly: FilterDefinition = {
      name: "Internal name",
      func: (canvas) => canvas as HTMLCanvasElement,
      options: { keep: 2, skip: () => "not serializable" },
      optionTypes: {},
    };
    await flush(() => latest.actions.chainAdd("Friendly alias", optionOnly));
    const added = latest.state.chain.at(-1)!;
    await flush(() => {
      latest.actions.chainToggle(added.id);
      latest.actions.setChainAudioModulation(added.id, {
        connections: [],
        normalizedMetrics: ["beat"],
      });
    });
    setGlobalAudioVizModulation("screensaver", {
      connections: [{ metric: "level", target: "global", weight: 1 }],
    });

    const exported = JSON.parse(latest.actions.exportState(latest.state));
    expect(exported.chain.at(-1)).toMatchObject({
      n: "Internal name",
      d: "Friendly alias",
      o: { keep: 2 },
      e: false,
      m: { c: [], z: ["beat"] },
    });
    expect(exported.av.screensaver).toBeTruthy();

    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.mocked(navigator.clipboard.writeText).mockImplementation(() => {
      throw new Error("clipboard unavailable");
    });
    latest.actions.copyChainToClipboard();
    expect(warning).toHaveBeenCalledWith("Failed to copy chain:", expect.any(Error));

    const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const input = document.createElement("canvas");
    await expect(
      latest.actions.renderFrameForExport(input, { sessionId: "no-context" }),
    ).resolves.toBeNull();
    getContext.mockRestore();
  });
});
