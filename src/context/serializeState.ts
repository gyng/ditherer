import { sameTrack } from "@gyng/ditherer-filters";
import { deriveSelected, initialState, type ChainEntry } from "reducers/filters";
import {
  getGlobalAudioVizModulation,
  hasTarget,
  setGlobalAudioVizModulation,
  type AudioVizMetric,
  type EntryAudioModulation,
} from "utils/audioVizBridge";
import { currentOptionName, resolveRegisteredFilter } from "utils/registeredFilters";
import {
  hasV1SelectedState,
  isShareStateV2,
  type SerializedAudioVizModulation,
  type SerializedChainEntry,
  type SerializedFilterState,
  type ShareStateV1,
  type ShareStateV2,
} from "./shareStateTypes";
import { writeLayerImages } from "utils/layerImages";
import { imagesOf } from "utils/layers";

type SerializableOptions = Record<string, unknown>;
type SerializedPaletteOption = { name?: string; options?: SerializableOptions };
const serializeAudioModulation = (
  audioMod: EntryAudioModulation | null | undefined,
): SerializedAudioVizModulation | undefined => {
  if (
    !audioMod ||
    ((!Array.isArray(audioMod.connections) || audioMod.connections.length === 0) &&
      (!Array.isArray(audioMod.normalizedMetrics) || audioMod.normalizedMetrics.length === 0))
  ) {
    return undefined;
  }
  return {
    c: audioMod.connections.map((connection) => ({
      k: connection.metric,
      o: connection.target,
      w: connection.weight,
      ...(connection.muted ? { x: 1 as const } : {}),
    })),
    ...(audioMod.normalizedMetrics?.length ? { z: [...audioMod.normalizedMetrics] } : {}),
  };
};

// Serialize state to v2 format with delta encoding
const serializeState = (
  state: typeof initialState,
  forUndo = false,
  withLayers = forUndo,
  area?: string,
): SerializedFilterState => {
  // A link or a look has the filters of one area, or of the whole picture.
  const chain = withLayers ? state.chain : state.chain.filter((entry) => entry.area === area);
  // Without the connections of filters that have since left the chain.
  const serializeGlobal = (channel: "chain" | "screensaver") => {
    const mix = getGlobalAudioVizModulation(channel);
    return serializeAudioModulation(
      mix && {
        ...mix,
        connections: mix.connections.filter((connection) => hasTarget(chain, connection.target)),
      },
    );
  };
  const chainGlobal = serializeGlobal("chain");
  const screensaverGlobal = forUndo ? null : serializeGlobal("screensaver");
  const singleEntryAudioMod =
    chain.length === 1 ? serializeAudioModulation(chain[0].audioMod) : null;
  // v1 has nowhere to store an entry's id, state or audio modulation. Keep its
  // compact shape only when the sole entry is fully representable by that format.
  if (
    !forUndo &&
    !withLayers &&
    chain.length === 1 &&
    chain[0].enabled === true &&
    chain[0].resolution === undefined &&
    !chain[0].mix &&
    !chain[0].keys &&
    !chain[0].branch &&
    !singleEntryAudioMod &&
    !chainGlobal &&
    !screensaverGlobal
  ) {
    const v1State: ShareStateV1 = {
      selected: deriveSelected(chain, 0),
      convertGrayscale: state.convertGrayscale,
      linearize: state.linearize,
      wasmAcceleration: state.wasmAcceleration,
      ...(state.randomCycleSeconds != null ? { r: state.randomCycleSeconds } : {}),
    };
    return v1State;
  }

  const serializedChain: SerializedChainEntry[] = chain.map((entry: ChainEntry, index) => {
    const result: SerializedChainEntry = { n: entry.filter.name, i: entry.id };
    if (entry.displayName !== entry.filter.name) {
      result.d = entry.displayName;
    }
    // Only what differs from the options that loading starts from. Those belong to
    // the filter's name, which several entries can share with other defaults.
    const opts = entry.filter.options;
    const defaults = resolveRegisteredFilter(entry.filter.name)?.options ?? entry.filter.defaults;
    if (opts && defaults) {
      const delta: SerializableOptions = {};
      for (const [k, v] of Object.entries(opts)) {
        if (typeof v === "function") continue;
        if (k === "palette") {
          // Serialize palette with its options
          const paletteOption = v as SerializedPaletteOption | undefined;
          const pOpts = paletteOption?.options;
          const defaultPalette = defaults.palette as SerializedPaletteOption | undefined;
          const pDefaults = defaultPalette?.options;
          if (
            pOpts &&
            (paletteOption?.name !== defaultPalette?.name ||
              JSON.stringify(pOpts) !== JSON.stringify(pDefaults))
          ) {
            delta.palette = { name: paletteOption?.name, options: pOpts };
          }
        } else if (JSON.stringify(v) !== JSON.stringify(defaults[k])) {
          delta[k] = v;
        }
      }
      if (Object.keys(delta).length > 0) result.o = delta;
    } else if (opts) {
      // No defaults — serialize all non-function options
      const cleaned: SerializableOptions = {};
      for (const [k, v] of Object.entries(opts)) {
        if (typeof v !== "function") cleaned[k] = v;
      }
      result.o = cleaned;
    }
    if (!entry.enabled) result.e = false;
    if (entry.resolution !== undefined) result.s = entry.resolution;
    if (entry.mix) result.x = entry.mix;
    if (entry.keys) result.k = entry.keys;
    if (withLayers && entry.area) result.a = entry.area;
    if (entry.branch)
      result.b = index > 0 && sameTrack(chain[index - 1], entry) ? entry.branch.id : entry.branch;
    const audioMod = serializeAudioModulation(entry.audioMod);
    if (audioMod) result.m = audioMod;
    return result;
  });

  const pictures = imagesOf(state.layers);
  const v2State: ShareStateV2 = {
    v: 2,
    chain: serializedChain,
    g: state.convertGrayscale,
    l: state.linearize,
    w: state.wasmAcceleration,
    ...(state.randomCycleSeconds != null ? { r: state.randomCycleSeconds } : {}),
    // Without any too, as this tells a project from a look.
    ...(forUndo || withLayers ? { y: state.layers } : {}),
    ...((forUndo || withLayers) && state.animation
      ? { an: [state.animation.frames, state.animation.fps] }
      : {}),
    // An undo step finds them where they are kept.
    ...(withLayers && !forUndo && pictures.length > 0 ? { p: writeLayerImages(pictures) } : {}),
  };
  const av: ShareStateV2["av"] = {};
  if (chainGlobal) av.chain = { m: chainGlobal };
  if (screensaverGlobal) av.screensaver = { m: screensaverGlobal };
  if (av.chain || av.screensaver) v2State.av = av;
  return v2State;
};

export const deserializeAudioModulation = (data: unknown): EntryAudioModulation | null => {
  if (typeof data !== "object" || data === null) return null;
  const serialized = data as Record<string, unknown>;
  if (!Array.isArray(serialized.c)) return null;
  const connections = serialized.c.flatMap((connection) => {
    if (typeof connection !== "object" || connection === null) return [];
    const candidate = connection as Record<string, unknown>;
    if (
      typeof candidate.k !== "string" ||
      typeof candidate.o !== "string" ||
      typeof candidate.w !== "number" ||
      !Number.isFinite(candidate.w)
    )
      return [];
    return [
      {
        metric: candidate.k as AudioVizMetric,
        target: candidate.o,
        weight: candidate.w,
        ...(candidate.x ? { muted: true } : {}),
      },
    ];
  });
  if (connections.length === 0) return null;
  return {
    connections,
    normalizedMetrics: Array.isArray(serialized.z)
      ? serialized.z.filter((metric): metric is AudioVizMetric => typeof metric === "string")
      : [],
  };
};

/** The links of a saved mix, with the options under the names they have now. */
export const restoreMix = (data: unknown, channel: "chain" | "screensaver") => {
  if (!isShareStateV2(data)) return null;
  const modulation = deserializeAudioModulation(data.av?.[channel]?.m);
  if (!modulation) return null;
  const savedNames = new Map(data.chain.map((entry) => [entry?.i, entry?.n] as const));
  return {
    ...modulation,
    connections: modulation.connections.map((connection) => {
      const [id, option] = connection.target.split(":");
      const name = savedNames.get(id);
      return name && option
        ? { ...connection, target: `${id}:${currentOptionName(name, option)}` }
        : connection;
    }),
  };
};

const hasResolvableSerializedFilter = (data: unknown): data is SerializedFilterState => {
  if (isShareStateV2(data)) {
    if (data.chain.length === 0 && Array.isArray(data.y)) return true;
    return data.chain.some(
      (entry) =>
        typeof entry === "object" &&
        entry !== null &&
        typeof entry.n === "string" &&
        resolveRegisteredFilter(entry.n) !== undefined,
    );
  }
  return (
    hasV1SelectedState(data) && resolveRegisteredFilter(data.selected.filter.name) !== undefined
  );
};

export const restoreAudioVizFromShareState = (data: unknown) => {
  if (!hasResolvableSerializedFilter(data)) return;
  setGlobalAudioVizModulation("chain", restoreMix(data, "chain"));
  setGlobalAudioVizModulation("screensaver", restoreMix(data, "screensaver"));
};

// Produce JSON string for export
export const serializeStateJson = (
  state: typeof initialState,
  pretty = false,
  forUndo = false,
  withLayers = forUndo,
  area?: string,
) => {
  const data = serializeState(state, forUndo, withLayers, area);
  const replacer = (k: string, v: unknown) => {
    if (k === "defaults" || k === "optionTypes" || typeof v === "function") return undefined;
    return v;
  };
  return pretty ? JSON.stringify(data, replacer, 2) : JSON.stringify(data, replacer);
};

export const DEFAULT_SHARE_STATE_JSON = serializeStateJson(initialState);
