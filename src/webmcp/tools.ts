import { filterIdOf } from "utils/filterIds";
import { categoryWords } from "components/filterCatalog";
import { previewColors, type PreviewColors } from "utils/previewColors";
import { frameTiming } from "utils/videoTiming";
import { inspectDraft } from "utils/shaderDraft";
import { checkShaders } from "utils/checkShader";
import {
  EXTRACT_ALGORITHMS,
  extractFromImage,
  type ExtractMode,
} from "@src/ui/controls/paletteHelpers";
import { shaderHelp, shaderExamples } from "@gyng/ditherer-filters";
import { requireReview } from "utils/codeReview";
import { cueLook } from "@src/live/looks";
import { liveTools } from "./live";
import type { LiveSession } from "@src/live/session";
import { areasOf, layerName, type Layer } from "utils/layers";
import {
  THEMES,
  archivedFilters,
  getFilterHistory,
  hasTemporalBehavior,
  validMix,
  withoutOff,
} from "@gyng/ditherer-filters";
import type { FilterDefinition, FilterListEntry } from "@gyng/ditherer-filters";
import { CHAIN_PRESETS } from "components/ChainList/presets";
import {
  type ChainArgs,
  type Step,
  BRANCH_PROPERTIES,
  STEPS_SCHEMA,
  PRESET_SCHEMA,
  byWords,
  readOptions,
  readLinearLight,
  readStrength,
  findFilter,
  readBranchChange,
  readSteps,
} from "./chain";
import type { FilterActions, FilterState } from "context/filterContextValue";
import { MAX_CHAIN_LENGTH } from "reducers/filters";
import { mixAt, optionsAt, setKey, STRENGTH, videoTimeOf } from "utils/keyframes";
import { renderPreview, type PreviewHistory } from "utils/renderPreview";
import {
  blobToDataUrl,
  dataUrlToFile,
  pickRecorderMimeType,
  recordCanvas,
  triggerDownload,
} from "./media";
import { describeAnimation, describeLayers, drawingTools } from "./drawing";
import { describeOptionDefinition, describeOptionValue } from "./options";

export type WebMCPTool = {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  execute: (args?: unknown) => unknown | Promise<unknown>;
  annotations?: Record<string, unknown>;
};

export type WebMCPBindings = {
  signal?: AbortSignal;
  live?: LiveSession;
  getState: () => FilterState;
  getActions: () => FilterActions;
  getFilterList: () => FilterListEntry[];
  getOutputCanvas: () => HTMLCanvasElement | null;
  /** The picture the chain starts from. */
  getSource: () => CanvasImageSource | null;
  /** Waits until a change to the chain is on screen. False if that takes too long. */
  waitForResult?: (previous: FilterState, signal?: AbortSignal) => Promise<boolean>;
  newCanvas?: (size: { width: number; height: number; color: string | null }) => void;
  /** As a person opens one, so that it keeps what is open now. */
  openFile?: (
    file: File,
    volume: number,
    playbackRate: number,
    signal?: AbortSignal,
  ) => Promise<void> | undefined;
  /** One undo step, with the layers for it. */
  mapGamut?: (
    check: () => void,
    keepHue?: boolean,
  ) => Promise<{ count: number; floating: boolean }>;
  replacePicture?: (picture: HTMLCanvasElement, layers: Layer[]) => void;
  projects?: {
    /** `shown` is counted from 0. Null if none is open. */
    current: () => Promise<{
      libraryItems?: number;
      name: string;
      pictures: { id: string; name: string }[];
      shown: number;
    } | null>;
    /** The kept ones, with the id of their first picture. */
    list: () => Promise<{ name: string; pictures: number; first: string }[]>;
    save: (name: string) => Promise<boolean>;
    open: (id: string, signal?: AbortSignal) => Promise<boolean>;
    close: () => Promise<void>;
  };
  /** Returns false if there is nothing to undo. */
  undo?: () => boolean;
  /** Keeps a playing video at full quality until the returned call. */
  holdQuality?: (signal?: AbortSignal) => Promise<() => void>;
  waitForMediaReady?: (
    previousState: Pick<FilterState, "inputImage" | "outputImage" | "video">,
    signal?: AbortSignal,
  ) => Promise<void>;
};

const TOOL_PREFIX = "ditherer.";

const optionDefinitions = (filter: FilterDefinition | undefined) =>
  Object.fromEntries(
    Object.entries(filter?.optionTypes ?? {})
      .filter(([, { type }]) => type !== "ACTION" && type !== "THRESHOLD_MAP_PREVIEW")
      .map(([name, definition]) => [name, describeOptionDefinition(definition)]),
  );

/** What a picture looks like in numbers, for agents that cannot see it. */
const measure = (canvas: HTMLCanvasElement) => {
  const data = canvas
    .getContext("2d", { willReadFrequently: true })
    ?.getImageData(0, 0, canvas.width, canvas.height).data;
  if (!data) return {};
  const colors = new Set<number>();
  let light = 0;
  for (let i = 0; i < data.length; i += 4) {
    light += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    colors.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
  }
  return {
    brightness: Math.round((light / (data.length / 4) / 255) * 100),
    colors: colors.size,
  };
};

const PREVIEW_SIZE = 384;
/** Enough for trails and feedback to show. */
const PREVIEW_FRAMES = 8;

const sizeOf = (source: CanvasImageSource) => {
  const { videoWidth, videoHeight, width, height } = source as unknown as Record<string, number>;
  return [videoWidth || width || 0, videoHeight || height || 0];
};

const drawPreview = async (
  source: CanvasImageSource,
  steps: Step[],
  size: number,
  colors: PreviewColors,
) => {
  const [width, height] = sizeOf(source);
  if (!width || !height) throw new Error("No image or video is loaded. Use loadMedia first.");
  const scale = Math.min(1, size / Math.max(width, height));
  const input = document.createElement("canvas");
  input.width = Math.max(1, Math.round(width * scale));
  input.height = Math.max(1, Math.round(height * scale));
  input
    .getContext("2d", { willReadFrequently: true })
    ?.drawImage(source, 0, 0, input.width, input.height);
  const shown = withoutOff(steps, (step) => step.enabled);
  if (shown.length === 0 && !colors.convertGrayscale) return input;
  const moves = shown.some(
    ({ filter }) =>
      hasTemporalBehavior({ filter } as never) ||
      Object.values(getFilterHistory(filter)).some(Boolean),
  );
  const history: PreviewHistory = new Map();
  const timing = frameTiming(source);
  let output = input;
  for (let frameIndex = 0; frameIndex < (moves ? PREVIEW_FRAMES : 1); frameIndex += 1) {
    output = await renderPreview({
      input,
      colors,
      steps: shown.map(({ name, filter, mix, area, branch }) => ({
        ...(area && { area }),
        branch,
        name,
        filter,
        options: (filter.options ?? {}) as never,
        mix,
      })),
      history,
      ...timing,
      frameIndex,
      isAnimating: moves,
      hasVideoInput: false,
    });
  }
  return output;
};

/** With keyframes, the values are those at the video's current time. */
const describeChain = (state: FilterState) =>
  state.chain.map((entry, index) => {
    const time = videoTimeOf(state);
    const mix = mixAt(entry, time);
    const definitions = entry.filter?.optionTypes ?? {};
    const area = state.layers.find(({ id }) => id === entry.area);
    return {
      index,
      id: filterIdOf(entry.displayName),
      name: entry.displayName,
      enabled: entry.enabled !== false,
      ...(area && { area: layerName(area, state.layers), areaId: area.id }),
      ...(mix?.linearLight && { linearLight: true }),
      strength: Math.round((mix?.strength ?? 1) * 100),
      ...(entry.branch && {
        branch: {
          id: entry.branch.id,
          beside: entry.branch.beside ?? 0,
          from: entry.branch.from ? "original" : "split",
          blend: entry.branch.blend ?? "normal",
          ...(entry.branch.mix?.linearLight && { linearLight: true }),
          strength: Math.round((entry.branch.mix?.strength ?? 1) * 100),
        },
      }),
      ...(mix?.mask && { mask: mix.mask }),
      options: Object.fromEntries(
        Object.entries(optionsAt(entry, time) ?? {}).map(([name, value]) => [
          name,
          describeOptionValue(value, definitions[name]),
        ]),
      ),
      ...(entry.keys && {
        keyframes: Object.fromEntries(
          Object.entries(entry.keys).map(([name, keys]) => [
            name === STRENGTH ? "strength" : name,
            keys.map(({ t, v }) => ({ time: t, value: name === STRENGTH ? v * 100 : v })),
          ]),
        ),
      }),
    };
  });

const tools = (bindings: WebMCPBindings): WebMCPTool[] => [
  {
    name: `${TOOL_PREFIX}listFilters`,
    title: "Find filters",
    description:
      "Find image and video filters by words in their name, category or description. Use describeFilter for the options of one.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Words that must all match." },
        category: {
          type: "string",
          description: "Exact category. Use Archived for retired filters and variants.",
        },
        limit: { type: "integer", minimum: 1, maximum: 400, description: "30 if left out." },
      },
    },
    annotations: { readOnlyHint: true },
    execute: async (rawArgs) => {
      const args = (rawArgs || {}) as { category?: string; query?: string; limit?: number };
      const category = args.category?.trim().toLowerCase();
      const all = category === "archived" ? archivedFilters : bindings.getFilterList();
      const list = byWords(
        category ? all.filter((entry) => entry.category.toLowerCase() === category) : all,
        args.query,
        (entry) =>
          `${entry.displayName} ${entry.category} ${categoryWords(entry.category)} ${entry.description || ""}`,
      );
      return {
        count: list.length,
        filters: list.slice(0, args.limit ?? 30).map((entry) => ({
          id: entry.id,
          name: entry.displayName,
          category: entry.category,
          description: entry.description || "",
        })),
        categories: [...new Set(all.map((entry) => entry.category))],
      };
    },
  },
  {
    name: `${TOOL_PREFIX}describeFilter`,
    title: "Describe a filter",
    description:
      "Get a filter's options with their types, ranges, choices and defaults. Use before setting options in setChain, updateFilter or preview.",
    inputSchema: {
      type: "object",
      required: ["name"],
      properties: {
        name: { type: "string", description: "Filter id or name from listFilters." },
        shaderDraft: {
          type: "string",
          description:
            "Optional Custom shader source for a static check. Does not compile or run code.",
        },
      },
    },
    annotations: { readOnlyHint: true },
    execute: async (rawArgs) => {
      const { id, displayName, category, description, filter } = findFilter(
        bindings.getFilterList(),
        (rawArgs as { name?: string } | undefined)?.name,
      );
      return {
        id,
        name: displayName,
        category,
        description,
        options: optionDefinitions(filter),
        ...(filter.name === "Custom shader" && {
          shaderHelp,
          examples: shaderExamples,
          ...(typeof (rawArgs as { shaderDraft?: unknown }).shaderDraft === "string" && {
            draft: inspectDraft((rawArgs as { shaderDraft: string }).shaderDraft),
          }),
        }),
        ...(filter.name === "Program" && {
          permission:
            "New source requires a person to allow the exact text in Live. Retry preview (liveState.preview in a show) after approval. Check for errors before cueing.",
        }),
      };
    },
  },
  {
    name: `${TOOL_PREFIX}listPresets`,
    title: "Find looks",
    description: "Find ready-made filter chains by words in their name, category or description.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Words that must all match." },
        category: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 400, description: "30 if left out." },
      },
    },
    annotations: { readOnlyHint: true },
    execute: async (rawArgs) => {
      const args = (rawArgs || {}) as { category?: string; query?: string; limit?: number };
      const category = args.category?.trim().toLowerCase();
      const presets = byWords(
        category
          ? CHAIN_PRESETS.filter((preset) => preset.category.toLowerCase() === category)
          : CHAIN_PRESETS,
        args.query,
        (preset) => `${preset.name} ${preset.category} ${preset.desc}`,
      );
      return {
        count: presets.length,
        presets: presets.slice(0, args.limit ?? 30).map((preset) => ({
          id: preset.id,
          name: preset.name,
          category: preset.category,
          description: preset.desc,
          filters: preset.filters.map((step) => step.name),
        })),
      };
    },
  },
  {
    name: `${TOOL_PREFIX}getCurrentChain`,
    title: "Read the picture, layers and filters",
    description:
      "Read what is open: the picture or video, the layers drawn on it from the bottom up, and the filters with their current options.",
    inputSchema: { type: "object", properties: {} },
    // A shared link can bring its own texts.
    annotations: { readOnlyHint: true, untrustedContentHint: true },
    execute: async () => {
      const state = bindings.getState();
      const { inputImage, video } = state;
      return {
        source: inputImage
          ? {
              kind: video ? "video" : "image",
              width: inputImage.width,
              height: inputImage.height,
              ...(video && { time: video.currentTime, duration: video.duration }),
            }
          : null,
        layers: describeLayers(state),
        ...(state.animation && { animation: describeAnimation(state) }),
        chain: describeChain(state),
      };
    },
  },
  {
    name: `${TOOL_PREFIX}preview`,
    title: "Preview a chain",
    description:
      "Render a small picture of a chain on the loaded image or current video frame, without changing the editor. Use a preset, saved look or filters, or omit all three for the current chain. Fine patterns look coarser than in the full result. During a show use liveState with preview instead.",
    inputSchema: {
      type: "object",
      properties: {
        saved: { type: "string", description: "Saved look name from liveBin" },
        preset: PRESET_SCHEMA,
        filters: STEPS_SCHEMA,
        size: {
          type: "integer",
          minimum: 64,
          maximum: 1024,
          description: `Longest side in pixels. ${PREVIEW_SIZE} if left out.`,
        },
      },
    },
    annotations: { readOnlyHint: true },
    execute: async (rawArgs) => {
      if (bindings.live?.active()) throw new Error("Use liveState with preview during a show.");
      const args = (rawArgs || {}) as ChainArgs & { size?: number; saved?: string };
      const size = args.size ?? PREVIEW_SIZE;
      if (!(size >= 64 && size <= 1024)) throw new Error("size must be between 64 and 1024");
      const isCurrent = args.preset === undefined && args.filters === undefined;
      if (args.saved !== undefined && (!isCurrent || typeof args.saved !== "string"))
        throw new Error("Use one saved name, preset or filters");
      const steps =
        args.saved !== undefined
          ? cueLook({ saved: args.saved }).steps
          : isCurrent
            ? bindings
                .getState()
                .chain.flatMap((entry) => {
                  const area = entry.area && areasOf(bindings.getState().layers).get(entry.area);
                  return entry.area && !area ? [] : [{ entry, area }];
                })
                .map(({ entry, area }) => ({
                  ...(area ? { area } : {}),
                  name: entry.displayName,
                  filter: {
                    ...entry.filter,
                    options: optionsAt(entry, videoTimeOf(bindings.getState())),
                  } as FilterDefinition,
                  enabled: entry.enabled !== false,
                  mix: mixAt(entry, videoTimeOf(bindings.getState())) ?? null,
                  branch: entry.branch,
                }))
            : readSteps(bindings.getFilterList(), args);
      const source = bindings.getSource();
      if (!source) throw new Error("No image or video is loaded. Use loadMedia first.");
      requireReview(steps);
      const canvas = await drawPreview(source, steps, size, previewColors(bindings.getState()));
      return {
        width: canvas.width,
        height: canvas.height,
        ...measure(canvas),
        dataUrl: canvas.toDataURL("image/webp", 0.85),
      };
    },
  },
  {
    name: `${TOOL_PREFIX}setChain`,
    title: "Set the filter chain",
    description:
      "Replace the filters of the picture with a preset or a list of filters, and wait for the result. An area painted with draw has filters of its own. All share a limit of 16. One undo step.",
    inputSchema: {
      type: "object",
      properties: {
        preset: PRESET_SCHEMA,
        filters: STEPS_SCHEMA,
        area: {
          type: "string",
          description:
            'Id of the area layer whose filters these are, or "picture" for the whole picture. The one that is being edited if left out.',
        },
      },
    },
    execute: async (rawArgs) => {
      const args = (rawArgs || {}) as ChainArgs & { area?: unknown };
      // Read in full first, so that a mistake leaves the editor alone.
      const steps = readSteps(bindings.getFilterList(), args);
      requireReview(steps);
      if (steps.some((s) => s.filter.name === "Custom shader")) {
        await checkShaders(steps, bindings.signal);
        bindings.signal?.throwIfAborted();
        if (bindings.live?.active()) throw new Error("Live is active. Use liveCue.");
      }
      const previous = bindings.getState();
      const wanted = args.area === "picture" ? undefined : args.area;
      const at =
        args.area === undefined
          ? previous.activeIndex
          : previous.chain.findIndex((one) => one.area === wanted);
      if (at < 0)
        throw new Error(`No filter area has the id "${String(args.area)}". See getCurrentChain.`);
      const area = previous.chain[at]?.area;
      const room = MAX_CHAIN_LENGTH - previous.chain.filter((one) => one.area !== area).length;
      if (steps.length > room)
        throw new Error(`There is room for ${room} filters here, as the others are used elsewhere`);
      const actions = bindings.getActions();
      if (at !== previous.activeIndex) actions.chainSetActive(at);
      steps.forEach(({ name, filter, enabled, mix, branch }, index) => {
        const add = index === 0 ? actions.selectFilter : actions.chainAdd;
        add(name, filter, { enabled, mix, ...(branch && { branch }) });
      });
      const rendered = await bindings.waitForResult?.(previous, bindings.signal);
      return { filters: steps.map((step) => step.name), rendered: rendered ?? false };
    },
  },
  {
    name: `${TOOL_PREFIX}updateFilter`,
    title: "Change a filter",
    description:
      "Change options of one filter in the chain, turn it on or off, or set its strength, and wait for the result. Other options stay as they are.",
    inputSchema: {
      type: "object",
      required: ["index"],
      properties: {
        index: { type: "integer", minimum: 0, description: "Place in getCurrentChain, from 0." },
        options: {
          type: "object",
          description: "Option names and new values. See describeFilter.",
        },
        enabled: { type: "boolean" },
        linearLight: { type: "boolean" },
        strength: { type: "number", minimum: 0, maximum: 100, description: "Percent." },
        branch: {
          type: "object",
          description: "Changes the branch that the filter is on.",
          properties: BRANCH_PROPERTIES,
        },
      },
    },
    execute: async (rawArgs) => {
      const args = (rawArgs || {}) as {
        index?: number;
        options?: unknown;
        enabled?: boolean;
        strength?: number;
        linearLight?: boolean;
        branch?: Record<string, unknown>;
      };
      const previous = bindings.getState();
      const entry = previous.chain[args.index as number];
      if (!entry)
        throw new Error(
          `No filter at index ${args.index}. The chain has ${previous.chain.length}, from 0.`,
        );
      const options = readOptions(entry, args.options);
      const changes = [
        { filter: { ...entry.filter, options: { ...entry.filter.options, ...options } } },
      ];
      requireReview(changes);
      if ("shader" in options) {
        await checkShaders(changes, bindings.signal);
        bindings.signal?.throwIfAborted();
        if (bindings.getState().chain !== previous.chain || bindings.live?.active())
          throw new Error("The chain changed. Read it again.");
      }
      const strength = args.strength === undefined ? null : readStrength(args.strength);
      if (args.branch && !entry.branch) throw new Error("This filter is not on a branch");
      const linearLight = readLinearLight(args.linearLight);
      const change = args.branch && readBranchChange(args.branch, entry.branch?.mix);
      const actions = bindings.getActions();
      if (change)
        actions.chainSetBranch(entry.id, {
          ...change,
          ...(change.mix && { mix: { ...entry.branch?.mix, ...change.mix } }),
        });
      // As the sliders do, one with keyframes gets a keyframe at the current time.
      const time = videoTimeOf(previous);
      let keys = entry.keys;
      const animate = (name: string, value: number) => {
        if (time === null || !keys?.[name]) return false;
        keys = { ...keys, [name]: setKey(keys[name], time, value) };
        return true;
      };
      for (const [name, value] of Object.entries(options))
        if (!animate(name, value as number))
          actions.setFilterOption(name, value as never, args.index);
      if (args.enabled !== undefined && args.enabled !== (entry.enabled !== false))
        actions.chainToggle(entry.id);
      const changeStrength = strength !== null && !animate(STRENGTH, strength);
      if (changeStrength || linearLight !== undefined)
        actions.chainSetMix(
          entry.id,
          validMix({
            ...entry.mix,
            ...(changeStrength && { strength }),
            ...(linearLight !== undefined && { linearLight }),
          }),
        );
      if (keys && keys !== entry.keys) actions.chainSetKeys(entry.id, keys);
      const rendered = await bindings.waitForResult?.(previous, bindings.signal);
      return {
        id: filterIdOf(entry.displayName),
        name: entry.displayName,
        changed: Object.keys(options),
        rendered: rendered ?? false,
      };
    },
  },
  {
    name: `${TOOL_PREFIX}undo`,
    title: "Undo",
    description: "Undo the last change to the filters, layers or size of the picture.",
    inputSchema: { type: "object", properties: {} },
    execute: async () => {
      const previous = bindings.getState();
      if (!bindings.undo?.()) throw new Error("There is nothing to undo");
      const rendered = await bindings.waitForResult?.(previous, bindings.signal);
      const state = bindings.getState();
      return {
        layers: describeLayers(state),
        ...(state.animation && { animation: describeAnimation(state) }),
        chain: describeChain(state),
        rendered: rendered ?? false,
      };
    },
  },
  {
    name: `${TOOL_PREFIX}loadMedia`,
    title: "Load media into Ditherer",
    description:
      "Open one image or video from a URL or base64 data URL. If a project is open, it becomes another picture of that.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Remote or relative URL to media." },
        dataUrl: { type: "string", description: "data:* base64 string for media." },
        filename: { type: "string" },
        mimeType: { type: "string" },
        volume: { type: "number" },
        playbackRate: { type: "number" },
      },
    },
    execute: async (rawArgs) => {
      const args = (rawArgs || {}) as {
        url?: string;
        dataUrl?: string;
        filename?: string;
        mimeType?: string;
        volume?: number;
        playbackRate?: number;
      };
      const actions = bindings.getActions();
      const state = bindings.getState();
      const volume = typeof args.volume === "number" ? args.volume : state.videoVolume;
      const playbackRate =
        typeof args.playbackRate === "number" ? args.playbackRate : state.videoPlaybackRate;
      if (Boolean(args.url) === Boolean(args.dataUrl))
        throw new Error("Provide exactly one of url or dataUrl");
      if (!Number.isFinite(volume) || volume < 0 || volume > 1)
        throw new Error("volume must be between 0 and 1");
      if (!Number.isFinite(playbackRate) || playbackRate <= 0 || playbackRate > 16)
        throw new Error("playbackRate must be greater than 0 and at most 16");

      let file: File;
      if (args.url) {
        const res = await fetch(args.url, { signal: bindings.signal ?? null });
        bindings.signal?.throwIfAborted();
        if (!res.ok) throw new Error(`Failed to fetch media: ${res.status}`);
        const blob = await res.blob();
        bindings.signal?.throwIfAborted();
        const inferredName = args.filename || args.url.split("/").pop() || "media";
        file = new File([blob], inferredName, {
          type: args.mimeType || blob.type || "application/octet-stream",
        });
      } else if (args.dataUrl) {
        file = dataUrlToFile(args.dataUrl, args.filename || "uploaded-media", args.mimeType);
      } else throw new Error("Provide exactly one of url or dataUrl");

      const previousState = bindings.getState();
      if (bindings.openFile) await bindings.openFile(file, volume, playbackRate, bindings.signal);
      else await actions.loadMediaAsync(file, volume, playbackRate);
      await bindings.waitForMediaReady?.(
        {
          inputImage: previousState.inputImage,
          outputImage: previousState.outputImage,
          video: previousState.video,
        },
        bindings.signal,
      );
      return {
        ok: true,
        filename: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
      };
    },
  },
  {
    name: `${TOOL_PREFIX}exportImage`,
    title: "Export current image",
    description:
      "Use pattern for a printable counted chart or inspectPalette for visible color counts. Encode Ditherer's current visible filtered frame as PNG, JPEG, or WebP, optionally downloading it or returning a data URL.",
    inputSchema: {
      type: "object",
      properties: {
        format: { type: "string", enum: ["png", "jpeg", "webp"] },
        profile: {
          type: "string",
          enum: ["srgb", "display-p3", "srgb16", "pq16"],
          description:
            "PNG output as sRGB or Display P3 ICC, 16-bit sRGB or 16-bit Rec. 2020 PQ (203-nit white)",
        },
        targetPalette: {
          type: "string",
          description: "Palette name for exact membership checks or to constrain PNG colors",
        },
        inspectPalette: { type: "boolean" },
        extractPalette: {
          type: "string",
          enum: EXTRACT_ALGORITHMS.map((m) => m.value),
          description:
            "Return RGBA swatches from the input image. GRADIENT covers the gaps between tones, DISTINCT preserves accents, ORDER reads a swatch sheet in image order, TOP ranks by frequency.",
        },
        colorCount: { type: "integer", minimum: 1, maximum: 256 },
        pattern: {
          type: "string",
          enum: ["Stitches", "Beads", "Tiles"],
          description: "Make a chart at up to 320 cells on the long edge, using up to 32 colors.",
        },
        quality: { type: "number" },
        filename: { type: "string" },
        download: { type: "boolean" },
        returnDataUrl: { type: "boolean" },
      },
    },
    execute: async (rawArgs) => {
      const args = (rawArgs || {}) as {
        format?: "png" | "jpeg" | "webp";
        pattern?: "Stitches" | "Beads" | "Tiles";
        profile?: "srgb" | "display-p3" | "srgb16" | "pq16";
        targetPalette?: string;
        inspectPalette?: boolean;
        extractPalette?: ExtractMode;
        colorCount?: number;
        quality?: number;
        filename?: string;
        download?: boolean;
        returnDataUrl?: boolean;
      };
      if (args.extractPalette !== undefined) {
        if (!EXTRACT_ALGORITHMS.some((m) => m.value === args.extractPalette))
          throw new Error("Unknown extraction method");
        const count = args.colorCount ?? 16;
        if (!Number.isInteger(count) || count < 1 || count > 256)
          throw new Error("Choose 1 to 256 colors");
        const input = bindings.getState().inputCanvas;
        const colors = await extractFromImage(
          input instanceof HTMLCanvasElement ? input : null,
          args.extractPalette,
          count,
        );
        bindings.signal?.throwIfAborted();
        if (!colors) throw new Error("No visible input pixels");
        return { colors };
      }
      const canvas = bindings.getOutputCanvas();
      if (!canvas || canvas.width === 0 || canvas.height === 0)
        throw new Error("No output canvas to export");
      const format = args.format || "png";
      if (!["png", "jpeg", "webp"].includes(format))
        throw new Error("format must be png, jpeg, or webp");
      const mimeType = `image/${format}`;
      const quality = typeof args.quality === "number" ? args.quality : 0.92;
      if (!Number.isFinite(quality) || quality < 0 || quality > 1)
        throw new Error("quality must be between 0 and 1");
      const release = await bindings.holdQuality?.(bindings.signal);
      if (args.pattern || args.inspectPalette) {
        try {
          const { inspectColors, chart, printChart } = await import("utils/pattern");
          bindings.signal?.throwIfAborted();
          const work = document.createElement("canvas");
          const scale = args.pattern ? Math.min(1, 320 / Math.max(canvas.width, canvas.height)) : 1;
          work.width = Math.max(1, Math.round(canvas.width * scale));
          work.height = Math.max(1, Math.round(canvas.height * scale));
          const ctx = work.getContext("2d")!;
          ctx.drawImage(canvas, 0, 0, work.width, work.height);
          const data = ctx.getImageData(0, 0, work.width, work.height);
          if (!args.pattern) {
            if (
              args.targetPalette &&
              !Object.prototype.hasOwnProperty.call(THEMES, args.targetPalette)
            )
              throw new Error("Unknown target palette");
            return inspectColors(data, args.targetPalette ? THEMES[args.targetPalette] : undefined);
          }
          if (!["Stitches", "Beads", "Tiles"].includes(args.pattern))
            throw new Error("Unknown pattern type");
          const grid = chart(data, 32);
          const blob = new Blob([printChart(grid, args.pattern)], { type: "text/html" });
          if (args.download) triggerDownload(blob, "pattern.html");
          return {
            width: grid.width,
            height: grid.height,
            key: grid.key,
            dataUrl: args.returnDataUrl ? await blobToDataUrl(blob, bindings.signal) : undefined,
          };
        } finally {
          release?.();
        }
      }
      const blob = await (
        args.targetPalette
          ? import("utils/proof").then(({ palettePng }) => {
              bindings.signal?.throwIfAborted();
              if (
                format !== "png" ||
                args.profile ||
                !args.targetPalette ||
                !Object.prototype.hasOwnProperty.call(THEMES, args.targetPalette)
              )
                throw new Error("Choose an existing palette and an unprofiled PNG");
              return palettePng(canvas, THEMES[args.targetPalette]);
            })
          : args.profile
            ? import("components/SaveAs/export/profilePng").then(async ({ profilePng }) => {
                bindings.signal?.throwIfAborted();
                if (format === "png" && (args.profile === "srgb16" || args.profile === "pq16")) {
                  const { deepCanvas } = await import("components/SaveAs/export/deepPng");
                  bindings.signal?.throwIfAborted();
                  return deepCanvas(canvas, args.profile === "pq16");
                }
                if (format !== "png" || (args.profile !== "srgb" && args.profile !== "display-p3"))
                  throw new Error("Choose an RGB profile for PNG");
                const original =
                  args.profile === "display-p3"
                    ? await import("components/SaveAs/export/nativeP3").then(({ nativeP3 }) =>
                        nativeP3(bindings.getState(), canvas.width, canvas.height, bindings.signal),
                      )
                    : null;
                bindings.signal?.throwIfAborted();
                return profilePng(canvas, args.profile, original);
              })
            : new Promise<Blob>((resolve, reject) => {
                bindings.signal?.throwIfAborted();
                canvas.toBlob(
                  (b) => (b ? resolve(b) : reject(new Error("Failed to export image"))),
                  mimeType,
                  format === "png" ? undefined : quality,
                );
              })
      ).finally(() => release?.());

      bindings.signal?.throwIfAborted();
      if (args.download) {
        triggerDownload(blob, args.filename || `ditherer-export.${format}`);
      }
      return {
        ok: true,
        mimeType,
        width: canvas.width,
        height: canvas.height,
        sizeBytes: blob.size,
        dataUrl: args.returnDataUrl ? await blobToDataUrl(blob, bindings.signal) : undefined,
      };
    },
  },
  {
    name: `${TOOL_PREFIX}exportVideo`,
    title: "Export a short video",
    description:
      "Record Ditherer's current visible filtered canvas as a short WebM clip, optionally downloading it or returning a data URL.",
    inputSchema: {
      type: "object",
      properties: {
        durationSeconds: { type: "number", description: "Clip duration in seconds." },
        fps: { type: "number", description: "Recording FPS." },
        mimeType: { type: "string", description: "Optional preferred MIME type." },
        filename: { type: "string" },
        download: { type: "boolean" },
        returnDataUrl: { type: "boolean" },
      },
    },
    execute: async (rawArgs) => {
      const args = (rawArgs || {}) as {
        durationSeconds?: number;
        fps?: number;
        mimeType?: string;
        filename?: string;
        download?: boolean;
        returnDataUrl?: boolean;
      };
      const canvas = bindings.getOutputCanvas();
      if (!canvas || canvas.width === 0 || canvas.height === 0)
        throw new Error("No output canvas to export");

      const state = bindings.getState();
      const fallbackDuration =
        state.video && Number.isFinite(state.video.duration) && state.video.duration > 0
          ? Math.min(15, state.video.duration)
          : 5;
      const durationSeconds = Number(args.durationSeconds ?? fallbackDuration);
      const fps = Math.round(Number(args.fps ?? 30));
      if (!Number.isFinite(durationSeconds) || durationSeconds < 0.25 || durationSeconds > 30) {
        throw new Error("durationSeconds must be between 0.25 and 30");
      }
      if (!Number.isFinite(fps) || fps < 5 || fps > 60)
        throw new Error("fps must be between 5 and 60");
      const release = await bindings.holdQuality?.(bindings.signal);
      const plays =
        !bindings.signal?.aborted &&
        Boolean(state.animation) &&
        !state.video &&
        state.playingFrame === null;
      let blob: Blob;
      try {
        if (plays) bindings.getActions().showFrame(0, true);
        blob = await recordCanvas(canvas, durationSeconds, fps, args.mimeType, bindings.signal);
      } catch (error) {
        if (!bindings.signal?.aborted) console.error("[webmcp] Video export failed", error);
        throw error;
      } finally {
        if (plays) bindings.getActions().showFrame(state.frame);
        release?.();
      }

      const ext = blob.type.includes("mp4") ? "mp4" : "webm";
      bindings.signal?.throwIfAborted();
      if (args.download) {
        triggerDownload(blob, args.filename || `ditherer-export.${ext}`);
      }
      return {
        ok: true,
        mimeType: blob.type || pickRecorderMimeType(args.mimeType),
        durationSeconds,
        fps,
        width: canvas.width,
        height: canvas.height,
        sizeBytes: blob.size,
        dataUrl: args.returnDataUrl ? await blobToDataUrl(blob, bindings.signal) : undefined,
      };
    },
  },
];

/**
 * Chrome tells an agent only that a tool failed, not what a thrown error says,
 * so the reason is returned for the agent to act on.
 */
export const createTools = (bindings: WebMCPBindings): WebMCPTool[] =>
  [
    ...tools(bindings),
    ...drawingTools(bindings, TOOL_PREFIX),
    ...liveTools(bindings, TOOL_PREFIX),
  ].map((tool) => ({
    ...tool,
    execute: async (args) => {
      try {
        // An editor write would bypass takeover and persist in the open project.
        if (
          bindings.live?.active() &&
          /\.(setChain|updateFilter|undo|loadMedia|newCanvas|draw|setLayer|mapGamut|resizePicture|setFrames|setProject)$/.test(
            tool.name,
          )
        )
          return {
            error:
              "Live is active. Use liveCue for the show. Ask the person to end Live before editing the project.",
          };
        return await tool.execute(args);
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error) };
      }
    },
  }));
