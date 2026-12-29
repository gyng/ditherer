import type { LiveTab } from "./liveTabs";
import type { LiveSession } from "@src/live/session";
import type { useAutosave } from "components/App/useAutosave";
import type { useAdaptiveQuality } from "components/App/useAdaptiveQuality";
import type { AutoVizMode } from "utils/autoViz";
import type { Dispatch, ReactNode, RefCallback, RefObject, SetStateAction } from "react";
import type { Layer } from "utils/layers";
import type { Marks } from "utils/marks";
import type { WebMCPStatus } from "@src/webmcp";

type Setter<T> = Dispatch<SetStateAction<T>>;
type MediaOption = { value: string; label: string };

/** How often something swaps: a fixed time, or a number of detected beats. */
export interface SwapTiming {
  synced: boolean;
  setSynced: (synced: boolean) => void;
  beats: string;
  setBeats: (beats: string) => void;
}

/** What App hands to the modern interface. Filter state comes from useFilter. */
export interface ShellApp {
  live: LiveSession;
  theme: string;
  changeTheme: (theme: string) => void;
  webMCPStatus: WebMCPStatus;
  setWebMCP: (on: boolean) => void;
  slowFrames: boolean;
  adaptive: ReturnType<typeof useAdaptiveQuality>;

  media: {
    filename: string | null;
    loading: string | null;
    error: { message: string; detail: string } | null;
    dismissError: () => void;
    fileInputRef: RefObject<HTMLInputElement | null>;
    loadFile: (file?: File | null) => void;
    newCanvas: (canvas: { width: number; height: number; color: string | null }) => void;
    /** A cropped or resized one, with its layers. Undo brings back the one before. */
    replacePicture: (picture: HTMLCanvasElement, layers: Layer[]) => void;
    /** What was drawn before, kept in this browser. */
    drawings: ReturnType<typeof useAutosave>;
    images: MediaOption[];
    videos: MediaOption[];
    loadImage: (src: string) => void;
    loadVideo: (src: string) => void;
    randomImage: () => void;
    randomVideo: () => void;
    keepWidth: boolean;
    setKeepWidth: Setter<boolean>;
    mapGamut: (keepHue?: boolean) => Promise<{ count: number; floating: boolean }>;
    copyOutputToInput: () => void;
    captureLive: () => void;
    stopLive: () => void;
    /** While a camera is open. */
    camera: { mirrored: boolean; canSwitch: boolean } | null;
    startCamera: () => void;
    switchCamera: () => void;
    mirrorCamera: () => void;
    fitInput: (available: { width: number; height: number }) => void;
  };

  video: {
    paused: boolean;
    toggle: () => void;
    draftTime: number | null;
    seek: (seconds: number) => void;
    /** The seek bar is held, so the video waits. */
    scrubbing: boolean;
    scrub: (held: boolean) => void;
    step: (direction: -1 | 1) => void;
    toggleMute: () => void;
    /** The part to export, or none for all of it. */
    marks: Marks | null;
    setMarks: Dispatch<SetStateAction<Marks | null>>;
  };

  history: {
    canUndo: boolean;
    canRedo: boolean;
    undo: () => void;
    redo: () => void;
    goTo: (step: number) => void;
    /** What was done, the first step first, and which one is shown. */
    read: () => { steps: string[]; current: number };
    /** Another one when there is something new to read. */
    version: number;
  };

  canvas: {
    input: RefCallback<HTMLCanvasElement>;
    output: RefCallback<HTMLCanvasElement>;
    comparison: RefObject<HTMLCanvasElement | null>;
    outputRef: RefObject<HTMLCanvasElement | null>;
    /** The element that goes fullscreen. */
    frame: RefObject<HTMLDivElement | null>;
    fullscreen: boolean;
    fullscreenMode: "contain" | "cover";
    cursorHidden: boolean;
    enterFullscreen: (mode: "contain" | "cover") => void;
    /** Counts the times the browser refused fullscreen. */
    fullscreenRefusals: number;
    /** Drawn over the output while a slideshow runs with its button. */
    overlay: ReactNode;
  };

  compare: {
    enabled: boolean;
    setEnabled: Setter<boolean>;
    position: number;
    setPosition: Setter<number>;
    /** The picture is shown without the filters. */
    original: boolean;
    setOriginal: Setter<boolean>;
  };

  apply: () => void;
  /** Something changed since the last render, and it will not apply by itself. */
  needsApply: boolean;
  applying: boolean;
  shareUrl: () => string;
  exporting: {
    open: boolean;
    show: () => void;
    close: () => void;
    /** The result at full quality, as a PNG. */
    image: () => Promise<Blob>;
    /** A restored picture. Null means interrupted. Export errors reject so the caller can retry. */
    imageAfter: (
      open: () => Promise<boolean | null>,
      cancelled: () => boolean,
    ) => Promise<Blob | null>;
    copyImage: () => Promise<void>;
    /** Waits for full quality, and keeps it until the returned call. */
    hold: () => Promise<() => void>;
  };
  menu: { open: boolean; setOpen: Setter<boolean> };

  audio: {
    /** The filter being mapped, "chain" for the whole chain, or null when closed. */
    editing: { id: string; name: string } | "chain" | null;
    liveOpen: boolean;
    openLive: (tab?: LiveTab) => void;
    tab: LiveTab;
    selectTab: (tab: LiveTab) => void;
    openFilter: (entryId: string) => void;
    openChain: (listen?: boolean) => void;
    /** Whether audio drives the whole chain. */
    chainMapped: boolean;
    close: () => void;
    clear: () => void;
    panel: ReactNode;
    swap: SwapTiming;
  };

  slideshow: {
    open: boolean;
    show: () => void;
    close: () => void;
    /** Returns what is wrong with the settings, or null once started. */
    start: () => string | null;
    seconds: string;
    setSeconds: (value: string) => void;
    swap: SwapTiming;
    randomVideo: boolean;
    setRandomVideo: (on: boolean) => void;
    videoSeconds: string;
    setVideoSeconds: (value: string) => void;
    videoSwap: SwapTiming;
    videoWidth: string;
    setVideoWidth: (value: string) => void;
    videoScaling: string;
    setVideoScaling: (value: string) => void;
    /** How each new look is connected to the sound, or null to leave it alone. */
    mix: AutoVizMode | null;
    /** Asks for the audio input, the first time sound is wanted. */
    listen: () => void;
    panel: ReactNode;
  };
}
