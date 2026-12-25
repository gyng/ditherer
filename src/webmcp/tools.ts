import { areasOf, layerName, type Layer } from "utils/layers";
import {
  BRANCH_BLENDS,
  getFilterHistory,
  hasTemporalBehavior,
  validBranch,
  validMix,
  withoutOff,
} from "@gyng/ditherer-filters";
import type {
  BranchBlend,
  FilterArea,
  FilterBranch,
  FilterDefinition,
  FilterListEntry,
  FilterMix,
} from "@gyng/ditherer-filters";
import { CHAIN_PRESETS } from "components/ChainList/presets";
import type { BranchChange } from "reducers/branches";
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
import { describeOptionDefinition, describeOptionValue, readOptionValue } from "./options";

export type WebMCPTool = {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  execute: (args?: unknown) => unknown | Promise<unknown>;
  annotations?: Record<string, unknown>;
};

export type WebMCPBindings = {
  getState: () => FilterState;
  getActions: () => FilterActions;
  getFilterList: () => FilterListEntry[];
  getOutputCanvas: () => HTMLCanvasElement | null;
  /** The picture the chain starts from. */
  getSource: () => CanvasImageSource | null;
  /** Waits until a change to the chain is on screen. False if that takes too long. */
  waitForResult?: (previous: FilterState) => Promise<boolean>;
  newCanvas?: (size: { width: number; height: number; color: string | null }) => void;
  /** As a person opens one, so that it keeps what is open now. */
  openFile?: (file: File, volume: number, playbackRate: number) => Promise<void> | undefined;
  /** One undo step, with the layers for it. */
  replacePicture?: (picture: HTMLCanvasElement, layers: Layer[]) => void;
  projects?: {
    /** `shown` is counted from 0. Null if none is open. */
    current: () => Promise<{
      name: string;
      pictures: { id: string; name: string }[];
      shown: number;
    } | null>;
    /** The kept ones, with the id of their first picture. */
    list: () => Promise<{ name: string; pictures: number; first: string }[]>;
    save: (name: string) => Promise<boolean>;
    open: (id: string) => Promise<boolean>;
    close: () => Promise<void>;
  };
  /** Returns false if there is nothing to undo. */
  undo?: () => boolean;
  /** Keeps a playing video at full quality until the returned call. */
  holdQuality?: () => Promise<() => void>;
  waitForMediaReady?: (
    previousState: Pick<FilterState, "inputImage" | "outputImage" | "video">,
  ) => Promise<void>;
};

const TOOL_PREFIX = "ditherer.";

type Step = {
  name: string;
  filter: FilterDefinition;
  enabled: boolean;
  mix: FilterMix | null;
  area?: FilterArea;
  branch?: FilterBranch | undefined;
};

const BRANCH_PROPERTIES = {
  from: {
    enum: ["split", "original"],
    description: "The picture it starts from: where it splits off (default), or the original.",
  },
  blend: { enum: ["normal", ...BRANCH_BLENDS], description: "How it is laid over the chain." },
  strength: { type: "number", minimum: 0, maximum: 100, description: "Percent of it that shows." },
};
const STEPS_SCHEMA = {
  type: "array",
  maxItems: MAX_CHAIN_LENGTH,
  description: "Filters in the order they run.",
  items: {
    type: "object",
    required: ["name"],
    properties: {
      name: { type: "string", description: "Filter name from listFilters." },
      options: {
        type: "object",
        description: "Only what differs from the defaults. See describeFilter.",
      },
      enabled: { type: "boolean" },
      strength: {
        type: "number",
        minimum: 0,
        maximum: 100,
        description: "Percent. 100 if left out.",
      },
      branch: {
        type: "object",
        required: ["name"],
        description:
          "Puts the filter on a branch, whose result is laid over that of the chain. Give the next filters of the same branch only its name.",
        properties: {
          name: { type: "string" },
          beside: {
            type: "integer",
            minimum: 0,
            description:
              "How many filters of the chain right before it run beside it. 0 if left out: it starts from their result.",
          },
          ...BRANCH_PROPERTIES,
        },
      },
    },
  },
};
const PRESET_SCHEMA = { type: "string", description: "Preset name from listPresets." };

const byWords = <T>(list: T[], query: string | undefined, text: (item: T) => string) => {
  const words = (query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((item) => {
    const haystack = text(item).toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
};

const optionDefinitions = (filter: FilterDefinition | undefined) =>
  Object.fromEntries(
    Object.entries(filter?.optionTypes ?? {})
      .filter(([, { type }]) => type !== "ACTION" && type !== "THRESHOLD_MAP_PREVIEW")
      .map(([name, definition]) => [name, describeOptionDefinition(definition)]),
  );

const readOptions = (
  entry: { displayName: string; filter?: FilterDefinition },
  options: unknown = {},
) => {
  if (typeof options !== "object" || options === null || Array.isArray(options))
    throw new Error("options must be an object of option names and values");
  return Object.fromEntries(
    Object.entries(options).map(([name, value]) => [name, readOptionValue(entry, name, value)]),
  );
};

const readStrength = (value: unknown) => {
  if (value === undefined) return 1;
  if (typeof value !== "number" || !(value >= 0 && value <= 100))
    throw new Error("strength must be between 0 and 100");
  return value / 100;
};

const findFilter = (list: FilterListEntry[], name: unknown) => {
  const wanted = String(name ?? "")
    .trim()
    .toLowerCase();
  const found = list.find((entry) => entry.displayName.toLowerCase() === wanted);
  if (found) return found;
  const near = byWords(list, wanted, (entry) => entry.displayName).slice(0, 5);
  const hint = near.length
    ? `Did you mean ${near.map((entry) => entry.displayName).join(", ")}?`
    : "Use listFilters to find names.";
  throw new Error(`No filter is named "${String(name ?? "")}". ${hint}`);
};

const readBranchChange = (given: Record<string, unknown>): BranchChange => {
  const { from, blend, strength } = given;
  if (from !== undefined && from !== "split" && from !== "original")
    throw new Error('A branch starts from "split" or "original"');
  if (blend !== undefined && blend !== "normal" && !BRANCH_BLENDS.includes(blend as BranchBlend))
    throw new Error(`A branch blends as normal, ${BRANCH_BLENDS.join(", ")}`);
  return {
    ...(from !== undefined && { from: from === "original" ? "source" : undefined }),
    ...(blend !== undefined && { blend: blend === "normal" ? undefined : (blend as BranchBlend) }),
    ...(strength !== undefined && { mix: { strength: readStrength(strength) } }),
  };
};

type ChainArgs = { preset?: unknown; filters?: unknown };

const readSteps = (list: FilterListEntry[], { preset, filters }: ChainArgs): Step[] => {
  if ((preset === undefined) === (filters === undefined))
    throw new Error("Provide exactly one of preset or filters");
  let wanted: unknown = filters;
  if (preset !== undefined) {
    const name = String(preset).trim();
    const found = CHAIN_PRESETS.find((candidate) => candidate.name === name);
    if (!found) throw new Error(`Preset not found: ${name}. Use listPresets to find names.`);
    wanted = found.filters;
  }
  if (!Array.isArray(wanted) || wanted.length === 0 || wanted.length > MAX_CHAIN_LENGTH)
    throw new Error(`filters must list 1 to ${MAX_CHAIN_LENGTH} filters`);
  const branches = new Map<string, FilterBranch>();
  let open = "";
  const branchOf = (value: unknown) => {
    if (value === undefined) {
      open = "";
      return undefined;
    }
    const given = (value ?? {}) as Record<string, unknown>;
    const name = typeof given.name === "string" ? given.name.trim() : "";
    if (!name) throw new Error("A branch needs a name");
    const known = branches.get(name);
    if (known && open !== name)
      throw new Error(`The filters of branch "${name}" must follow each other`);
    open = name;
    if (known) return known;
    if (
      given.beside !== undefined &&
      !(Number.isInteger(given.beside) && Number(given.beside) >= 0)
    )
      throw new Error("beside must be a whole number from 0");
    const branch = validBranch({
      id: crypto.randomUUID(),
      beside: given.beside,
      ...readBranchChange(given),
    })!;
    branches.set(name, branch);
    return branch;
  };
  return wanted.map((raw) => {
    const step = (raw ?? {}) as Record<string, unknown>;
    const entry = findFilter(list, step.name);
    const { filter } = entry;
    // A preset's options are already as the filter takes them.
    const options =
      preset === undefined
        ? readOptions(entry, step.options)
        : (step.options as object | undefined);
    return {
      name: entry.displayName,
      filter: { ...filter, options: { ...(filter.defaults ?? filter.options), ...options } },
      enabled: step.enabled !== false,
      mix: validMix(
        preset === undefined ? { strength: readStrength(step.strength) } : (step.mix ?? {}),
      ),
      branch:
        preset === undefined ? branchOf(step.branch) : (step.branch as FilterBranch | undefined),
    } as Step;
  });
};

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

const drawPreview = async (source: CanvasImageSource, steps: Step[], size: number) => {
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
  if (shown.length === 0) return input;
  const moves = shown.some(
    ({ filter }) =>
      hasTemporalBehavior({ filter } as never) ||
      Object.values(getFilterHistory(filter)).some(Boolean),
  );
  const history: PreviewHistory = new Map();
  let output = input;
  for (let frameIndex = 0; frameIndex < (moves ? PREVIEW_FRAMES : 1); frameIndex += 1) {
    output = await renderPreview({
      input,
      steps: shown.map(({ name, filter, mix, area, branch }) => ({
        ...(area && { area }),
        branch,
        name,
        filter,
        options: (filter.options ?? {}) as never,
        mix,
      })),
      history,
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
      name: entry.displayName,
      enabled: entry.enabled !== false,
      ...(area && { area: layerName(area, state.layers), areaId: area.id }),
      strength: Math.round((mix?.strength ?? 1) * 100),
      ...(entry.branch && {
        branch: {
          id: entry.branch.id,
          beside: entry.branch.beside ?? 0,
          from: entry.branch.from ? "original" : "split",
          blend: entry.branch.blend ?? "normal",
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
        category: { type: "string", description: "Exact category. The result lists them." },
        limit: { type: "integer", minimum: 1, maximum: 400, description: "30 if left out." },
      },
    },
    annotations: { readOnlyHint: true },
    execute: async (rawArgs) => {
      const args = (rawArgs || {}) as { category?: string; query?: string; limit?: number };
      const category = args.category?.trim().toLowerCase();
      const all = bindings.getFilterList();
      const list = byWords(
        category ? all.filter((entry) => entry.category.toLowerCase() === category) : all,
        args.query,
        (entry) => `${entry.displayName} ${entry.category} ${entry.description || ""}`,
      );
      return {
        count: list.length,
        filters: list.slice(0, args.limit ?? 30).map((entry) => ({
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
      properties: { name: { type: "string", description: "Filter name from listFilters." } },
    },
    annotations: { readOnlyHint: true },
    execute: async (rawArgs) => {
      const { displayName, category, description, filter } = findFilter(
        bindings.getFilterList(),
        (rawArgs as { name?: string } | undefined)?.name,
      );
      return { name: displayName, category, description, options: optionDefinitions(filter) };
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
      "Render a small picture of a chain on the loaded image or current video frame, without changing the editor. Previews the current chain if neither preset nor filters is given. Fine patterns look coarser than in the full result.",
    inputSchema: {
      type: "object",
      properties: {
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
      const args = (rawArgs || {}) as ChainArgs & { size?: number };
      const size = args.size ?? PREVIEW_SIZE;
      if (!(size >= 64 && size <= 1024)) throw new Error("size must be between 64 and 1024");
      const isCurrent = args.preset === undefined && args.filters === undefined;
      const steps = isCurrent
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
      const canvas = await drawPreview(source, steps, size);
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
      const rendered = await bindings.waitForResult?.(previous);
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
        branch?: Record<string, unknown>;
      };
      const previous = bindings.getState();
      const entry = previous.chain[args.index as number];
      if (!entry)
        throw new Error(
          `No filter at index ${args.index}. The chain has ${previous.chain.length}, from 0.`,
        );
      const options = readOptions(entry, args.options);
      const strength = args.strength === undefined ? null : readStrength(args.strength);
      if (args.branch && !entry.branch) throw new Error("This filter is not on a branch");
      const change = args.branch && readBranchChange(args.branch);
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
      if (strength !== null && !animate(STRENGTH, strength))
        actions.chainSetMix(entry.id, validMix({ ...entry.mix, strength }));
      if (keys && keys !== entry.keys) actions.chainSetKeys(entry.id, keys);
      const rendered = await bindings.waitForResult?.(previous);
      return {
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
      const rendered = await bindings.waitForResult?.(previous);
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
        const res = await fetch(args.url);
        if (!res.ok) throw new Error(`Failed to fetch media: ${res.status}`);
        const blob = await res.blob();
        const inferredName = args.filename || args.url.split("/").pop() || "media";
        file = new File([blob], inferredName, {
          type: args.mimeType || blob.type || "application/octet-stream",
        });
      } else if (args.dataUrl) {
        file = dataUrlToFile(args.dataUrl, args.filename || "uploaded-media", args.mimeType);
      } else throw new Error("Provide exactly one of url or dataUrl");

      const previousState = bindings.getState();
      if (bindings.openFile) await bindings.openFile(file, volume, playbackRate);
      else await actions.loadMediaAsync(file, volume, playbackRate);
      await bindings.waitForMediaReady?.({
        inputImage: previousState.inputImage,
        outputImage: previousState.outputImage,
        video: previousState.video,
      });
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
      "Encode Ditherer's current visible filtered frame as PNG, JPEG, or WebP, optionally downloading it or returning a data URL.",
    inputSchema: {
      type: "object",
      properties: {
        format: { type: "string", enum: ["png", "jpeg", "webp"] },
        quality: { type: "number" },
        filename: { type: "string" },
        download: { type: "boolean" },
        returnDataUrl: { type: "boolean" },
      },
    },
    execute: async (rawArgs) => {
      const args = (rawArgs || {}) as {
        format?: "png" | "jpeg" | "webp";
        quality?: number;
        filename?: string;
        download?: boolean;
        returnDataUrl?: boolean;
      };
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
      const release = await bindings.holdQuality?.();
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error("Failed to export image"))),
          mimeType,
          format === "png" ? undefined : quality,
        );
      }).finally(() => release?.());

      if (args.download) {
        triggerDownload(blob, args.filename || `ditherer-export.${format}`);
      }
      return {
        ok: true,
        mimeType,
        width: canvas.width,
        height: canvas.height,
        sizeBytes: blob.size,
        dataUrl: args.returnDataUrl ? await blobToDataUrl(blob) : undefined,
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
      const release = await bindings.holdQuality?.();
      const plays = Boolean(state.animation) && !state.video && state.playingFrame === null;
      let blob: Blob;
      try {
        if (plays) bindings.getActions().showFrame(0, true);
        blob = await recordCanvas(canvas, durationSeconds, fps, args.mimeType);
      } catch (error) {
        console.error("[webmcp] Video export failed", error);
        throw error;
      } finally {
        if (plays) bindings.getActions().showFrame(state.frame);
        release?.();
      }

      const ext = blob.type.includes("mp4") ? "mp4" : "webm";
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
        dataUrl: args.returnDataUrl ? await blobToDataUrl(blob) : undefined,
      };
    },
  },
];

/**
 * Chrome tells an agent only that a tool failed, not what a thrown error says,
 * so the reason is returned for the agent to act on.
 */
export const createTools = (bindings: WebMCPBindings): WebMCPTool[] =>
  [...tools(bindings), ...drawingTools(bindings, TOOL_PREFIX)].map((tool) => ({
    ...tool,
    execute: async (args) => {
      try {
        return await tool.execute(args);
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error) };
      }
    },
  }));
