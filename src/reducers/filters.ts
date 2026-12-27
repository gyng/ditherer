import { blockedCode, filterCode } from "@gyng/ditherer-filters";
const LOAD_IMAGE = "LOAD_IMAGE";
const LOAD_STATE = "LOAD_STATE";
const FILTER_IMAGE = "FILTER_IMAGE";
const SELECT_FILTER = "SELECT_FILTER";
const SET_LAYERS = "SET_LAYERS";
const SET_GLINT = "SET_GLINT";
const SET_ANIMATION = "SET_ANIMATION";
const SHOW_FRAME = "SHOW_FRAME";
const SET_GRAYSCALE = "SET_GRAYSCALE";
const SET_REAL_TIME_FILTERING = "SET_REAL_TIME_FILTERING";
const SET_INPUT_CANVAS = "SET_INPUT_CANVAS";
const SET_INPUT_VOLUME = "SET_INPUT_VOLUME";
const SET_INPUT_PLAYBACK_RATE = "SET_INPUT_PLAYBACK_RATE";
const SET_SCALE = "SET_SCALE";
const SET_OUTPUT_SCALE = "SET_OUTPUT_SCALE";
const SET_FILTER_OPTION = "SET_FILTER_OPTION";
const SET_FILTER_PALETTE_OPTION = "SET_FILTER_PALETTE_OPTION";
const ADD_PALETTE_COLOR = "ADD_PALETTE_COLOR";
const SET_SCALING_ALGORITHM = "SET_SCALING_ALGORITHM";
const SET_LINEARIZE = "SET_LINEARIZE";
const SET_WASM_ACCELERATION = "SET_WASM_ACCELERATION";
const SET_WEBGL_ACCELERATION = "SET_WEBGL_ACCELERATION";
const SET_RANDOM_CYCLE_SECONDS = "SET_RANDOM_CYCLE_SECONDS";
const SET_CHAIN_AUDIO_MODULATION = "SET_CHAIN_AUDIO_MODULATION";
const CHAIN_ADD = "CHAIN_ADD";
const CHAIN_REMOVE = "CHAIN_REMOVE";
const CHAIN_REORDER = "CHAIN_REORDER";
const CHAIN_SET_ACTIVE = "CHAIN_SET_ACTIVE";
const CHAIN_TOGGLE = "CHAIN_TOGGLE";
const CHAIN_SET_RESOLUTION = "CHAIN_SET_RESOLUTION";
const CHAIN_SET_MIX = "CHAIN_SET_MIX";
const CHAIN_SET_KEYS = "CHAIN_SET_KEYS";
const CHAIN_SET_BRANCH = "CHAIN_SET_BRANCH";
const CHAIN_REPLACE = "CHAIN_REPLACE";
const CHAIN_DUPLICATE = "CHAIN_DUPLICATE";
const CHAIN_PASTE = "CHAIN_PASTE";
const CHAIN_PASTE_SETTINGS = "CHAIN_PASTE_SETTINGS";

import {
  createPalette,
  floydSteinberg,
  paletteList,
  SCALING_ALGORITHM,
  THEMES,
  sameTrack,
  validBranch,
  validMix,
  type FilterBranch,
  type FilterDefinition,
  type FilterMix,
  type FilterOptionValues,
} from "@gyng/ditherer-filters";
import {
  hasV1SelectedState,
  isShareStateV2,
  type SerializedAudioVizModulation,
  type SerializedFilterReference,
  type SerializedFilterState,
  type SerializedPaletteState,
} from "context/shareStateTypes";
import type { EntryAudioModulation } from "utils/audioVizBridge";
import { validAnimation, type Animation } from "utils/frames";
import { validLayers, type Layer } from "utils/layers";
import { isLiveVideo, stopLiveVideo } from "utils/liveVideo";
import { RESOLUTIONS } from "utils/adaptiveResolution";
import { validKeyframes, type Keyframes } from "utils/keyframes";
import { currentOptionName, resolveRegisteredFilter } from "utils/registeredFilters";

import { arrangeBranches, trackAt, withBranch, type BranchChange } from "./branches";

type FilterOptionMap = FilterOptionValues;
type PaletteColor = number[];
export type StepTime = { id?: string; name: string; ms: number; backend?: string };
type ScalingAlgorithm = (typeof SCALING_ALGORITHM)[keyof typeof SCALING_ALGORITHM];
type PaletteOptionState = SerializedPaletteState & { options?: FilterOptionMap };
type DrawableImage = CanvasImageSource & { width: number; height: number };

export type ChainEntry = {
  codeOrigin?: string;
  id: string;
  displayName: string;
  filter: FilterDefinition;
  enabled: boolean;
  audioMod: EntryAudioModulation | null;
  /** The share of the full size it works at. Left out, it is chosen for it. */
  resolution?: number;
  /** How much of it shows, and where. Left out, all of it. */
  mix?: FilterMix;
  /** Settings that change over the time of a video. */
  keys?: Keyframes;
  /** The area it is for, by the id of its layer. Left out, the whole picture. */
  area?: string;
  /** The line beside the main one that it is on. All of a branch have the same. */
  branch?: FilterBranch;
};

export type SelectedFilterState = {
  displayName: string;
  name: string;
  filter: FilterDefinition;
};

/** Reads branches, which are written out only at their first filter. Each area has its own. */
const branchReader = () => {
  const known = new Map<string, FilterBranch>();
  return (value: unknown, area: unknown): { branch?: FilterBranch } => {
    const read = typeof value === "string" ? null : validBranch(value);
    const key = JSON.stringify([area, typeof value === "string" ? value : read?.id]);
    if (read && !known.has(key)) known.set(key, read);
    const branch = known.get(key);
    return branch ? { branch } : {};
  };
};

export const MAX_CHAIN_LENGTH = 16;
const MAX_SERIALIZED_CHAIN_ID_LENGTH = 256;
const MAX_SERIALIZED_DISPLAY_NAME_LENGTH = 256;

/** 1 is a choice too: always at full size. */
const isResolution = (value: unknown): value is number =>
  typeof value === "number" && RESOLUTIONS.includes(value);

/** Only one that does something is kept. */
const withMix = (value: unknown) => {
  const mix = validMix(value);
  return mix ? { mix } : {};
};

const withKeyframes = (value: unknown, filter: FilterDefinition, savedName = "") => {
  const named =
    typeof value === "object" && value !== null
      ? Object.fromEntries(
          Object.entries(value).map(([name, keys]) => [currentOptionName(savedName, name), keys]),
        )
      : value;
  const keys = validKeyframes(named, filter);
  return keys ? { keys } : {};
};

/** What an entry can start with besides its filter. */
export type EntryStart = {
  enabled?: boolean;
  mix?: FilterMix | null;
  branch?: FilterBranch | null;
  /** Starts a branch beside the filter with this id. */
  beside?: string;
  /** Goes right behind the filter with this id, on the same line unless `branch` is null. */
  behind?: string;
};

const sameArea = (one: ChainEntry | undefined, other: ChainEntry | undefined) =>
  one?.area === other?.area;

/** On the line of the filter before, on the main one, or on a new branch beside it. */
export type PastePlace = "line" | "main" | "branch";

/** With an id of its own, and on no line or area yet. */
const copyOfEntry = (source: ChainEntry): ChainEntry => ({
  id: crypto.randomUUID(),
  displayName: source.displayName,
  ...(source.codeOrigin && { codeOrigin: source.codeOrigin }),
  filter: { ...source.filter, options: { ...source.filter.options } },
  enabled: source.enabled,
  ...(source.resolution === undefined ? {} : { resolution: source.resolution }),
  ...withMix(source.mix),
  ...withKeyframes(source.keys, source.filter),
  audioMod: source.audioMod
    ? {
        connections: source.audioMod.connections.map((connection) => ({ ...connection })),
        normalizedMetrics: [...(source.audioMod.normalizedMetrics ?? [])],
      }
    : null,
});

const makeChainEntry = (
  displayName: string,
  filter: FilterDefinition,
  { enabled = true, mix, branch }: EntryStart = {},
): ChainEntry => ({
  id: crypto.randomUUID(),
  displayName,
  filter,
  enabled,
  ...(mix && { mix }),
  ...(branch && { branch }),
  audioMod: null,
});

const resolveImportedChainId = (value: unknown, usedIds: Set<string>): string => {
  if (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= MAX_SERIALIZED_CHAIN_ID_LENGTH &&
    !usedIds.has(value)
  ) {
    usedIds.add(value);
    return value;
  }
  let generated = crypto.randomUUID();
  while (usedIds.has(generated)) generated = crypto.randomUUID();
  usedIds.add(generated);
  return generated;
};

const deserializeRandomCycleSeconds = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;

const deserializeDisplayName = (fallback: string, ...values: unknown[]): string => {
  const valid = values.find(
    (value): value is string =>
      typeof value === "string" &&
      value.trim().length > 0 &&
      value.length <= MAX_SERIALIZED_DISPLAY_NAME_LENGTH,
  );
  return valid ?? fallback;
};

const deserializeAudioMod = (
  value: SerializedAudioVizModulation | null | undefined,
  savedName: string,
): EntryAudioModulation | null => {
  if (!value || typeof value !== "object") return null;
  const connections = Array.isArray(value.c)
    ? value.c
        .filter(
          (connection) =>
            typeof connection?.k === "string" &&
            typeof connection?.o === "string" &&
            typeof connection?.w === "number",
        )
        .map((connection) => ({
          metric: connection.k as EntryAudioModulation["connections"][number]["metric"],
          target: currentOptionName(savedName, connection.o),
          weight: connection.w,
          ...(connection.x ? { muted: true } : {}),
        }))
    : [];
  if (connections.length > 0) {
    return {
      connections,
      normalizedMetrics: Array.isArray(value.z)
        ? value.z.filter(
            (metric): metric is EntryAudioModulation["connections"][number]["metric"] =>
              typeof metric === "string",
          )
        : [],
    };
  }

  const metrics = Array.isArray(value.m)
    ? value.m
        .filter(
          (metric) =>
            typeof metric?.k === "string" &&
            typeof metric?.o === "string" &&
            typeof metric?.w === "number",
        )
        .map((metric) => ({
          metric: metric.k as EntryAudioModulation["connections"][number]["metric"],
          target: currentOptionName(savedName, metric.o),
          weight: metric.w,
        }))
    : [];
  if (metrics.length > 0) {
    return {
      connections: metrics,
      normalizedMetrics: Array.isArray(value.z)
        ? value.z.filter(
            (metric): metric is EntryAudioModulation["connections"][number]["metric"] =>
              typeof metric === "string",
          )
        : [],
    };
  }

  if (typeof value.k !== "string" || !Array.isArray(value.t)) return null;
  const legacyTargets = value.t
    .filter(
      (target): target is { o: string; w: number } =>
        typeof target === "object" &&
        target != null &&
        typeof target.o === "string" &&
        typeof target.w === "number",
    )
    .map((target) => target.o);
  if (legacyTargets.length === 0) return null;
  return {
    connections: legacyTargets.map((target) => ({
      metric: value.k as EntryAudioModulation["connections"][number]["metric"],
      target,
      weight: 0.25,
    })),
    normalizedMetrics: [],
  };
};

// Derive `selected` compat shim from chain state
export const deriveSelected = (chain: ChainEntry[], activeIndex: number): SelectedFilterState => ({
  displayName: chain[activeIndex].displayName,
  name: chain[activeIndex].displayName,
  filter: chain[activeIndex].filter,
});

const defaultEntry = makeChainEntry("Floyd-Steinberg", {
  ...floydSteinberg,
  options: {
    ...floydSteinberg.options,
    palette: createPalette(THEMES.CGA_NTSC),
  },
});

export const initialState = {
  chain: [defaultEntry] as ChainEntry[],
  activeIndex: 0,
  // Compat shim — computed from chain[activeIndex]
  selected: deriveSelected([defaultEntry], 0),
  convertGrayscale: false,
  scale: 1,
  outputScale: 1,
  inputCanvas: null as HTMLCanvasElement | OffscreenCanvas | null,
  inputImage: null as DrawableImage | null,
  outputImage: null as HTMLCanvasElement | OffscreenCanvas | null,
  realtimeFiltering: true,
  /** What is painted and written on the picture, from the bottom up. */
  layers: [] as Layer[],
  /** The same while a stroke or a move goes on, which undo does not see. */
  layersDraft: null as Layer[] | null,
  /** The first filter of an area that is still being drawn. */
  areaDraft: null as ChainEntry | null,
  /** Counts up while glitter in the layers moves. */
  glint: 0,
  /** Null while the drawing has no frames. */
  animation: null as Animation | null,
  frame: 0,
  playingFrame: null as number | null,
  time: null as number | null,
  inputFrameToken: 0,
  outputFrameToken: 0,
  /** Whether a filter worked at less than was chosen for it, to keep up. */
  outputReduced: false,
  /** The chain as it was when the result was made. */
  outputChain: null as ChainEntry[] | null,
  /** The layers that were on the picture for this result. */
  outputLayers: null as Layer[] | null,
  outputFrame: null as number | null,
  outputTime: null as number | null,
  video: null as HTMLVideoElement | null,
  videoVolume: localStorage.getItem("ditherer-mute") === "1" ? 0 : 1,
  videoPlaybackRate: 1,
  scalingAlgorithm: SCALING_ALGORITHM.PIXELATED,
  linearize: true,
  wasmAcceleration: localStorage.getItem("ditherer-wasm-accel") !== "0",
  webglAcceleration: localStorage.getItem("ditherer-webgl-accel") !== "0",
  randomCycleSeconds: null as number | null,
  /** What the filters took. */
  frameTime: null as number | null,
  /** What the whole pass took, with the copies to the worker and back. */
  passTime: null as number | null,
  stepTimes: null as StepTime[] | null,
};

export type FilterReducerState = typeof initialState;

// Helper: update a chain entry's filter options immutably
const updateChainEntryOptions = (
  chain: ChainEntry[],
  index: number,
  updater: (opts: FilterOptionMap | undefined) => FilterOptionMap,
): ChainEntry[] =>
  chain.map((entry, i) =>
    i === index
      ? { ...entry, filter: { ...entry.filter, options: updater(entry.filter.options) } }
      : entry,
  );

const getPaletteState = (value: unknown): PaletteOptionState | null => {
  if (typeof value !== "object" || value == null) return null;
  const candidate = value as Partial<PaletteOptionState>;
  if (typeof candidate.name !== "string" || candidate.name.length === 0) return null;
  return {
    name: candidate.name,
    ...((candidate.options as FilterOptionMap | undefined) !== undefined
      ? { options: candidate.options as FilterOptionMap }
      : {}),
  };
};

const getPaletteColors = (palette: PaletteOptionState | null | undefined): PaletteColor[] =>
  Array.isArray(palette?.options?.colors) ? (palette.options.colors as PaletteColor[]) : [];

const getPaletteOptionMap = (palette: unknown): FilterOptionMap =>
  getPaletteState(palette)?.options ?? {};

const migrateFilterOptions = (
  filterName: string,
  options: FilterOptionMap,
  serializedOptions: FilterOptionMap = options,
): FilterOptionMap => {
  if (filterName === "Color Pop") {
    const {
      targetHue = 0,
      hueWidth = 25,
      desaturateOthers = 1,
      softness = 0.25,
    } = serializedOptions;
    const { palette } = options;
    return {
      hueCenter: targetHue,
      hueRange: hueWidth,
      saturationMin: 0,
      softness,
      mute: desaturateOthers,
      palette,
    } as FilterOptionMap;
  }
  if (filterName !== "Bilateral Blur") return options;
  const migrated = { ...options };
  const hasNewResolution =
    serializedOptions.workingResolution === "FULL" ||
    serializedOptions.workingResolution === "HALF" ||
    serializedOptions.workingResolution === "QUARTER";
  if (!hasNewResolution) {
    if (serializedOptions.useDownsample === false) {
      migrated.workingResolution = "FULL";
    } else if (typeof serializedOptions.downsampleFactor === "number") {
      migrated.workingResolution =
        serializedOptions.downsampleFactor >= 3
          ? "QUARTER"
          : serializedOptions.downsampleFactor <= 1
            ? "FULL"
            : "HALF";
    }
  }
  delete migrated.useSeparableApproximation;
  delete migrated.useDownsample;
  delete migrated.downsampleFactor;
  return migrated;
};

// Deserialize a filter from saved state, resolving local references
const deserializeFilter = (
  savedFilter: SerializedFilterReference | null | undefined,
): FilterDefinition | null => {
  if (!savedFilter?.name) return null;
  const localFilter = resolveRegisteredFilter(savedFilter.name);
  if (!localFilter) return null;
  const result = {
    ...localFilter,
    ...((savedFilter.options as FilterOptionMap | undefined) !== undefined
      ? { options: savedFilter.options as FilterOptionMap }
      : {}),
  };
  if (result.options) {
    result.options = migrateFilterOptions(
      savedFilter.name,
      result.options as FilterOptionMap,
      (savedFilter.options as FilterOptionMap | undefined) ?? (result.options as FilterOptionMap),
    );
  }
  const palette = getPaletteState(result.options?.palette);
  if (palette == null && result.options && "palette" in result.options) {
    // It cannot be read, so the filter keeps its own.
    result.options = { ...result.options, palette: localFilter.options?.palette };
  }
  if (palette != null) {
    const localPalette = paletteList.find((p) => p.palette.name === palette.name);
    if (localPalette) {
      result.options = {
        ...(result.options || {}),
        palette: {
          ...localPalette.palette,
          ...(palette.options !== undefined ? { options: palette.options } : {}),
        },
      };
    }
  }
  return result;
};

// After any chain mutation, recompute the `selected` compat shim
const withSelected = (
  state: Omit<FilterReducerState, "selected"> & {
    chain: ChainEntry[];
    activeIndex: number;
  },
): FilterReducerState => {
  let { chain, activeIndex } = state;
  if (chain.some((e) => e.enabled && blockedCode(e.filter)))
    chain = chain.map((e) => (e.enabled && blockedCode(e.filter) ? { ...e, enabled: false } : e));
  if (chain.some(({ area }) => area)) {
    // First the ones for the whole picture, then area by area as the layers lie. One whose
    // area is gone goes with it.
    const areas = state.layers.flatMap(({ id, kind }) => (kind === "area" ? [id] : []));
    const placeOf = ({ area }: ChainEntry) => (area ? areas.indexOf(area) : -1);
    const active = chain[activeIndex];
    const sorted = chain
      .filter(({ area }) => !area || areas.includes(area))
      .sort((one, other) => placeOf(one) - placeOf(other));
    // A new list means that the filters changed, and the picture with them.
    if (sorted.length !== chain.length || sorted.some((entry, index) => entry !== chain[index]))
      chain = sorted;
    activeIndex = Math.max(0, chain.indexOf(active));
  }
  return { ...state, chain, activeIndex, selected: deriveSelected(chain, activeIndex) };
};

type LoadStateAction = {
  type: typeof LOAD_STATE;
  origin?: string;
  data: SerializedFilterState;
};

type ChainMutationAction =
  | {
      type: typeof CHAIN_ADD;
      start?: EntryStart;
      displayName: string;
      filter: FilterDefinition;
    }
  | {
      type: typeof CHAIN_REMOVE;
      id: string;
    }
  | {
      type: typeof CHAIN_REORDER;
      fromIndex: number;
      toIndex: number;
    }
  | {
      type: typeof CHAIN_SET_ACTIVE;
      index: number;
    }
  | {
      type: typeof CHAIN_TOGGLE;
      id: string;
    }
  | {
      type: typeof CHAIN_REPLACE;
      id: string;
      displayName: string;
      filter: FilterDefinition;
    }
  | {
      type: typeof CHAIN_DUPLICATE;
      id: string;
    }
  | {
      type: typeof CHAIN_PASTE;
      entries: readonly ChainEntry[];
      /** The filter they go behind. */
      behind: string;
      place?: PastePlace;
    }
  | {
      type: typeof CHAIN_PASTE_SETTINGS;
      id: string;
      from: ChainEntry;
    }
  | {
      type: typeof SET_CHAIN_AUDIO_MODULATION;
      id: string;
      modulation: EntryAudioModulation | null;
    };

type FilterSelectionAction = {
  type: typeof SELECT_FILTER;
  start?: EntryStart;
  name: string;
  filter: FilterDefinition | { filter: FilterDefinition };
};

type FilterOptionAction =
  | {
      type: typeof SET_FILTER_OPTION;
      optionName: string;
      value: unknown;
      chainIndex?: number;
    }
  | {
      type: typeof SET_FILTER_PALETTE_OPTION;
      optionName: string;
      value: unknown;
      chainIndex?: number;
    }
  | {
      type: typeof ADD_PALETTE_COLOR;
      color: PaletteColor;
      chainIndex?: number;
    };

type ImageAction =
  | { type: typeof SET_GLINT; glint: number; frameToken: number }
  | {
      type: typeof SET_ANIMATION;
      animation: Animation | null;
      layers: Layer[];
      frame: number;
      frameToken: number;
    }
  | { type: typeof SHOW_FRAME; frame: number; playing: boolean; frameToken: number }
  | {
      type: typeof SET_LAYERS;
      layers: Layer[];
      draft?: boolean;
      /** Left out where the picture that goes into the filters stays the same. */
      frameToken?: number;
      /** A new area among the layers, with its first filter. */
      area?: { id: string; displayName: string; filter: FilterDefinition };
    }
  | {
      type: typeof LOAD_IMAGE;
      image: DrawableImage;
      time: number | null;
      frameToken?: number;
      video: HTMLVideoElement | null;
      dispatch?: unknown;
    }
  | {
      type: typeof FILTER_IMAGE;
      image: HTMLCanvasElement;
      frameToken?: number;
      time?: number | null;
      frameTime?: number | null;
      passTime?: number | null;
      stepTimes?: StepTime[] | null;
      reduced?: boolean;
      chain?: ChainEntry[];
      layers?: Layer[];
      frame?: number | null;
    };

type ScalarStateAction =
  | {
      type:
        | typeof SET_GRAYSCALE
        | typeof SET_LINEARIZE
        | typeof SET_WASM_ACCELERATION
        | typeof SET_WEBGL_ACCELERATION;
      value: boolean;
    }
  | {
      type: typeof CHAIN_SET_RESOLUTION;
      id: string;
      /** Null leaves it to be chosen. */
      resolution: number | null;
    }
  | {
      type: typeof CHAIN_SET_MIX;
      id: string;
      mix: FilterMix | null;
    }
  | {
      type: typeof CHAIN_SET_BRANCH;
      /** Any filter on it. */
      id: string;
      /** Null puts its filters on the main line. */
      change: BranchChange | null;
    }
  | {
      type: typeof CHAIN_SET_KEYS;
      id: string;
      keys: Keyframes | null;
    }
  | {
      type: typeof SET_REAL_TIME_FILTERING;
      enabled: boolean;
    }
  | {
      type: typeof SET_SCALE | typeof SET_OUTPUT_SCALE;
      scale: number;
    }
  | {
      type: typeof SET_INPUT_CANVAS;
      canvas: HTMLCanvasElement | null;
    }
  | {
      type: typeof SET_INPUT_VOLUME;
      volume: number;
    }
  | {
      type: typeof SET_INPUT_PLAYBACK_RATE;
      rate: number;
    }
  | {
      type: typeof SET_SCALING_ALGORITHM;
      algorithm: ScalingAlgorithm;
    }
  | {
      type: typeof SET_RANDOM_CYCLE_SECONDS;
      seconds: number | null;
    };

type PalettePersistenceAction =
  | {
      type: "SAVE_CURRENT_COLOR_PALETTE";
      name: string;
    }
  | {
      type: "DELETE_CURRENT_COLOR_PALETTE";
      name: string;
    };

export type FilterReducerAction =
  | LoadStateAction
  | ChainMutationAction
  | FilterSelectionAction
  | FilterOptionAction
  | ImageAction
  | ScalarStateAction
  | PalettePersistenceAction;

const filterReducer = (
  state: FilterReducerState = initialState,
  action: FilterReducerAction,
): FilterReducerState => {
  switch (action.type) {
    case LOAD_STATE: {
      // v2 format: has `chain` array
      const data = action.data as SerializedFilterState;

      if (isShareStateV2(data)) {
        let chain: ChainEntry[] = [];
        const readBranch = branchReader();
        const usedIds = new Set<string>();
        for (const entry of data.chain) {
          if (chain.length >= MAX_CHAIN_LENGTH) break;
          if (typeof entry !== "object" || entry === null || typeof entry.n !== "string") continue;
          const localFilter = resolveRegisteredFilter(entry.n);
          // Before one that is not known is left out, as it may be the first of its branch.
          const track = readBranch(entry.b, data.y && entry.a);
          if (!localFilter) continue;
          const mergedOpts: FilterOptionMap = {
            ...((localFilter.options as FilterOptionMap | undefined) ?? {}),
          };
          if (entry.o) {
            for (const [k, v] of Object.entries(entry.o)) {
              const palette = getPaletteState(v);
              if (k === "palette" && mergedOpts.palette && palette) {
                const currentPalette = getPaletteState(mergedOpts.palette);
                const name = paletteList.some((p) => p.palette.name === palette.name)
                  ? palette.name
                  : currentPalette?.name;
                mergedOpts.palette = {
                  ...(currentPalette ?? {}),
                  ...(name ? { name } : {}),
                  options: {
                    // Another palette's defaults do not apply to this one.
                    ...(name === currentPalette?.name ? currentPalette?.options : {}),
                    ...(palette.options ?? {}),
                  },
                };
              } else if (k !== "palette" || palette) {
                // A palette that cannot be read would leave its controls with nothing to show.
                mergedOpts[k] = v;
              }
            }
          }
          const migratedOpts = migrateFilterOptions(entry.n, mergedOpts, entry.o ?? {});
          // Re-resolve palette references
          const palette = getPaletteState(migratedOpts.palette);
          if (palette?.name) {
            const localPalette = paletteList.find((p) => p.palette.name === palette.name);
            if (localPalette) {
              migratedOpts.palette = { ...localPalette.palette, options: palette.options };
            }
          }
          chain.push({
            id: resolveImportedChainId(entry.i, usedIds),
            displayName: deserializeDisplayName(localFilter.name, entry.d),
            filter: { ...localFilter, options: migratedOpts },
            ...(filterCode(localFilter.name, migratedOpts) && {
              codeOrigin: action.origin ?? (data.y ? "project" : "saved look"),
            }),
            enabled: entry.e !== false,
            audioMod: deserializeAudioMod(entry.m, entry.n),
            ...(isResolution(entry.s) ? { resolution: entry.s } : {}),
            ...withMix(entry.x),
            ...withKeyframes(entry.k, localFilter, entry.n),
            ...(data.y && typeof entry.a === "string" ? { area: entry.a } : {}),
            ...track,
          });
        }
        chain = arrangeBranches(chain, chain);
        // A project with no filters still has its drawing. The main step below
        // supplies None, just as it does when there are only area filters.
        if (chain.length === 0 && (data.chain.length > 0 || !Array.isArray(data.y))) return state;
        const animation = validAnimation(data.an);
        const active = state.chain[state.activeIndex];
        let activeIndex = 0;
        let layers = state.layers;
        if (data.y) {
          // An undo step or a project has every filter. Stay with the area that is being edited.
          layers = validLayers(data.y).filter(
            ({ id, kind }) => kind !== "area" || chain.some(({ area }) => area === id),
          );
          if (chain.every(({ area }) => area)) {
            const none = resolveRegisteredFilter("None");
            if (none) chain.unshift(makeChainEntry("None", none));
          }
          const known = chain.findIndex(({ id }) => id === active?.id);
          const near = active?.area ? chain.findIndex((one) => sameArea(one, active)) : 0;
          activeIndex = Math.max(0, known < 0 ? near : known);
        } else {
          // A look is for the area that is being edited, and leaves the others alone.
          const others = state.chain.filter((one) => !sameArea(one, active));
          if (active?.area) for (const one of chain) one.area = active.area;
          chain.splice(Math.max(1, MAX_CHAIN_LENGTH - others.length));
          chain.push(...others);
        }
        return withSelected({
          ...state,
          chain,
          activeIndex,
          // Those are for the whole picture, which an area's look leaves alone.
          ...(data.y || !active?.area
            ? {
                convertGrayscale: typeof data.g === "boolean" ? data.g : state.convertGrayscale,
                linearize: typeof data.l === "boolean" ? data.l : state.linearize,
                wasmAcceleration: typeof data.w === "boolean" ? data.w : state.wasmAcceleration,
                randomCycleSeconds: deserializeRandomCycleSeconds(data.r),
              }
            : {}),
          // Links and looks have none, and leave what is on the picture alone.
          ...(data.y
            ? {
                layers,
                layersDraft: null,
                areaDraft: null,
                animation,
                frame: Math.min(state.frame, (animation?.frames ?? 1) - 1),
                playingFrame: null,
              }
            : {}),
        });
      }

      // v1 format: has `selected`
      if (hasV1SelectedState(data)) {
        const deserializedFilter = deserializeFilter(data.selected.filter);
        if (!deserializedFilter) return state;
        const entry = makeChainEntry(
          deserializeDisplayName(
            deserializedFilter.name,
            data.selected.displayName,
            data.selected.name,
          ),
          deserializedFilter,
        );
        const active = state.chain[state.activeIndex];
        if (filterCode(entry.filter.name, entry.filter.options))
          entry.codeOrigin = action.origin ?? "imported chain";
        if (active?.area) entry.area = active.area;
        const others = state.chain.filter((one) => !sameArea(one, active));
        return withSelected({
          ...state,
          chain: [entry, ...others],
          activeIndex: 0,
          ...(active?.area
            ? {}
            : {
                convertGrayscale:
                  typeof data.convertGrayscale === "boolean"
                    ? data.convertGrayscale
                    : state.convertGrayscale,
                linearize: typeof data.linearize === "boolean" ? data.linearize : state.linearize,
                wasmAcceleration:
                  typeof data.wasmAcceleration === "boolean"
                    ? data.wasmAcceleration
                    : state.wasmAcceleration,
                randomCycleSeconds: deserializeRandomCycleSeconds(data.r),
              }),
        });
      }
      return state;
    }

    // --- Chain actions ---
    case CHAIN_ADD: {
      if (state.chain.length >= MAX_CHAIN_LENGTH) return state;
      const entry = makeChainEntry(action.displayName, action.filter, action.start);
      const { beside, behind } = action.start ?? {};
      const near = state.chain.findIndex(({ id }) => id === (beside ?? behind));
      if (near >= 0) {
        const { area, branch } = state.chain[near];
        if (area) entry.area = area;
        // Half of each, so that one sees both at once.
        if (beside && !branch)
          entry.branch = { id: crypto.randomUUID(), beside: 1, mix: { strength: 0.5 } };
        else if (branch && action.start?.branch !== null) entry.branch = branch;
        const chain = [...state.chain.slice(0, near + 1), entry, ...state.chain.slice(near + 1)];
        return withSelected({
          ...state,
          chain: arrangeBranches(state.chain, chain),
          activeIndex: near + 1,
        });
      }
      const { area } = state.chain[state.activeIndex] ?? {};
      if (area) entry.area = area;
      // After the others of its area.
      let end = state.chain.length;
      while (end > 0 && !sameArea(state.chain[end - 1], entry)) end -= 1;
      const chain = [...state.chain.slice(0, end), entry, ...state.chain.slice(end)];
      return withSelected({
        ...state,
        chain: arrangeBranches(state.chain, chain),
        activeIndex: end,
      });
    }
    case CHAIN_REMOVE: {
      const idx = state.chain.findIndex((e: ChainEntry) => e.id === action.id);
      if (idx === -1) return state;
      const removed = state.chain[idx];
      if (state.chain.filter((one) => sameArea(one, removed)).length <= 1) return state;
      const chain = arrangeBranches(
        state.chain,
        state.chain.filter((_, i) => i !== idx),
      );
      let activeIndex =
        idx < state.activeIndex
          ? state.activeIndex - 1
          : Math.min(state.activeIndex, chain.length - 1);
      // The next one may be for another area.
      if (idx === state.activeIndex && !sameArea(chain[activeIndex], removed))
        activeIndex = idx - 1;
      return withSelected({ ...state, chain, activeIndex });
    }
    case CHAIN_REORDER: {
      const { fromIndex, toIndex } = action;
      if (fromIndex < 0 || fromIndex >= state.chain.length) return state;
      if (toIndex < 0 || toIndex >= state.chain.length) return state;
      if (fromIndex === toIndex) return state;
      if (!sameArea(state.chain[fromIndex], state.chain[toIndex])) return state;
      const moving = [...state.chain];
      const [moved] = moving.splice(fromIndex, 1);
      moving.splice(toIndex, 0, moved);
      moving[toIndex] = withBranch(moved, trackAt(moving, toIndex));
      const chain = arrangeBranches(state.chain, moving);
      // activeIndex follows the entry the user was editing
      let activeIndex = state.activeIndex;
      if (state.activeIndex === fromIndex) {
        activeIndex = toIndex;
      } else if (fromIndex < state.activeIndex && toIndex >= state.activeIndex) {
        activeIndex -= 1;
      } else if (fromIndex > state.activeIndex && toIndex <= state.activeIndex) {
        activeIndex += 1;
      }
      return withSelected({ ...state, chain, activeIndex });
    }
    case CHAIN_SET_ACTIVE: {
      const index = Math.max(0, Math.min(action.index, state.chain.length - 1));
      return withSelected({ ...state, activeIndex: index });
    }
    case CHAIN_TOGGLE: {
      const chain = state.chain.map((e: ChainEntry) =>
        e.id === action.id ? { ...e, enabled: !e.enabled } : e,
      );
      return withSelected({ ...state, chain });
    }
    case CHAIN_SET_RESOLUTION: {
      const chain = state.chain.map((entry: ChainEntry) => {
        if (entry.id !== action.id) return entry;
        const next = { ...entry };
        if (isResolution(action.resolution)) next.resolution = action.resolution;
        else delete next.resolution;
        return next;
      });
      return withSelected({ ...state, chain });
    }
    case CHAIN_SET_MIX: {
      const chain = state.chain.map((entry: ChainEntry) => {
        if (entry.id !== action.id) return entry;
        const next = { ...entry, ...withMix(action.mix) };
        if (!validMix(action.mix)) delete next.mix;
        return next;
      });
      return withSelected({ ...state, chain });
    }
    case CHAIN_SET_BRANCH: {
      const one = state.chain.find(({ id }) => id === action.id);
      if (!one?.branch) return state;
      const branch = action.change
        ? validBranch({ ...one.branch, ...action.change, id: one.branch.id })
        : null;
      const chain = state.chain.map((entry) =>
        sameTrack(entry, one) ? withBranch(entry, branch) : entry,
      );
      return withSelected({ ...state, chain: arrangeBranches(state.chain, chain) });
    }
    case CHAIN_SET_KEYS: {
      const chain = state.chain.map((entry: ChainEntry) => {
        if (entry.id !== action.id) return entry;
        const next = { ...entry, ...withKeyframes(action.keys, entry.filter) };
        if (!action.keys) delete next.keys;
        return next;
      });
      return withSelected({ ...state, chain });
    }
    case CHAIN_REPLACE: {
      const idx = state.chain.findIndex((e: ChainEntry) => e.id === action.id);
      if (idx === -1) return state;
      // Its keyframes were for the settings it had.
      const kept = { ...state.chain[idx] };
      delete kept.keys;
      const chain = state.chain.map((e: ChainEntry, i: number) =>
        i === idx ? { ...kept, displayName: action.displayName, filter: action.filter } : e,
      );
      return withSelected({ ...state, chain });
    }
    case CHAIN_DUPLICATE: {
      if (state.chain.length >= MAX_CHAIN_LENGTH) return state;
      const idx = state.chain.findIndex((e: ChainEntry) => e.id === action.id);
      if (idx === -1) return state;
      const source = state.chain[idx];
      const clone: ChainEntry = {
        ...copyOfEntry(source),
        ...(source.area ? { area: source.area } : {}),
        ...(source.branch ? { branch: source.branch } : {}),
      };
      const chain = [...state.chain];
      chain.splice(idx + 1, 0, clone);
      return withSelected({
        ...state,
        chain: arrangeBranches(state.chain, chain),
        activeIndex: idx + 1,
      });
    }
    case CHAIN_PASTE: {
      const { entries, behind, place = "line" } = action;
      const at = state.chain.findIndex(({ id }) => id === behind);
      if (at === -1 || entries.length === 0) return state;
      const target = state.chain[at];
      const isBlank =
        target.displayName === "None" &&
        state.chain.filter((one) => sameArea(one, target)).length === 1;
      if (state.chain.length - (isBlank ? 1 : 0) + entries.length > MAX_CHAIN_LENGTH) return state;
      // Behind the whole branch that is there, to run beside the same filters.
      let start = isBlank ? at : at + 1;
      if (place === "branch" && target.branch)
        while (state.chain[start] && sameTrack(state.chain[start], target)) start += 1;
      const ids = new Map<string, string>();
      const branchOf = ({ branch }: ChainEntry): FilterBranch | null => {
        if (place === "line" && target.branch) return target.branch;
        if (!branch) return null;
        if (!ids.has(branch.id)) ids.set(branch.id, crypto.randomUUID());
        const { beside, ...rest } = branch;
        // A branch pasted by itself runs beside the filter it was pasted on, if there is one.
        const count = isBlank ? 0 : target.branch ? target.branch.beside : 1;
        const next = place === "branch" ? count : beside;
        return { ...rest, id: ids.get(branch.id)!, ...(next ? { beside: next } : {}) };
      };
      const pasted = entries.map((entry) =>
        withBranch(
          { ...copyOfEntry(entry), ...(target.area ? { area: target.area } : {}) },
          branchOf(entry),
        ),
      );
      const chain = [
        ...state.chain.slice(0, start),
        ...pasted,
        ...state.chain.slice(isBlank ? at + 1 : start),
      ];
      return withSelected({
        ...state,
        chain: arrangeBranches(state.chain, chain),
        activeIndex: start,
      });
    }
    case CHAIN_PASTE_SETTINGS: {
      const { filter, mix, keys } = copyOfEntry(action.from);
      const chain = state.chain.map((entry): ChainEntry => {
        if (entry.id !== action.id || entry.displayName !== action.from.displayName) return entry;
        const kept = { ...entry };
        delete kept.mix;
        delete kept.keys;
        return { ...kept, filter, ...(mix && { mix }), ...(keys && { keys }) };
      });
      return withSelected({ ...state, chain });
    }
    case SET_CHAIN_AUDIO_MODULATION: {
      const chain = state.chain.map((entry) =>
        entry.id === action.id ? { ...entry, audioMod: action.modulation } : entry,
      );
      return withSelected({ ...state, chain });
    }

    // --- Compat: SELECT_FILTER resets to single-entry chain ---
    case SELECT_FILTER: {
      // action.filter may be a FilterObject directly or a wrapper { filter: FilterObject }
      const filterObj = "func" in action.filter ? action.filter : action.filter.filter;
      const entry = makeChainEntry(action.name, filterObj, action.start);
      const { area } = state.chain[state.activeIndex] ?? {};
      if (area) entry.area = area;
      const others = state.chain.filter((one) => !sameArea(one, entry));
      return withSelected({ ...state, chain: [entry, ...others], activeIndex: 0 });
    }

    // --- Option mutations: support chainIndex with activeIndex fallback ---
    case SET_FILTER_OPTION: {
      const ci = action.chainIndex ?? state.activeIndex;
      const chain = updateChainEntryOptions(state.chain, ci, (opts) => ({
        ...opts,
        [action.optionName]: action.value,
      }));
      return withSelected({ ...state, chain });
    }
    case SET_FILTER_PALETTE_OPTION: {
      const ci = action.chainIndex ?? state.activeIndex;
      const entry = state.chain[ci];
      const currentPalette = entry?.filter?.options?.palette;
      if (!getPaletteState(currentPalette)) {
        console.warn("Tried to set option on null palette", state);
        return state;
      }
      // Preserve the full palette object (optionTypes, getColor, etc.) —
      // getPaletteState() strips everything except {name, options}, which
      // broke the nested Palette <Controls> rendering because
      // `props.value.optionTypes` became undefined and the inner Controls
      // fell back to the owning filter's optionTypes (manifesting as the
      // filter's own sliders appearing duplicated inside the palette).
      const chain = updateChainEntryOptions(state.chain, ci, (opts) => ({
        ...opts,
        palette: {
          ...(currentPalette as Record<string, unknown>),
          options: {
            ...getPaletteOptionMap(opts?.palette),
            [action.optionName]: action.value,
          },
        },
      }));
      return withSelected({ ...state, chain });
    }
    case ADD_PALETTE_COLOR: {
      const ci = action.chainIndex ?? state.activeIndex;
      const entry = state.chain[ci];
      const currentPalette = entry?.filter?.options?.palette;
      if (!getPaletteState(currentPalette)) {
        console.warn("Tried to add color to null palette", state);
        return state;
      }
      const chain = updateChainEntryOptions(state.chain, ci, (opts) => ({
        ...opts,
        palette: {
          ...(currentPalette as Record<string, unknown>),
          options: {
            ...getPaletteOptionMap(opts?.palette),
            colors: [...getPaletteColors(getPaletteState(opts?.palette)), action.color],
          },
        },
      }));
      return withSelected({ ...state, chain });
    }

    // --- Unchanged actions ---
    case SET_SCALING_ALGORITHM:
      return { ...state, scalingAlgorithm: action.algorithm };
    case SET_INPUT_CANVAS:
      return { ...state, inputCanvas: action.canvas };
    case SET_INPUT_VOLUME:
      // The sound of a shared screen already plays where it came from.
      if (state.video && !isLiveVideo(state.video)) {
        state.video.volume = action.volume;
        state.video.muted = action.volume === 0;
      }
      return { ...state, videoVolume: action.volume };
    case SET_INPUT_PLAYBACK_RATE:
      if (state.video) state.video.playbackRate = action.rate;
      return { ...state, videoPlaybackRate: action.rate };
    case LOAD_IMAGE: {
      if (state.video != null && (!action.video || action.video !== state.video)) {
        const oldVideo = state.video as HTMLVideoElement & {
          __objectUrl?: string;
          __manualPause?: boolean;
          __stopFrames?: () => void;
        };
        oldVideo.__stopFrames?.();
        oldVideo.__manualPause = true;
        oldVideo.onplaying = null;
        oldVideo.onpause = null;
        oldVideo.onloadedmetadata = null;
        oldVideo.onloadeddata = null;
        oldVideo.onseeked = null;
        oldVideo.onerror = null;
        state.video.pause();
        // Avoid assigning empty src, which can resolve to the document URL ("/")
        // and trigger "text/html is not supported" media decode warnings.
        state.video.removeAttribute("src");
        if (isLiveVideo(state.video)) stopLiveVideo(state.video);
        state.video.load();
        if (oldVideo.__objectUrl) {
          URL.revokeObjectURL(oldVideo.__objectUrl);
          delete oldVideo.__objectUrl;
        }
      }

      const newState = {
        ...state,
        inputImage: action.image,
        time: action.time || 0,
        inputFrameToken: action.frameToken ?? state.inputFrameToken,
        video: action.video || null,
        realtimeFiltering: state.realtimeFiltering,
      };

      // Trigger chain-based filtering via FilterContext (not inline)
      // The auto-filter effect in App.tsx picks up inputImage/time changes
      return newState;
    }
    case SET_GLINT:
      return { ...state, glint: action.glint, inputFrameToken: action.frameToken };
    case SET_ANIMATION:
      return withSelected({
        ...state,
        animation: action.animation,
        layers: action.layers,
        layersDraft: null,
        areaDraft: null,
        frame: Math.min(action.frame, (action.animation?.frames ?? 1) - 1),
        playingFrame: null,
        inputFrameToken: action.frameToken,
      });
    case SHOW_FRAME:
      return {
        ...state,
        ...(action.playing
          ? { playingFrame: action.frame }
          : { frame: action.frame, playingFrame: null }),
        inputFrameToken: action.frameToken,
      };
    case SET_LAYERS: {
      const inputFrameToken = action.frameToken ?? state.inputFrameToken;
      let areaDraft: ChainEntry | null = null;
      if (action.area) {
        if (state.chain.length >= MAX_CHAIN_LENGTH) return state;
        const { id, displayName, filter } = action.area;
        areaDraft =
          state.areaDraft?.area === id
            ? state.areaDraft
            : { ...makeChainEntry(displayName, filter), area: id };
      }
      if (action.draft) return { ...state, layersDraft: action.layers, areaDraft, inputFrameToken };
      const next = {
        ...state,
        layers: action.layers,
        layersDraft: null,
        areaDraft: null,
        inputFrameToken,
      };
      if (!areaDraft) return withSelected(next);
      const chain = [...state.chain, areaDraft];
      return withSelected({ ...next, chain, activeIndex: chain.length - 1 });
    }
    case SET_GRAYSCALE:
      return { ...state, convertGrayscale: action.value };
    case SET_REAL_TIME_FILTERING:
      return { ...state, realtimeFiltering: action.enabled };
    case SET_SCALE:
      return { ...state, scale: action.scale };
    case SET_OUTPUT_SCALE:
      return { ...state, outputScale: action.scale };
    case FILTER_IMAGE:
      return {
        ...state,
        outputImage: action.image,
        outputFrameToken: action.frameToken ?? state.outputFrameToken,
        outputTime: action.time ?? state.outputTime,
        outputReduced: action.reduced ?? false,
        outputChain: action.chain ?? null,
        outputLayers: action.layers ?? null,
        outputFrame: action.frame ?? null,
        frameTime: action.frameTime ?? state.frameTime,
        passTime: action.passTime ?? state.passTime,
        stepTimes: action.stepTimes ?? state.stepTimes,
      };
    case SET_LINEARIZE:
      return { ...state, linearize: action.value };
    case SET_WASM_ACCELERATION:
      localStorage.setItem("ditherer-wasm-accel", action.value ? "1" : "0");
      return { ...state, wasmAcceleration: action.value };
    case SET_WEBGL_ACCELERATION:
      localStorage.setItem("ditherer-webgl-accel", action.value ? "1" : "0");
      return { ...state, webglAcceleration: action.value };
    case SET_RANDOM_CYCLE_SECONDS:
      return { ...state, randomCycleSeconds: action.seconds };
    case "SAVE_CURRENT_COLOR_PALETTE":
    case "DELETE_CURRENT_COLOR_PALETTE":
      return state;
    default:
      return state;
  }
};

export default filterReducer;
