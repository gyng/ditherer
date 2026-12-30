import { resolveRegisteredFilter } from "utils/registeredFilters";

export type SerializedOptionMap = Record<string, unknown>;
export type SerializedAudioVizConnection = {
  k: string;
  o: string;
  w: number;
  /** Set when the connection is switched off. */
  x?: 1;
};

export type SerializedAudioVizModulation = {
  c?: SerializedAudioVizConnection[];
  z?: string[];
  m?: SerializedAudioVizConnection[];
  t?: string[] | Array<{ o: string; w: number }>;
  k?: string;
};

export interface SerializedPaletteState {
  name: string;
  options?: SerializedOptionMap;
}

export interface SerializedFilterReference {
  name: string;
  options?: SerializedOptionMap;
}

export interface SerializedSelectedState {
  /** Of the filter in the catalog. */
  id?: string;
  displayName?: string;
  name?: string;
  filter: SerializedFilterReference;
}

export interface SerializedChainEntry {
  /** The name the filter runs by. */
  n: string;
  /** Its id in the catalog, where several can run by one name. */
  f?: string;
  i?: string;
  /** The shown name, in what was saved before there were ids. */
  d?: string;
  o?: SerializedOptionMap;
  e?: boolean;
  m?: SerializedAudioVizModulation;
  /** Resolution, where it is not left to be chosen. */
  s?: number;
  /** Strength and mask, where not all of the filter shows. */
  x?: unknown;
  /** Keyframes. */
  k?: unknown;
  /** The id of the layer it is an area of. */
  a?: string;
  /** The branch it is on: all about it at its first filter, and its id at the others. */
  b?: unknown;
}

export interface ShareStateV1 {
  selected: SerializedSelectedState;
  convertGrayscale: boolean;
  linearize?: boolean;
  wasmAcceleration?: boolean;
  r?: number;
}

export interface SerializedAudioVizChannel {
  // connections + normalized metrics, same shape as entry modulation
  m?: SerializedAudioVizModulation;
  // auto-viz mode: "balanced" | "punchy" | "flow" | "chaotic"
  mode?: string;
  // auto-viz re-roll on chain change
  auto?: boolean;
  // density override in [0,0.8]; absent = mode default
  d?: number;
  // BPM-driven chain swap enabled + beats per swap (string so users can type fractions like "2.5")
  bpm?: { beats: string } | false;
}

export interface ShareStateV2 {
  v: 2;
  chain: SerializedChainEntry[];
  g: boolean;
  l: boolean;
  w: boolean;
  r?: number;
  /** Paint and text, only in undo steps and project files. */
  y?: unknown;
  /** How many frames those have, and how many show in a second. */
  an?: unknown;
  /** The pictures of image layers, by id, as data URLs. */
  p?: Record<string, string>;
  // Audio viz global modulations keyed by channel ("chain"|"screensaver")
  av?: {
    mixer?: unknown;
    chain?: SerializedAudioVizChannel;
    screensaver?: SerializedAudioVizChannel;
  };
}

export type SerializedFilterState = ShareStateV1 | ShareStateV2;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

export const isShareStateV2 = (value: unknown): value is ShareStateV2 =>
  isRecord(value) && value.v === 2 && Array.isArray(value.chain);

export const hasV1SelectedState = (value: unknown): value is ShareStateV1 => {
  if (!isRecord(value) || !isRecord(value.selected)) return false;
  const filter = value.selected.filter;
  return isRecord(filter) && typeof filter.name === "string" && filter.name.length > 0;
};

/** Throws unless the text holds a project with a known filter, for what a person gives. */
export const assertProject = (json: string) => {
  const data: unknown = JSON.parse(json);
  const names = isShareStateV2(data)
    ? data.chain.map((entry: unknown) => (isRecord(entry) ? entry.n : null))
    : hasV1SelectedState(data)
      ? [data.selected.filter.name]
      : null;
  if (!names) throw new Error("It is not a Ditherer project.");
  if (!names.some((name) => resolveRegisteredFilter(name)))
    throw new Error("It has no filters that this version knows.");
};
