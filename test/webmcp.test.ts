import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { filterList, paletteList } from "@gyng/ditherer-filters";
import { CHAIN_PRESETS } from "components/ChainList/presets";
import {
  getWebMCPAvailability,
  setupWebMCP,
  WEBMCP_TOOL_COUNT,
  type WebMCPStatus,
} from "../src/webmcp";

type Tool = { name: string; execute: (args?: unknown) => unknown | Promise<unknown> };

const noopFilter = {
  name: "noop",
  func: (input: unknown) => input,
  defaults: {
    amount: 1,
    enabled: true,
    mode: "a",
    label: "hello",
    code: "return",
    curve: "0,0 1,1",
    color: "#fff",
    colors: [[0, 0, 0, 255]],
    palette: { name: "nearest", options: { levels: 2 } },
  },
  options: {
    amount: 1,
    enabled: true,
    mode: "a",
    label: "hello",
    code: "return",
    curve: "0,0 1,1",
    color: "#fff",
    colors: [[0, 0, 0, 255]],
    palette: {
      name: "nearest",
      options: { levels: 2 },
      optionTypes: { levels: { type: "RANGE", range: [1, 256], default: 2 } },
      defaults: { levels: 2 },
      getColor: vi.fn(),
    },
  },
  optionTypes: {
    amount: { type: "RANGE", range: [0, 10], step: 1, default: 1 },
    enabled: { type: "BOOL", default: true },
    mode: {
      type: "ENUM",
      options: [{ value: "a" }, { label: "Group", options: [{ value: "b" }] }],
      default: "a",
    },
    label: { type: "STRING", default: "hello" },
    code: { type: "TEXT", default: "return" },
    curve: { type: "CURVE", default: "0,0 1,1" },
    color: { type: "COLOR", default: "#fff" },
    colors: { type: "COLOR_ARRAY", default: [[0, 0, 0, 255]] },
    palette: { type: "PALETTE", default: { name: "nearest", options: { levels: 2 } } },
    run: { type: "ACTION", action: () => undefined },
    preview: { type: "THRESHOLD_MAP_PREVIEW" },
  },
};
const chainEntry = { id: "one", displayName: "Alpha", enabled: true, filter: noopFilter };

const makeHarness = async () => {
  const registered = new Map<string, Tool>();
  const unregisterTool = vi.fn();
  Object.defineProperty(document, "modelContext", {
    configurable: true,
    value: undefined,
  });
  Object.defineProperty(navigator, "modelContext", {
    configurable: true,
    value: {
      registerTool: (tool: Tool) => registered.set(tool.name, tool),
      unregisterTool,
    },
  });
  const actions = {
    selectFilter: vi.fn(),
    chainAdd: vi.fn(),
    setFilterOption: vi.fn(),
    chainToggle: vi.fn(),
    chainSetMix: vi.fn(),
    chainSetKeys: vi.fn(),
    setLayers: vi.fn(),
    setAnimation: vi.fn(),
    loadMediaAsync: vi.fn().mockResolvedValue(undefined),
  };
  const waitForMediaReady = vi.fn().mockResolvedValue(undefined);
  const state = {
    activeIndex: 0,
    chain: [chainEntry],
    layers: [],
    inputImage: null,
    outputImage: null,
    videoVolume: 0.4,
    videoPlaybackRate: 1.25,
    video: null as object | null,
    time: null as number | null,
  };
  const filterList = [
    {
      id: "alpha",
      displayName: "Alpha",
      category: "Color",
      description: "First filter",
      filter: noopFilter,
    },
    {
      id: "beta",
      displayName: "Beta",
      category: "Geometry",
      description: "Second filter",
      filter: noopFilter,
    },
  ];
  const canvas = document.createElement("canvas");
  canvas.width = 4;
  canvas.height = 3;
  const source: { current: HTMLCanvasElement | null } = { current: null };
  const undo = vi.fn(() => true);
  let resolveReady!: () => void;
  const ready = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });
  const cleanup = setupWebMCP(
    {
      getState: () => ({ ...state }) as never,
      getActions: () => actions as never,
      getFilterList: () => filterList as never,
      getOutputCanvas: () => canvas,
      getSource: () => source.current,
      waitForResult: async () => true,
      undo,
      waitForMediaReady,
    },
    {
      onStatus: (status) => {
        if (status.phase !== "registering") resolveReady();
      },
    },
  );
  await ready;
  // A failure is returned, as Chrome does not pass on what a thrown error says.
  const execute = async (name: string, args?: unknown) => {
    const value = await registered.get(`ditherer.${name}`)!.execute(args);
    const { error } = (value ?? {}) as { error?: string };
    if (error) throw new Error(error);
    return value;
  };
  return {
    registered,
    unregisterTool,
    actions,
    waitForMediaReady,
    state,
    filterList,
    canvas,
    source,
    undo,
    cleanup,
    execute,
  };
};

beforeEach(() => vi.restoreAllMocks());
afterEach(() => {
  Object.defineProperty(navigator, "modelContext", { configurable: true, value: undefined });
  Object.defineProperty(document, "modelContext", { configurable: true, value: undefined });
});

describe("WebMCP tool contracts", () => {
  it("reports unsupported, navigator, and document availability", () => {
    Object.defineProperty(document, "modelContext", { configurable: true, value: undefined });
    Object.defineProperty(navigator, "modelContext", { configurable: true, value: undefined });
    expect(getWebMCPAvailability()).toMatchObject({
      supported: false,
      phase: "unsupported",
      api: null,
    });

    Object.defineProperty(navigator, "modelContext", {
      configurable: true,
      value: { registerTool: vi.fn() },
    });
    expect(getWebMCPAvailability()).toMatchObject({
      supported: true,
      phase: "registering",
      api: "navigator",
    });

    Object.defineProperty(document, "modelContext", {
      configurable: true,
      value: { registerTool: vi.fn() },
    });
    expect(getWebMCPAvailability()).toMatchObject({ supported: true, api: "document" });
  });

  it("lets an agent check draft rules and labels without running the shader", async () => {
    const harness = await makeHarness();
    harness.filterList.push(
      filterList.find((entry) => entry.displayName === "Custom shader") as never,
    );
    const draft = (shaderDraft: string) =>
      harness.execute("describeFilter", { name: "Custom shader", shaderDraft });
    await expect(
      draft("// knob1: Shift\nvec3 shade(vec2 p){return src(p);}"),
    ).resolves.toMatchObject({ draft: { labels: { knob1: "Shift" } } });
    await expect(draft("vec3 shade(vec2 p){while(false){}return src(p);}")).rejects.toThrow(
      /loops/,
    );
    expect(harness.actions.setFilterOption).not.toHaveBeenCalled();
    harness.cleanup();
  });

  it("registers, filters read models, and unregisters every tool", async () => {
    const harness = await makeHarness();
    expect(harness.registered.size).toBe(WEBMCP_TOOL_COUNT);
    await expect(
      harness.execute("listFilters", { category: " color ", query: "first" }),
    ).resolves.toEqual({
      count: 1,
      filters: [{ id: "alpha", name: "Alpha", category: "Color", description: "First filter" }],
      categories: ["Color", "Geometry"],
    });
    await expect(harness.execute("listFilters", { query: "missing" })).resolves.toMatchObject({
      count: 0,
    });
    await expect(
      harness.execute("listPresets", { category: "not-a-category" }),
    ).resolves.toMatchObject({ count: 0 });
    await expect(
      harness.execute("listPresets", { query: CHAIN_PRESETS[0].name }),
    ).resolves.toMatchObject({ count: 1 });
    await expect(harness.execute("listFilters", { limit: 1 })).resolves.toMatchObject({
      count: 2,
      filters: [{ name: "Alpha" }],
    });
    await expect(harness.execute("describeFilter", { name: "alpha" })).resolves.toMatchObject({
      name: "Alpha",
      options: { amount: { range: [0, 10], default: 1 } },
    });
    await expect(harness.execute("describeFilter", { name: "Alph" })).rejects.toThrow(
      "Did you mean Alpha?",
    );
    await expect(harness.execute("getCurrentChain")).resolves.toMatchObject({
      source: null,
      chain: [
        {
          name: "Alpha",
          enabled: true,
          strength: 100,
          options: { palette: { name: "nearest", options: { levels: 2 } } },
        },
      ],
    });

    harness.cleanup();
    expect(harness.unregisterTool).toHaveBeenCalledTimes(WEBMCP_TOOL_COUNT);
  });

  it("checks every option before changing any", async () => {
    const harness = await makeHarness();
    const update = (options: unknown, rest = {}) =>
      harness.execute("updateFilter", { index: 0, options, ...rest });
    await expect(harness.execute("updateFilter", { index: 9 })).rejects.toThrow("The chain has 1");
    await expect(harness.execute("updateFilter")).rejects.toThrow("No filter at index");
    await expect(update([])).rejects.toThrow("must be an object");
    await expect(update({}, { strength: 101 })).rejects.toThrow("between 0 and 100");
    for (const [options, message] of [
      [{ amount: 2, missing: 2 }, "Available options"],
      [{ amount: 20 }, "between 0 and 10"],
      [{ amount: Number.NaN }, "finite number"],
      [{ enabled: "yes" }, "must be a boolean"],
      [{ mode: "missing" }, "must be one of"],
      [{ label: 1 }, "must be a string"],
      [{ color: "teal" }, "must be a color"],
      [{ color: [1, 2] }, "must be a color"],
      [{ colors: ["red"] }, "array of color arrays"],
      [{ palette: [] }, "palette object"],
      [{ palette: { name: "Other" } }, "must name one of these palettes"],
      [{ run: true }, "not directly editable"],
      [{ preview: true }, "not directly editable"],
    ] as const) {
      await expect(update(options)).rejects.toThrow(message);
    }
    expect(harness.actions.setFilterOption).not.toHaveBeenCalled();
  });

  it("changes several options, the switch and the strength at once", async () => {
    const harness = await makeHarness();
    const name = paletteList[0].palette.name;
    await expect(
      harness.execute("updateFilter", {
        index: 0,
        options: { amount: 2, mode: "b", color: "#f80", palette: { name, options: { levels: 4 } } },
        enabled: false,
        strength: 40,
      }),
    ).resolves.toEqual({
      id: "Alpha",
      name: "Alpha",
      changed: ["amount", "mode", "color", "palette"],
      rendered: true,
    });
    const { setFilterOption, chainToggle, chainSetMix } = harness.actions;
    expect(setFilterOption).toHaveBeenCalledWith("amount", 2, 0);
    expect(setFilterOption).toHaveBeenCalledWith("color", [255, 136, 0], 0);
    // The filter also needs the palette's functions, which an agent cannot send.
    expect(setFilterOption).toHaveBeenCalledWith(
      "palette",
      expect.objectContaining({
        getColor: expect.any(Function),
        options: expect.objectContaining({ levels: 4 }),
      }),
      0,
    );
    expect(chainToggle).toHaveBeenCalledWith("one");
    expect(chainSetMix).toHaveBeenCalledWith("one", { strength: 0.4 });

    chainToggle.mockClear();
    await harness.execute("updateFilter", { index: 0, enabled: true, strength: 100 });
    expect(chainToggle).not.toHaveBeenCalled();
    expect(chainSetMix).toHaveBeenLastCalledWith("one", null);
  });

  it("sets a keyframe where a setting has them, and reports its value now", async () => {
    const harness = await makeHarness();
    const first = { t: 0, v: 2 };
    const strength = [
      { t: 0, v: 0 },
      { t: 4, v: 1 },
    ];
    harness.state.video = {};
    harness.state.time = 2;
    harness.state.chain = [
      { ...chainEntry, keys: { amount: [first], "@strength": strength } } as typeof chainEntry,
    ];
    await expect(harness.execute("getCurrentChain")).resolves.toMatchObject({
      chain: [
        { strength: 50, options: { amount: 2 }, keyframes: { amount: [{ time: 0, value: 2 }] } },
      ],
    });
    await harness.execute("updateFilter", { index: 0, options: { amount: 7 }, strength: 80 });
    expect(harness.actions.setFilterOption).not.toHaveBeenCalled();
    expect(harness.actions.chainSetMix).not.toHaveBeenCalled();
    expect(harness.actions.chainSetKeys).toHaveBeenCalledWith("one", {
      amount: [first, { t: 2, v: 7 }],
      "@strength": [strength[0], { t: 2, v: 0.8 }, strength[1]],
    });
  });

  it("sets a whole chain, or nothing if any of it is wrong", async () => {
    const harness = await makeHarness();
    const { selectFilter, chainAdd } = harness.actions;
    for (const args of [
      {},
      { preset: "x", filters: [] },
      { filters: [] },
      { filters: Array(17).fill({ name: "Alpha" }) },
      { filters: [{ name: "Alpha" }, { name: "Nope" }] },
      { filters: [{ name: "Alpha" }, { name: "Beta", options: { amount: 99 } }] },
    ]) {
      await expect(harness.execute("setChain", args)).rejects.toThrow();
    }
    // All groups share the limit, and those of an area stay when the picture gets a chain.
    harness.state.chain = [chainEntry, { ...chainEntry, id: "two", area: "a" } as never];
    const full = { filters: Array(16).fill({ name: "Alpha" }) };
    await expect(harness.execute("setChain", full)).rejects.toThrow("room for 15");
    harness.state.chain = [chainEntry];
    expect(selectFilter).not.toHaveBeenCalled();

    await expect(
      harness.execute("setChain", {
        filters: [
          { name: "alpha", options: { amount: 3 } },
          { name: "Beta", enabled: false, strength: 25 },
        ],
      }),
    ).resolves.toEqual({ filters: ["Alpha", "Beta"], rendered: true });
    expect(selectFilter.mock.calls[0][1].options).toMatchObject({ amount: 3, mode: "a" });
    // All at once, so that it is one undo step.
    expect(chainAdd).toHaveBeenCalledWith("Beta", expect.anything(), {
      enabled: false,
      mix: { strength: 0.25 },
    });
  });

  it("previews without changing the editor, and undoes changes", async () => {
    const harness = await makeHarness();
    await expect(harness.execute("preview")).rejects.toThrow("Use loadMedia first");
    harness.source.current = harness.canvas;
    await expect(harness.execute("preview", { size: 5000 })).rejects.toThrow("size must be");
    await expect(
      harness.execute("preview", { filters: [{ name: "Beta" }], size: 64 }),
    ).resolves.toMatchObject({ width: 4, height: 3, dataUrl: expect.any(String) });
    expect(harness.actions.selectFilter).not.toHaveBeenCalled();

    await expect(harness.execute("undo")).resolves.toMatchObject({ rendered: true });
    harness.undo.mockReturnValue(false);
    await expect(harness.execute("undo")).rejects.toThrow("nothing to undo");
  });

  it("rejects invalid presets/media and loads a data URL with state defaults", async () => {
    const harness = await makeHarness();
    await expect(harness.execute("setChain", { preset: "missing" })).rejects.toThrow("not found");
    await expect(harness.execute("loadMedia", {})).rejects.toThrow("Provide exactly one");
    await expect(harness.execute("loadMedia", { dataUrl: "invalid" })).rejects.toThrow(
      "Invalid dataUrl",
    );
    await expect(
      harness.execute("loadMedia", { dataUrl: "data:text/plain,ok", volume: 2 }),
    ).rejects.toThrow("volume must be between");
    await expect(
      harness.execute("loadMedia", { dataUrl: "data:text/plain,ok", playbackRate: 0 }),
    ).rejects.toThrow("playbackRate must be greater");
    await expect(
      harness.execute("loadMedia", {
        dataUrl: "data:text/plain;base64,SGk=",
        filename: "hello.txt",
      }),
    ).resolves.toMatchObject({
      ok: true,
      filename: "hello.txt",
      mimeType: "text/plain",
      sizeBytes: 2,
    });
    expect(harness.actions.loadMediaAsync).toHaveBeenCalledWith(expect.any(File), 0.4, 1.25);
    expect(harness.waitForMediaReady).toHaveBeenCalledWith(
      {
        inputImage: null,
        outputImage: null,
        video: null,
      },
      expect.any(AbortSignal),
    );

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response("image", { status: 200, headers: { "content-type": "image/png" } }),
      )
      .mockResolvedValueOnce(new Response("missing", { status: 404 }));
    await expect(
      harness.execute("loadMedia", { url: "/fixture.png", volume: 0, playbackRate: 2 }),
    ).resolves.toMatchObject({ ok: true, filename: "fixture.png", mimeType: "image/png" });
    await expect(harness.execute("loadMedia", { url: "/missing.png" })).rejects.toThrow(
      "Failed to fetch media: 404",
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("exports image metadata and rejects absent or failed canvases", async () => {
    const harness = await makeHarness();
    vi.spyOn(harness.canvas, "toBlob").mockImplementation((callback, type) => {
      callback(new Blob(["pixels"], { type: type || "image/png" }));
    });
    await expect(
      harness.execute("exportImage", { format: "jpeg", quality: 0.5 }),
    ).resolves.toMatchObject({
      ok: true,
      mimeType: "image/jpeg",
      width: 4,
      height: 3,
      sizeBytes: 6,
    });
    await expect(harness.execute("exportImage", { format: "gif" })).rejects.toThrow(
      "format must be",
    );
    await expect(harness.execute("exportImage", { quality: 2 })).rejects.toThrow(
      "quality must be between",
    );

    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:download");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    await expect(
      harness.execute("exportImage", {
        download: true,
        returnDataUrl: true,
        filename: "result.png",
      }),
    ).resolves.toMatchObject({ ok: true, dataUrl: expect.stringMatching(/^data:image\/png/) });
    expect(click).toHaveBeenCalledOnce();

    vi.spyOn(harness.canvas, "toBlob").mockImplementationOnce((callback) => callback(null));
    await expect(harness.execute("exportImage")).rejects.toThrow("Failed to export image");

    harness.canvas.width = 0;
    await expect(harness.execute("exportImage")).rejects.toThrow("No output canvas");
    await expect(harness.execute("exportVideo")).rejects.toThrow("No output canvas");
  });

  it("validates and records video exports with source defaults, teardown, and optional outputs", async () => {
    vi.useFakeTimers();
    const harness = await makeHarness();
    const stop = vi.fn();
    const requestFrame = vi.fn();
    const captureStream = vi.fn(() => ({
      getTracks: () => [{ stop }],
      getVideoTracks: () => [{ requestFrame }],
    }));
    Object.defineProperty(harness.canvas, "captureStream", {
      configurable: true,
      value: captureStream,
    });

    class FakeMediaRecorder {
      static isTypeSupported = vi.fn(
        (mime: string) => mime.includes("mp4") || mime.includes("vp8"),
      );
      state = "recording";
      mimeType: string;
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      onerror: (() => void) | null = null;
      onstop: (() => void) | null = null;
      constructor(_stream: unknown, options: { mimeType: string }) {
        this.mimeType = options.mimeType;
      }
      start() {
        this.ondataavailable?.({ data: new Blob(["frame"], { type: this.mimeType }) });
      }
      stop() {
        this.state = "inactive";
        this.onstop?.();
      }
    }
    vi.stubGlobal("MediaRecorder", FakeMediaRecorder);

    for (const args of [
      { durationSeconds: 0.1 },
      { durationSeconds: 31 },
      { durationSeconds: Number.NaN },
      { fps: 0 },
      { fps: 61 },
      { fps: Number.NaN },
    ]) {
      await expect(harness.execute("exportVideo", args)).rejects.toThrow(/durationSeconds|fps/);
    }

    (harness.state as unknown as { video: { duration: number } }).video = { duration: 60 };
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:video");
    const revokeUrl = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);
    const recording = harness.execute("exportVideo", {
      fps: 12.6,
      mimeType: "video/mp4",
      filename: "clip.mp4",
      download: true,
      returnDataUrl: true,
    });
    await vi.runAllTimersAsync();
    await expect(recording).resolves.toMatchObject({
      ok: true,
      mimeType: "video/mp4",
      durationSeconds: 15,
      fps: 13,
      dataUrl: expect.stringMatching(/^data:video\/mp4/),
    });
    expect(captureStream).toHaveBeenCalledWith(13);
    // A still picture has to be sent over and over.
    expect(requestFrame.mock.calls.length).toBeGreaterThan(100);
    expect(stop).toHaveBeenCalledOnce();
    expect(click).toHaveBeenCalledOnce();
    expect(createUrl).toHaveBeenCalledOnce();
    expect(revokeUrl).toHaveBeenCalledWith("blob:video");

    harness.unregisterTool.mockImplementationOnce(() => {
      throw new Error("already removed");
    });
    expect(harness.cleanup).not.toThrow();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("degrades safely when the host API is absent or registration fails", () => {
    Object.defineProperty(navigator, "modelContext", { configurable: true, value: undefined });
    expect(() => setupWebMCP({} as never)()).not.toThrow();

    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    Object.defineProperty(navigator, "modelContext", {
      configurable: true,
      value: {
        registerTool: () => {
          throw new Error("host rejected");
        },
        unregisterTool: vi.fn(),
      },
    });
    expect(() => setupWebMCP({} as never)()).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(WEBMCP_TOOL_COUNT);
  });

  it("prefers the current document API, awaits registration, reports status, and aborts cleanup", async () => {
    const legacyRegister = vi.fn();
    Object.defineProperty(navigator, "modelContext", {
      configurable: true,
      value: { registerTool: legacyRegister, unregisterTool: vi.fn() },
    });

    const registered = new Map<string, Tool>();
    const signals: AbortSignal[] = [];
    Object.defineProperty(document, "modelContext", {
      configurable: true,
      value: {
        registerTool: vi.fn(async (tool: Tool, options?: { signal?: AbortSignal }) => {
          registered.set(tool.name, tool);
          if (options?.signal) signals.push(options.signal);
        }),
      },
    });

    const statuses: WebMCPStatus[] = [];
    const actions = {
      selectFilter: vi.fn(),
      chainAdd: vi.fn(),
      setFilterOption: vi.fn(),
      loadMediaAsync: vi.fn(),
    };
    const canvas = document.createElement("canvas");
    const cleanup = setupWebMCP(
      {
        getState: () =>
          ({
            activeIndex: 0,
            chain: [chainEntry],
            layers: [],
            videoVolume: 1,
            videoPlaybackRate: 1,
          }) as never,
        getActions: () => actions as never,
        getFilterList: () =>
          [
            {
              id: "alpha",
              displayName: "Alpha",
              category: "Color",
              description: "First",
              filter: noopFilter,
            },
          ] as never,
        getOutputCanvas: () => canvas,
        getSource: () => null,
      },
      { onStatus: (status) => statuses.push(status) },
    );

    await vi.waitFor(() => expect(registered.size).toBe(WEBMCP_TOOL_COUNT));
    expect(legacyRegister).not.toHaveBeenCalled();
    expect(statuses.at(-1)).toMatchObject({
      phase: "ready",
      api: "document",
      registered: WEBMCP_TOOL_COUNT,
      total: WEBMCP_TOOL_COUNT,
    });
    expect(signals).toHaveLength(WEBMCP_TOOL_COUNT);
    expect(signals.every((signal) => !signal.aborted)).toBe(true);

    cleanup();
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });

  it("reports partial support when only some current-API tools register", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    Object.defineProperty(document, "modelContext", {
      configurable: true,
      value: {
        registerTool: vi.fn(async (tool: Tool) => {
          if (tool.name === "ditherer.exportVideo") throw new Error("video tools blocked");
        }),
      },
    });

    const statuses: WebMCPStatus[] = [];
    const cleanup = setupWebMCP(
      {
        getState: () =>
          ({
            activeIndex: 0,
            chain: [chainEntry],
            layers: [],
            videoVolume: 1,
            videoPlaybackRate: 1,
          }) as never,
        getActions: () => ({}) as never,
        getFilterList: () => [] as never,
        getOutputCanvas: () => null,
        getSource: () => null,
      },
      { onStatus: (status) => statuses.push(status) },
    );

    await vi.waitFor(() => expect(statuses.at(-1)?.phase).toBe("partial"));
    expect(statuses.at(-1)).toMatchObject({
      api: "document",
      registered: WEBMCP_TOOL_COUNT - 1,
      total: WEBMCP_TOOL_COUNT,
    });
    expect(statuses.at(-1)?.error).toContain("ditherer.exportVideo: video tools blocked");
    expect(warn).toHaveBeenCalledOnce();
    cleanup();
  });

  it("reports an error when every registration fails with non-Error reasons", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    Object.defineProperty(document, "modelContext", {
      configurable: true,
      value: {
        registerTool: vi.fn(() => {
          throw "blocked";
        }),
      },
    });
    const statuses: WebMCPStatus[] = [];
    const cleanup = setupWebMCP(
      {
        getState: () => ({}) as never,
        getActions: () => ({}) as never,
        getFilterList: () => [],
        getOutputCanvas: () => null,
        getSource: () => null,
      },
      { onStatus: (status) => statuses.push(status) },
    );

    await vi.waitFor(() => expect(statuses.at(-1)?.phase).toBe("error"));
    expect(statuses.at(-1)).toMatchObject({
      registered: 0,
      total: WEBMCP_TOOL_COUNT,
      api: "document",
    });
    expect(statuses.at(-1)?.error).toContain("blocked");
    cleanup();
  });

  it("can set every preset in the real catalog", async () => {
    const harness = await makeHarness();
    harness.filterList.splice(0, harness.filterList.length, ...(filterList as never[]));
    for (const { name, filters } of CHAIN_PRESETS) {
      harness.actions.selectFilter.mockClear();
      await expect(harness.execute("setChain", { preset: name })).resolves.toMatchObject({
        filters: filters.map((step) => step.name),
      });
      expect(harness.actions.selectFilter).toHaveBeenCalledOnce();
    }
  });

  it("uses data-URL filename and MIME fallbacks when callers omit metadata", async () => {
    const harness = await makeHarness();
    await expect(harness.execute("loadMedia", { dataUrl: "data:;base64," })).resolves.toMatchObject(
      {
        ok: true,
        filename: "uploaded-media",
        mimeType: "application/octet-stream",
        sizeBytes: 0,
      },
    );
    expect(harness.actions.loadMediaAsync).toHaveBeenCalledWith(expect.any(File), 0.4, 1.25);
  });

  it("stops asynchronous registration cleanly when disposed mid-flight", async () => {
    let resolveRegistration!: () => void;
    Object.defineProperty(document, "modelContext", {
      configurable: true,
      value: {
        registerTool: vi.fn(
          () =>
            new Promise<void>((resolve) => {
              resolveRegistration = resolve;
            }),
        ),
      },
    });
    const statuses: WebMCPStatus[] = [];
    const cleanup = setupWebMCP(
      {
        getState: () => ({}) as never,
        getActions: () => ({}) as never,
        getFilterList: () => [],
        getOutputCanvas: () => null,
        getSource: () => null,
      },
      { onStatus: (status) => statuses.push(status) },
    );

    await vi.waitFor(() => expect(resolveRegistration).toBeTypeOf("function"));
    cleanup();
    resolveRegistration();
    await Promise.resolve();
    await Promise.resolve();
    expect(statuses.at(-1)?.phase).toBe("registering");
  });
});

describe("drawing for agents", () => {
  const withPicture = async () => {
    const harness = await makeHarness();
    Object.assign(harness.state, { inputImage: { width: 100, height: 50 } });
    return harness;
  };

  it("puts strokes in pixels on the topmost paint layer, where that lies", async () => {
    const { execute, actions, state } = await withPicture();
    const earlier = { kind: "brush", color: "#000000", size: 0.1, points: [0.5, 0.5] };
    Object.assign(state, {
      layers: [{ id: "a", kind: "paint", x: 0.1, y: 0.2, strokes: [earlier] }],
    });
    await execute("draw", {
      strokes: [
        {
          tool: "line",
          points: [
            [20, 20],
            [60, 20],
          ],
          size: 5,
          color: "#FF0000",
        },
      ],
    });
    const [[[layer]]] = actions.setLayers.mock.calls;
    expect(layer.strokes[0]).toBe(earlier);
    expect(layer.strokes[1]).toMatchObject({ kind: "line", color: "#ff0000", size: 0.05 });
    expect(layer.strokes[1].points.map((share: number) => Number(share.toFixed(6)))).toEqual([
      0.1, 0.2, 0.5, 0.2,
    ]);
  });

  it.each([
    [{ strokes: [] }, "1 to 500"],
    [{ strokes: [{ tool: "crayon", points: [[1, 1]] }] }, "strokes[0].tool must be one of"],
    [{ strokes: [{ tool: "brush", points: [[1]] }] }, "points[0] must be [x, y]"],
    [{ strokes: [{ tool: "box", points: [[1, 1]] }] }, "the two ends of a box"],
    [{ strokes: [{ tool: "brush", points: [[1, 1]], color: "red" }] }, "hex color"],
    [{ strokes: [{ tool: "brush", points: [[1, 1]] }], layer: "none" }, "No layer has the id"],
  ])("says what is wrong and changes nothing: %j", async (args, message) => {
    const { execute, actions } = await withPicture();
    await expect(execute("draw", args)).rejects.toThrow(message);
    expect(actions.setLayers).not.toHaveBeenCalled();
  });

  it("does not overwrite edits made while a picture layer is loading", async () => {
    const { execute, state, actions } = await withPicture();
    const decoded = Promise.withResolvers<ImageBitmap>();
    const started = Promise.withResolvers<void>();
    vi.stubGlobal("createImageBitmap", () => {
      started.resolve();
      return decoded.promise;
    });
    try {
      const loading = execute("setLayer", { dataUrl: "data:image/png;base64,AA==" });
      await started.promise;
      Object.assign(state, { layers: [{ kind: "paint", id: "recent", x: 0, y: 0, strokes: [] }] });
      decoded.resolve(
        Object.assign(document.createElement("canvas"), {
          close: vi.fn(),
        }) as unknown as ImageBitmap,
      );
      await expect(loading).rejects.toThrow(/changed/);
      expect(actions.setLayers).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("adds, changes and removes a text", async () => {
    const { execute, actions, state } = await withPicture();
    await execute("setLayer", { text: "Hi", x: 10, y: 5, fontSize: 20 });
    const [[[text]]] = actions.setLayers.mock.calls;
    expect(text).toMatchObject({ kind: "text", text: "Hi", x: 0.1, y: 0.1, size: 0.2 });
    Object.assign(state, { layers: [text] });
    await execute("setLayer", { id: text.id, opacity: 50, visible: false });
    expect(actions.setLayers.mock.calls[1][0]).toEqual([{ ...text, opacity: 0.5, hidden: true }]);
    await expect(execute("setLayer", { id: text.id, turn: 45 })).rejects.toThrow("picture layers");
    await execute("setLayer", { id: text.id, remove: true });
    expect(actions.setLayers.mock.calls[2][0]).toEqual([]);
  });

  it("reports and keeps the frame shown over a video", async () => {
    const { execute, state, actions } = await withPicture();
    Object.assign(state, {
      animation: { frames: 2, fps: 8 },
      frame: 0,
      video: {},
      time: 0.125,
      layers: [0, 1].map((frame) => ({
        kind: "paint",
        id: String(frame),
        x: 0,
        y: 0,
        frame,
        strokes: [],
      })),
    });
    await expect(execute("getCurrentChain")).resolves.toMatchObject({ animation: { shown: 2 } });
    await execute("setFrames", { stop: true });
    expect(actions.setAnimation).toHaveBeenCalledWith(
      null,
      [expect.objectContaining({ id: "1" })],
      0,
    );
  });

  it("needs a picture to draw on", async () => {
    const { execute } = await makeHarness();
    await expect(execute("draw", { strokes: [{}] })).rejects.toThrow("Use newCanvas");
  });
});

it("ends the WebMCP canvas capture and its timers on a recorder error", async () => {
  const { recordCanvas } = await import("../src/webmcp/media");
  const stop = vi.fn();
  const canvas = Object.assign(document.createElement("canvas"), {
    captureStream: vi.fn(() => ({ getTracks: () => [{ stop }], getVideoTracks: () => [] })),
  });
  vi.useFakeTimers();
  vi.stubGlobal(
    "MediaRecorder",
    class {
      static isTypeSupported = () => true;
      onerror?: () => void;
      start() {
        queueMicrotask(() => this.onerror?.());
      }
    },
  );
  try {
    await expect(recordCanvas(canvas, 10, 30)).rejects.toThrow("MediaRecorder failed");
    expect(stop).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
