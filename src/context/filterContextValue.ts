import type { Animation } from "utils/frames";
import type { Layer } from "utils/layers";
import type { BranchChange } from "reducers/branches";
import type { FilterMix } from "@gyng/ditherer-filters";
import type { Keyframes } from "utils/keyframes";
import type { Resolutions } from "utils/adaptiveResolution";
import { createContext } from "react";
import { filterIndex, filterList, type FilterDefinition } from "@gyng/ditherer-filters";
import type { ChainEntry, EntryStart, FilterReducerState, PastePlace } from "reducers/filters";
import type { EntryAudioModulation } from "utils/audioVizBridge";

export type FilterState = FilterReducerState;
export type AnimatedVideoElement = HTMLVideoElement & {
  __objectUrl?: string;
  __manualPause?: boolean;
  __stopFrames?: () => void;
  __drawErrorLogged?: boolean;
  /** Drawn the other way around, as in a mirror. */
  __mirrored?: boolean;
};

export type FilterOptionValue = unknown;

export interface ExportFrameOptions {
  /** Draws the paint and text on it, for a picture that does not have them yet. */
  withLayers?: boolean;
  /** A picture other than the open one, so its layers are not on it yet. */
  isOther?: boolean;
  sessionId: string;
  mediaTime?: number;
  time?: number;
  video?: AnimatedVideoElement | null;
}

export type VideoLoadOptions = {
  /** A slideshow restore cannot allow saves while the old frame is still showing. */
  waitForFrame?: boolean;
  preserveScale?: boolean;
  /** Stays on the first frame until the picture has come in, instead of playing at once. */
  hold?: boolean;
  mirrored?: boolean;
};

/** An area that comes with the layers, and its first filter. */
export type NewArea = { id: string; displayName: string; filter: FilterDefinition };

export interface FilterActions {
  loadMediaAsync: (
    file: File,
    volume?: number,
    playbackRate?: number,
    options?: VideoLoadOptions,
  ) => Promise<void>;
  loadVideoFromUrlAsync: (
    src: string,
    volume?: number,
    playbackRate?: number,
    options?: VideoLoadOptions,
  ) => Promise<void>;
  loadLiveAsync: (
    stream: MediaStream,
    options?: { preserveScale?: boolean; mirrored?: boolean },
  ) => Promise<void>;
  filterImageAsync: (input: HTMLCanvasElement | OffscreenCanvas | null) => void;
  triggerDegauss: (inputCanvas: HTMLCanvasElement | null) => void;
  triggerCrtDegauss: (inputCanvas: HTMLCanvasElement | null, frames: number) => void;
  triggerBurst: (inputCanvas: HTMLCanvasElement | null, frames: number, fps?: number) => void;
  startAnimLoop: (inputCanvas: HTMLCanvasElement | null, fps?: number) => void;
  stopAnimLoop: () => void;
  isAnimating: () => boolean;
  renderFrameForExport: (
    inputCanvas: HTMLCanvasElement | null,
    options: ExportFrameOptions,
  ) => Promise<HTMLCanvasElement | OffscreenCanvas | null>;
  clearExportSession: (sessionId: string) => void;
  /** Lets go of a file that is still loading, for a picture that is there at once. */
  cancelLoading: () => void;
  loadImage: (
    image: CanvasImageSource,
    time?: number | null,
    video?: AnimatedVideoElement | null,
  ) => void;
  selectFilter: (
    name: string,
    filter: FilterDefinition | { filter: FilterDefinition },
    start?: EntryStart,
  ) => void;
  setConvertGrayscale: (value: boolean) => void;
  setLinearize: (value: boolean) => void;
  setWasmAcceleration: (value: boolean) => void;
  setWebglAcceleration: (value: boolean) => void;
  setRandomCycleSeconds: (seconds: number | null) => void;
  setScale: (scale: number) => void;
  setOutputScale: (scale: number) => void;
  setRealtimeFiltering: (enabled: boolean) => void;
  setInputCanvas: (canvas: HTMLCanvasElement | null) => void;
  setInputVolume: (volume: number) => void;
  setInputPlaybackRate: (rate: number) => void;
  toggleVideo: () => void;
  setScalingAlgorithm: (algorithm: string) => void;
  setFilterOption: (optionName: string, value: FilterOptionValue, chainIndex?: number) => void;
  setFilterPaletteOption: (
    optionName: string,
    value: FilterOptionValue,
    chainIndex?: number,
  ) => void;
  addPaletteColor: (color: number[], chainIndex?: number) => void;
  importState: (json: string, origin?: string) => void;
  saveCurrentColorPalette: (name: string, colors: number[][]) => void;
  deleteCurrentColorPalette: (name: string) => void;
  chainAdd: (displayName: string, filter: FilterDefinition, start?: EntryStart) => void;
  chainRemove: (id: string) => void;
  /** Changes the branch that a filter is on. Null puts its filters on the main line. */
  chainSetBranch: (id: string, change: BranchChange | null) => void;
  chainReorder: (fromIndex: number, toIndex: number) => void;
  chainSetActive: (index: number) => void;
  chainToggle: (id: string) => void;
  /** The share of the full size a filter works at. Null leaves it to be chosen. */
  chainSetResolution: (id: string, resolution: number | null) => void;
  /** How much of a filter shows, and where. Null shows all of it. */
  chainSetMix: (id: string, mix: FilterMix | null) => void;
  chainSetKeys: (id: string, keys: Keyframes | null) => void;
  /** What filters without a resolution of their own work at. Those left out, at full size. */
  setAutoResolutions: (resolutions: Resolutions) => void;
  chainReplace: (id: string, displayName: string, filter: FilterDefinition) => void;
  chainDuplicate: (id: string) => void;
  /** Puts copies of filters behind the one with this id. */
  chainPaste: (entries: readonly ChainEntry[], behind: string, place?: PastePlace) => void;
  /** Gives a filter the settings, strength, mask and keyframes of another of its kind. */
  chainPasteSettings: (id: string, from: ChainEntry) => void;
  setChainAudioModulation: (id: string, modulation: EntryAudioModulation | null) => void;
  copyChainToClipboard: () => void;
  pasteChainFromClipboard: () => Promise<void>;
  getExportUrl: (filterState: FilterState) => string;
  /** `forUndo` leaves out the slideshow's own mix, which is not an edit, and always keeps ids. */
  exportState: (
    filterState: FilterState,
    /** Paint and text belong to the picture, so a look is saved without them. */
    options?: { forUndo?: boolean; withLayers?: boolean; area?: string | undefined },
  ) => string;
  /** A `draft` is shown, but is not an edit yet. */
  setLayers: (layers: Layer[], draft?: boolean, area?: NewArea) => void;
  /** Frames, with the layers that lie on them, and the one to go to. */
  setAnimation: (animation: Animation | null, layers: Layer[], frame: number) => void;
  showFrame: (frame: number, playing?: boolean) => void;
  /** Moves the glitter in the layers on. */
  setGlint: (glint: number) => void;
  /** Null selects the preprocessed input. A comparison waits for both sides of one frame. */
  getIntermediatePreview: (
    entryId: string | null,
    maxSide?: number,
    compareWith?: string | null,
  ) => HTMLCanvasElement | null;
}

export interface FilterContextValue {
  filterError?: string | null;
  /** The animation loop runs, which gives a still image new frames. */
  animating?: boolean;
  state: FilterState;
  actions: FilterActions;
  filterList: typeof filterList;
  grayscale: typeof filterIndex.Grayscale;
}

export const FilterContext = createContext<FilterContextValue | null>(null);

/** What a new frame of a video changes, and nothing else does it so often. */
export const FRAME_KEYS = [
  "inputImage",
  "time",
  "layersDraft",
  "areaDraft",
  "glint",
  "playingFrame",
  "inputFrameToken",
  "outputImage",
  "outputFrameToken",
  "outputSequence",
  "outputReduced",
  "outputChain",
  "outputLayers",
  "outputFrame",
  "outputTime",
  "frameTime",
  "passTime",
  "stepTimes",
] as const satisfies readonly (keyof FilterState)[];

export type CalmFilterValue = Omit<FilterContextValue, "state"> & {
  state: Omit<FilterState, (typeof FRAME_KEYS)[number]>;
};

/** The same without what each frame changes, for what need not be drawn again for it. */
export const CalmFilterContext = createContext<CalmFilterValue | null>(null);
