import { webGPUAcceleration } from "@src/ui/editorSettings";
import { writePreference } from "utils/preferences";
import { useMixerSettings } from "utils/mixerSettings";
import { frameTiming, stampFrame, watchVideoFrames } from "utils/videoTiming";
import { createReadableVideo } from "utils/decodeMedia";
import { cachedStepTimes } from "utils/frameTiming";
import { shaderInputs } from "utils/shaderInputs";
import { renderPreview } from "utils/renderPreview";
import { pictureFrame, cancelPictureFrame } from "utils/pictureFrames";
import React, { useReducer, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import filterReducer, {
  initialState,
  ChainEntry,
  type FilterReducerAction,
  type FilterReducerState,
  type StepTime,
} from "reducers/filters";
import { resumeBranch } from "./resumeBranch";
import { type BranchChange } from "reducers/branches";
import type { Resolutions } from "utils/adaptiveResolution";
import { glintAt } from "utils/bling";
import { frameAt, frameNow, layersAt } from "utils/frames";
import { areasOf, drawLayers, onPicture, onResult, sameLayers, type Layer } from "utils/layers";
import { serializeOptions } from "utils/serializeOptions";
import {
  type FilterDefinition,
  type FrameTiming,
  SCALING_ALGORITHM,
  clearMotionVectorsState,
  createReadbackCanvas,
  disposeSharedFilterResources,
  onGraphicsRestored,
  filterIndex,
  filterList,
  getReadbackContext,
  getWorkerPrevOutputFrame,
  PALETTE,
  releaseJpegArtifactFloatTextures,
  releasePooledCanvas,
  runFilterChain,
  getFilterHistory,
  takePooledCanvas,
  THEMES,
  type FilterChainEntry,
  type FilterMix,
  type TemporalFilterState,
  type WorkerPrevOutputPayload,
  sameTrack,
  withoutOff,
} from "@gyng/ditherer-filters";
import { decodeShareState } from "utils/shareState";
import { syncRandomCycleSeconds } from "utils/randomCycleBridge";
import {
  getActiveAudioVizChannel,
  followsSound,
  MACROS,
  getActiveAudioVizSnapshot,
  getGlobalAudioVizModulation,
  setGlobalAudioVizModulation,
  subscribeGlobalAudioVizModulation,
  type EntryAudioModulation,
} from "utils/audioVizBridge";
import { applyAudioModulationToOptions as applyAudioModulationToOptionsPure } from "utils/autoViz";
import { playDegaussSound } from "utils/degaussSound";
import { holdPlayback } from "utils/holdPlayback";
import { mixAt, optionsAt, videoTimeOf, type Keyframes } from "utils/keyframes";
import { stopLiveVideo } from "utils/liveVideo";
import { recordFilterStepMs } from "utils/slowFilterRegistry";
import { disposeFilterWorker, workerRPC, USE_WORKER } from "@gyng/ditherer-filters/client";
import { useSteady } from "@src/hooks/useSteady";
import { CalmFilterContext, FilterContext, FRAME_KEYS } from "./filterContextValue";
import type {
  AnimatedVideoElement,
  CalmFilterValue,
  ExportFrameOptions,
  FilterActions,
  FilterOptionValue,
  VideoLoadOptions,
} from "./filterContextValue";
import { getAutoScale, roundScale } from "./autoScale";
import {
  DEFAULT_SHARE_STATE_JSON,
  restoreAudioVizFromShareState,
  serializeStateJson,
} from "./serializeState";
import { filtersThatStay, mixBeside, withFreeIds } from "./loadIntoGroup";
import { sendWorkerFrame, VideoTransfers } from "./videoTransfers";
import { copyPreview, useOutputCache } from "./useOutputCache";
import { getShareHash, getShareUrl } from "./shareUrl";
import { getShareableTestMediaSearch } from "utils/testMediaShare";
import { isShareStateV2, type SerializedFilterState } from "./shareStateTypes";
import { readLayerImages } from "utils/layerImages";

const releaseVideo = (video: AnimatedVideoElement) => {
  video.__stopFrames?.();
  video.__manualPause = true;
  video.onplaying = null;
  video.onpause = null;
  video.onloadeddata = null;
  video.onseeked = null;
  video.onerror = null;
  video.onloadedmetadata = null;
  video.onresize = null;
  try {
    video.pause();
  } catch {
    /* ignore */
  }
  try {
    stopLiveVideo(video);
    video.removeAttribute("src");
    video.load();
  } catch {
    /* ignore */
  }
  if (video.__objectUrl) {
    URL.revokeObjectURL(video.__objectUrl);
    delete video.__objectUrl;
  }
};

const grayscale = filterIndex.Grayscale;
// Audio modulation math lives in src/utils/autoViz.ts so it can be unit
// tested with a stub snapshot (no AudioContext / MediaDevices needed).
const applyAudioModulationToOptions = (
  options: Record<string, unknown>,
  optionTypes: NonNullable<ChainEntry["filter"]["optionTypes"]>,
  audioMod: EntryAudioModulation,
  entryId?: string,
) =>
  applyAudioModulationToOptionsPure(
    options,
    optionTypes as never,
    audioMod,
    getActiveAudioVizSnapshot(),
    entryId,
  );

/** What a filter runs with at a time in the video: its keyframes, then what sound adds. */
const optionsNow = (entry: ChainEntry, time: number | null) => {
  const options = optionsAt(entry, time);
  if (!entry.filter.optionTypes || !options) return options;
  const snapshot = getActiveAudioVizSnapshot();
  if (
    (!snapshot.enabled || snapshot.status !== "live") &&
    !MACROS.some((k) => snapshot.rawMetrics[k])
  )
    return shaderInputs(entry.filter.name, options, time);
  let nextOptions: Record<string, unknown> = { ...options };
  if (entry.audioMod) {
    nextOptions = applyAudioModulationToOptions(
      nextOptions,
      entry.filter.optionTypes,
      entry.audioMod,
      entry.id,
    );
  }
  const globalMod = getGlobalAudioVizModulation(getActiveAudioVizChannel());
  if (globalMod) {
    nextOptions = applyAudioModulationToOptions(
      nextOptions,
      entry.filter.optionTypes,
      globalMod,
      entry.id,
    );
  }
  return shaderInputs(entry.filter.name, nextOptions, time);
};
const mixNow = (entry: ChainEntry, time: number | null) => {
  const mix = mixAt(entry, time);
  return mix ? { mix } : {};
};

type FilterRunner = (input: HTMLCanvasElement | OffscreenCanvas | null) => void;
type LiveTemporalState = {
  prevOutputMap: Map<string, Uint8ClampedArray>;
  prevInputMap: Map<string, Uint8ClampedArray>;
  emaMap: Map<string, Float32Array>;
  frameIndex: number;
};
type AnimationParams = { inputCanvas: HTMLCanvasElement | null; fps: number };

/** How long a run may go on after its setting has changed. */
const SUPERSEDED_MS = 2500;

type Areas = ReturnType<typeof areasOf>;
/** The filters that are on, without those of an area that does not show. */
const runnableEntries = (chain: ChainEntry[], areas: Areas) =>
  withoutOff(
    chain,
    ({ enabled, filter, area }) =>
      enabled && typeof filter?.func === "function" && (!area || areas.has(area)),
  );
/** The area and the branch that a filter works in. */
const tracksOf = ({ area: id, branch }: ChainEntry, areas: Areas) => {
  const area = id && areas.get(id);
  return { ...(area && { area }), ...(branch && { branch }) };
};
/** Whether a run can start behind a place with nothing but the picture from there. */
const canStartBehind = (chain: ChainEntry[], index: number) => {
  const [entry, next] = [chain[index], chain[index + 1]];
  if (!next) return true;
  // A preview stored between float operations is rounded for display. Rebuild
  // from the start of the run whenever a later step needs that precision.
  if (next.filter.colorOperation && entry.filter.colorOperation) {
    for (let i = index; i >= 0 && chain[i].filter.colorOperation; i--)
      if (chain[i].filter.options?.highPrecision === true) return false;
  }
  if (entry.area && entry.area === next.area) return false;
  if (entry.branch && sameTrack(entry, next)) return false;
  return true;
};

export const FilterProvider = ({ children }: { children: ReactNode }) => {
  const [state, dispatch] = useReducer(
    filterReducer as React.Reducer<FilterReducerState, FilterReducerAction>,
    initialState,
  );
  const prevOutputMapRef = useRef<Map<string, Uint8ClampedArray>>(new Map());
  const prevInputMapRef = useRef<Map<string, Uint8ClampedArray>>(new Map());
  const emaMapRef = useRef<Map<string, Float32Array>>(new Map());
  const providerUnmountedRef = useRef(false);
  const cachedChainOrderRef = useRef<string>("");
  const previousSteps = useRef<{ chain: ChainEntry[]; keys: string[] }>({ chain: [], keys: [] });
  const drawnAreasRef = useRef<Areas>(new Map());
  const drawnPaintRef = useRef<Layer[]>([]);
  const sourceCanvasIdsRef = useRef<WeakMap<object, number>>(new WeakMap());
  const nextSourceCanvasIdRef = useRef(1);
  const frameCountRef = useRef(0);
  const cacheTicksRef = useRef<number[]>([]);
  const degaussFrameRef = useRef(-Infinity);
  // The standalone CRT Degauss action belongs to a step, unlike the CRT
  // emulation pulse above. It never becomes a saved filter option.
  const crtBursts = useRef(new Map<string, { start?: number; frames: number; mode: unknown }>());
  const degaussAnimRef = useRef<number | null>(null);
  const animLoopRef = useRef<number | null>(null);
  const burstRemaining = useRef<number | null>(null);
  /** Whether that loop runs, for controls that show it. */
  const [animating, setAnimating] = useState(false);
  const animLastTimeRef = useRef(0);
  const animParamsRef = useRef<AnimationParams | null>(null);
  // True when the current animation loop was started automatically by an
  // `autoAnimate` filter on chain add (rather than by the user clicking a
  // Play ACTION). When the last autoAnimate filter leaves the chain, we
  // stop the loop; user-started loops are never auto-stopped.
  const animLoopAutoStartedRef = useRef(false);
  const filteringRef = useRef(false);
  const passStartedRef = useRef(0);
  const pendingFilterRef = useRef(false);
  const [videoTransfers] = useState(() => new VideoTransfers());
  const workerRequestInFlightRef = useRef(false);
  const processingGenerationRef = useRef(0);
  /** A setting changed during the current run, so what it leaves in the cache is out of date. */
  const skippedEdit = useRef(false);
  const editedDuringRunRef = useRef(false);
  const workerHasAnsweredRef = useRef(false);
  const [filterError, setFilterError] = useState<string | null>(null);
  const workerUnavailable = useRef(false);
  const recovery = useRef<number | null>(null);
  // One retry per picture and set of settings. A new video frame alone must
  // neither replenish the retry nor send a stalled filter to the UI thread.
  const failure = useRef<{
    input: HTMLCanvasElement | OffscreenCanvas;
    startup: boolean;
    step: string | undefined;
    blocked?: string;
  } | null>(null);
  const clearFailure = useCallback(() => {
    if (recovery.current !== null) window.clearTimeout(recovery.current);
    recovery.current = null;
    if (failure.current?.blocked) setFilterError(null);
    failure.current = null;
  }, []);
  /** Counts on from one file to the next, so that a late result of the last one stays older. */
  const videoFrameTokenRef = useRef(0);
  const mediaLoadGenerationRef = useRef(0);
  const pendingMediaLoadRejectRef = useRef<((error: Error) => void) | null>(null);
  const exportSessionsRef = useRef(
    new Map<string, LiveTemporalState & { outputCanvas: HTMLCanvasElement | null }>(),
  );
  const stateRef = useRef<FilterReducerState>(state);
  stateRef.current = state;
  const filterImageAsyncRef = useRef<FilterRunner | null>(null);
  /** The filters that sound moved in the last pass. */
  const followedRef = useRef<ReadonlySet<string>>(new Set());

  const {
    getIntermediatePreview,
    stageSource,
    clearPrepared,
    takePreviewRequests,
    clearThumbnails,
    commitThumbnails,
    cachedOutputsRef,
    releaseOrDeferCanvas,
    flushDeferredCanvasReleases,
    pinCachedCanvas,
    unpinCachedCanvas,
    clearCachedOutputs,
    evictCachedOutputsFromChainIndex,
    commitCachedOutputs,
    discardStagedOutputs,
  } = useOutputCache(stateRef, providerUnmountedRef);

  // React may batch a source reset with a queued FILTER_IMAGE. Keep each
  // output pinned from dispatch through display, even if its step cache
  // is already gone. A newer commit also retires any skipped frames.
  const outputPins = useRef(new Map<number, HTMLCanvasElement>());
  const releaseOlderOutputs = useCallback(
    (sequence: number) => {
      for (const [id, canvas] of outputPins.current) {
        if (id >= sequence) break;
        outputPins.current.delete(id);
        unpinCachedCanvas(canvas);
      }
    },
    [unpinCachedCanvas],
  );

  // Worker results and uncached animation frames have no step cache to
  // release them. Keep the newest until superseded, and the previous one
  // until React has actually switched the display. Never own borrowed inputs.
  const uncachedOutput = useRef<HTMLCanvasElement | null>(null);
  const setUncachedOutput = useCallback(
    (next: HTMLCanvasElement | null) => {
      const previous = uncachedOutput.current;
      uncachedOutput.current = next;
      if (previous && previous !== next) releaseOrDeferCanvas(previous);
    },
    [releaseOrDeferCanvas],
  );

  // Transfer and startup timings belong to the worker that earned them.
  const disposeEditorWorker = useCallback(() => {
    workerHasAnsweredRef.current = false;
    videoTransfers.reset();
    disposeFilterWorker();
  }, [videoTransfers]);

  const invalidateProcessingGeneration = useCallback(() => {
    clearFailure();
    processingGenerationRef.current += 1;
    filteringRef.current = false;
    pendingFilterRef.current = false;
    if (editedDuringRunRef.current) {
      editedDuringRunRef.current = false;
      clearCachedOutputs();
    }
    if (workerRequestInFlightRef.current) {
      workerRequestInFlightRef.current = false;
      disposeEditorWorker();
    }
  }, [clearCachedOutputs, clearFailure, disposeEditorWorker]);

  /**
   * For a changed setting. The worker finishes what it is drawing, and the new value comes next:
   * starting a worker takes longer than most filters, so a dragged slider would show nothing.
   */
  const supersedeRun = useCallback(() => {
    if (!workerRequestInFlightRef.current) {
      invalidateProcessingGeneration();
      return;
    }
    if (editedDuringRunRef.current) return;
    clearFailure();
    editedDuringRunRef.current = true;
    // One that has not answered yet may still be loading, and starting over would take longer.
    if (!workerHasAnsweredRef.current) return;
    const generation = processingGenerationRef.current;
    const run = passStartedRef.current;
    setTimeout(() => {
      if (
        generation !== processingGenerationRef.current ||
        run !== passStartedRef.current ||
        !workerRequestInFlightRef.current
      )
        return;
      const drawAgain = pendingFilterRef.current;
      invalidateProcessingGeneration();
      if (drawAgain) filterImageAsyncRef.current?.(stateRef.current.inputCanvas);
    }, SUPERSEDED_MS);
  }, [invalidateProcessingGeneration, clearFailure]);

  const disposeWorkerRealm = useCallback(() => {
    const workerWasActive = workerRequestInFlightRef.current;
    invalidateProcessingGeneration();
    if (!workerWasActive) disposeEditorWorker();
  }, [invalidateProcessingGeneration, disposeEditorWorker]);

  const resetProcessingState = useCallback(() => {
    workerUnavailable.current = false;
    crtBursts.current.clear();
    if (burstRemaining.current !== null || providerUnmountedRef.current) {
      if (animLoopRef.current !== null) cancelPictureFrame(animLoopRef.current);
      animLoopRef.current = null;
      burstRemaining.current = null;
    }
    if (degaussAnimRef.current !== null) cancelPictureFrame(degaussAnimRef.current);
    degaussAnimRef.current = null;
    degaussFrameRef.current = -Infinity;
    filteringRef.current = false;
    pendingFilterRef.current = false;
    prevOutputMapRef.current.clear();
    prevInputMapRef.current.clear();
    emaMapRef.current.clear();
    clearCachedOutputs();
    clearThumbnails();
    setUncachedOutput(null);
    clearPrepared();
    cachedChainOrderRef.current = "";
    // Flush shared filter state and GPU targets so stale entries from removed
    // filters don't accumulate. Shader programs remain process-lifetime
    // singletons and are intentionally retained.
    disposeSharedFilterResources();
    disposeWorkerRealm();
  }, [clearCachedOutputs, clearThumbnails, setUncachedOutput, clearPrepared, disposeWorkerRealm]);

  useEffect(
    () => () => {
      providerUnmountedRef.current = true;
      mediaLoadGenerationRef.current += 1;
      pendingMediaLoadRejectRef.current?.(new DOMException("Closed", "AbortError"));
      if (stateRef.current.video) releaseVideo(stateRef.current.video);
      releaseOlderOutputs(Infinity);
      resetProcessingState();
      flushDeferredCanvasReleases(null);
      for (const session of exportSessionsRef.current.values()) {
        if (session.outputCanvas) releasePooledCanvas(session.outputCanvas);
      }
      exportSessionsRef.current.clear();
    },
    [flushDeferredCanvasReleases, releaseOlderOutputs, resetProcessingState],
  );

  useEffect(() => {
    releaseOlderOutputs(state.outputSequence);
    flushDeferredCanvasReleases();
  }, [state.outputImage, state.outputSequence, flushDeferredCanvasReleases, releaseOlderOutputs]);

  const codecActiveRef = useRef(
    state.chain.some(
      (entry) =>
        entry.enabled &&
        (entry.filter.name === "JPEG Artifact" || entry.filter.name === "Mavica FD7"),
    ),
  );
  useEffect(() => {
    const codecActive = state.chain.some(
      (entry) =>
        entry.enabled &&
        (entry.filter.name === "JPEG Artifact" || entry.filter.name === "Mavica FD7"),
    );
    if (codecActiveRef.current && !codecActive) {
      releaseJpegArtifactFloatTextures();
      disposeWorkerRealm();
    }
    codecActiveRef.current = codecActive;
  }, [state.chain, disposeWorkerRealm]);

  // Restore state from #! hash on initial load
  useEffect(() => {
    const hash = window.location.hash;
    if (!hash.startsWith("#!")) return;
    try {
      const json = decodeShareState(hash.slice(2));
      const data = JSON.parse(json) as SerializedFilterState;
      dispatch({ type: "LOAD_STATE", data, origin: "shared link" });
      restoreAudioVizFromShareState(data);
    } catch (e) {
      console.warn("Failed to restore state from URL hash:", e);
    }
  }, []);

  // Sync filter state to URL hash so the address bar is always shareable
  const mixer = useMixerSettings();
  const [audioVizSyncKey, setAudioVizSyncKey] = useState(0);
  useEffect(
    () =>
      subscribeGlobalAudioVizModulation((channel) => {
        if (channel === "chain") {
          invalidateProcessingGeneration();
          clearCachedOutputs();
          const current = stateRef.current;
          if (current.realtimeFiltering && current.inputCanvas) {
            pictureFrame(() => {
              const latest = stateRef.current;
              if (latest.realtimeFiltering && latest.inputCanvas) {
                filterImageAsyncRef.current?.(latest.inputCanvas);
              }
            });
          }
        }
        setAudioVizSyncKey((value) => value + 1);
      }),
    [clearCachedOutputs, invalidateProcessingGeneration],
  );
  useEffect(() => {
    if (!state.chain || state.chain.length === 0) return;
    try {
      const json = serializeStateJson(state);
      const hash = getShareHash(json, DEFAULT_SHARE_STATE_JSON);
      const url = getShareUrl(window.location.pathname, window.location.search, hash);
      if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== url) {
        history.replaceState(null, "", url);
      }
    } catch (e) {
      console.warn("Failed to sync state to URL hash:", e);
    }
  }, [
    state.chain,
    state.activeIndex,
    state.convertGrayscale,
    state.linearize,
    state.wasmAcceleration,
    state.randomCycleSeconds,
    audioVizSyncKey,
    mixer,
  ]);

  useEffect(() => {
    syncRandomCycleSeconds(state.randomCycleSeconds);
  }, [state.randomCycleSeconds]);

  // Async action: load image from file
  const loadImageAsync = useCallback(
    (file: File, options?: { preserveScale?: boolean }) =>
      new Promise<void>((resolve, reject) => {
        pendingMediaLoadRejectRef.current?.(
          new DOMException("Media load was superseded", "AbortError"),
        );
        const generation = ++mediaLoadGenerationRef.current;
        const image = new Image();
        const objectUrl = URL.createObjectURL(file);
        const loadStartedScale = stateRef.current.scale;
        let settled = false;
        const settleReject = (error: Error) => {
          if (settled) return;
          settled = true;
          if (pendingMediaLoadRejectRef.current === settleReject)
            pendingMediaLoadRejectRef.current = null;
          URL.revokeObjectURL(objectUrl);
          reject(error);
        };
        const settleResolve = () => {
          if (settled) return;
          settled = true;
          if (pendingMediaLoadRejectRef.current === settleReject)
            pendingMediaLoadRejectRef.current = null;
          URL.revokeObjectURL(objectUrl);
          resolve();
        };
        pendingMediaLoadRejectRef.current = settleReject;
        image.onerror = () => settleReject(new Error("Failed to decode image"));
        image.onload = () => {
          if (generation !== mediaLoadGenerationRef.current) {
            settleReject(new DOMException("Media load was superseded", "AbortError"));
            return;
          }
          resetProcessingState();
          const frameToken = ++videoFrameTokenRef.current;
          dispatch({ type: "LOAD_IMAGE", image, time: null, frameToken, video: null, dispatch });
          if (
            !options?.preserveScale &&
            Math.abs(stateRef.current.scale - loadStartedScale) < 0.0001
          ) {
            const scale = roundScale(getAutoScale(image.width, image.height));
            dispatch({ type: "SET_SCALE", scale });
          }
          settleResolve();
        };
        image.src = objectUrl;
      }),
    [resetProcessingState],
  );

  const loadVideoSourceAsync = useCallback(
    (
      src: string | MediaStream,
      volume = 1,
      playbackRate = 1,
      perfMeta: Record<string, string> = {},
      objectUrlForCleanup?: string,
      options?: VideoLoadOptions,
    ) =>
      new Promise<void>((resolve, reject) => {
        pendingMediaLoadRejectRef.current?.(
          new DOMException("Media load was superseded", "AbortError"),
        );
        const generation = ++mediaLoadGenerationRef.current;
        resetProcessingState();

        // Tear down the previously playing video immediately — waiting for the
        // new video's first frame (LOAD_IMAGE reducer path) leaves the old video
        // decoding and occasionally auto-recovering its own playback, stacking up
        // multiple live decoders during rapid swaps.
        const previousVideo = stateRef.current.video as AnimatedVideoElement | null;
        if (previousVideo) releaseVideo(previousVideo);

        const loadStartedScale = stateRef.current.scale;
        const video = createReadableVideo() as AnimatedVideoElement;
        const perfStart = performance.now();
        const logPerf = (stage: string) => {
          const elapsedMs = Math.round(performance.now() - perfStart);
          console.info(`[perf][video-load] ${stage} +${elapsedMs}ms`, perfMeta);
        };
        logPerf("start");
        if (objectUrlForCleanup) video.__objectUrl = objectUrlForCleanup;
        // Metadata resolves the promise, but cancellation still owns the video
        // until the reducer receives its first frame.
        const settleReject = (error: Error) => {
          if (pendingMediaLoadRejectRef.current !== settleReject) return;
          pendingMediaLoadRejectRef.current = null;
          releaseVideo(video);
          reject(error);
        };
        pendingMediaLoadRejectRef.current = settleReject;

        const canvas = createReadbackCanvas();
        const ctx = getReadbackContext(canvas);
        if (!ctx) {
          if (typeof src !== "string") for (const track of src.getTracks()) track.stop();
          settleReject(new Error("Failed to initialize video canvas"));
          return;
        }

        const hasSource = () => video.src !== "" || video.srcObject !== null;
        let rafId: number | null = null;
        // A capture that something else replaced before its first frame.
        const superseded = () => {
          if (generation === mediaLoadGenerationRef.current) return false;
          stopLiveVideo(video);
          return true;
        };
        // Set with the first frame: until then the old picture is still showing,
        // and would be filtered at a scale chosen for this one.
        let autoScale: number | null = null;
        const dispatchCurrentFrame = () => {
          if (superseded()) return;
          try {
            if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
              if (video.__mirrored) ctx.setTransform(-1, 0, 0, 1, canvas.width, 0);
              ctx.drawImage(video, 0, 0);
              stampFrame(canvas, video);
              ctx.setTransform(1, 0, 0, 1, 0, 0);
              if (
                autoScale !== null &&
                Math.abs(stateRef.current.scale - loadStartedScale) < 0.0001
              ) {
                dispatch({ type: "SET_SCALE", scale: autoScale });
              }
              autoScale = null;
              if (pendingMediaLoadRejectRef.current === settleReject)
                pendingMediaLoadRejectRef.current = null;
              const frameToken = ++videoFrameTokenRef.current;
              dispatch({
                type: "LOAD_IMAGE",
                image: canvas,
                time: video.currentTime,
                frameToken,
                video,
                dispatch,
              });
              if (options?.waitForFrame) resolve();
            }
          } catch (error) {
            if (!video.__drawErrorLogged) {
              video.__drawErrorLogged = true;
              console.warn("[video-load] drawImage failed; continuing frame loop", error);
            }
          }
        };

        const loadFrame = () => {
          if (superseded()) {
            rafId = null;
            return;
          }
          if (!video.paused && hasSource()) {
            // A frame that comes while one is worked on would be replaced before its turn,
            // and drawing it takes time from the one before.
            if (filteringRef.current) {
              rafId = pictureFrame(loadFrame);
              return;
            }
            if (!hasLoggedFirstFrame) {
              hasLoggedFirstFrame = true;
              logPerf("first-frame-dispatched");
            }
            // Some clips can transiently fail drawImage during decode starvation;
            // keep the loop alive instead of silently stalling playback updates.
            dispatchCurrentFrame();
            rafId = pictureFrame(loadFrame);
          } else {
            rafId = null;
          }
        };

        // A paused seek can dispatch seeked before the decoder reports its timestamp.
        video.__stopFrames = watchVideoFrames(video, () => {
          if (video.seeking || generation !== mediaLoadGenerationRef.current) return;
          if (frameTiming(canvas).mediaTime === frameTiming(video).mediaTime) return;
          stampFrame(canvas, video);
          const current = stateRef.current;
          if (current.video !== video || !current.inputCanvas || current.time !== video.currentTime)
            return;
          stampFrame(current.inputCanvas, canvas);
          if (
            current.realtimeFiltering &&
            current.chain.some((e) => e.enabled && e.filter.cacheTick)
          )
            filterImageAsyncRef.current?.(current.inputCanvas);
        });
        let hasLoggedFirstFrame = false;
        video.onerror = () => settleReject(new Error("Failed to decode video"));
        video.onloadedmetadata = () => {
          if (generation !== mediaLoadGenerationRef.current) return;
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          if (!options?.preserveScale)
            autoScale = roundScale(getAutoScale(video.videoWidth, video.videoHeight));
          logPerf("loadedmetadata");
          if (!options?.waitForFrame) resolve();
        };
        video.onseeked = () => {
          dispatchCurrentFrame();
        };
        video.onloadeddata = () => {
          dispatchCurrentFrame();
        };
        video.onplaying = () => {
          if (generation !== mediaLoadGenerationRef.current) return;
          logPerf("playing");
          // Restart the frame loop every time playback resumes
          video.__manualPause = false;
          if (rafId == null) {
            rafId = pictureFrame(loadFrame);
          }
        };
        video.onpause = () => {
          if (rafId !== null) cancelPictureFrame(rafId);
          rafId = null;
          if (generation !== mediaLoadGenerationRef.current) return;
          // The last frames may have been passed over while one was filtered.
          if (hasSource()) dispatchCurrentFrame();
          // Recover from unexpected pauses caused by decode/buffering edge cases.
          // Respect explicit user pauses and teardown state (empty src).
          if (!video.__manualPause && hasSource() && !video.ended) {
            video.play().catch(() => {});
          }
        };

        video.volume = volume;
        video.muted = volume === 0;
        video.playbackRate = playbackRate;
        video.loop = true;
        video.autoplay = !options?.hold;
        video.preload = "auto";
        video.playsInline = true;
        video.__manualPause = false;
        video.__drawErrorLogged = false;
        if (typeof src === "string") {
          video.src = src;
        } else {
          // Its sound already plays where it came from.
          video.muted = true;
          video.srcObject = src;
          video.__mirrored = options?.mirrored === true;
          // A shared window can be resized.
          video.onresize = () => {
            if (generation !== mediaLoadGenerationRef.current || !video.videoWidth) return;
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
          };
        }
        const start = () => {
          if (generation !== mediaLoadGenerationRef.current || !hasSource()) return;
          video.play().catch(() => {
            if (!hasSource()) return;
            if (video.muted || volume === 0) return;
            video.muted = true;
            video.volume = 0;
            dispatch({ type: "SET_INPUT_VOLUME", volume: 0 });
            video.play().catch(() => {});
          });
        };
        if (options?.hold && typeof src === "string") {
          const release = holdPlayback({
            video,
            isShown: () =>
              stateRef.current.video === video &&
              (!stateRef.current.realtimeFiltering ||
                (stateRef.current.outputFrameToken ?? 0) >= videoFrameTokenRef.current),
            start,
          });
          // Whoever starts, stops or replaces it in the meantime decides.
          for (const event of ["playing", "emptied", "error"])
            video.addEventListener(event, release, { once: true });
        } else {
          start();
        }
      }),
    [resetProcessingState],
  );

  const setAutoResolutions = useCallback((resolutions: Resolutions) => {
    autoResolutionsRef.current = resolutions;
  }, []);

  // Async action: load video from file
  const loadVideoAsync = useCallback(
    (file: File, volume = 1, playbackRate = 1, options?: VideoLoadOptions) => {
      const objectUrl = URL.createObjectURL(file);
      return loadVideoSourceAsync(
        objectUrl,
        volume,
        playbackRate,
        {
          file: file.name,
          sizeMiB: (file.size / (1024 * 1024)).toFixed(2),
          type: file.type || "unknown",
        },
        objectUrl,
        options,
      );
    },
    [loadVideoSourceAsync],
  );

  // Async action: load video directly from URL (used for local test assets)
  const loadVideoFromUrlAsync = useCallback(
    (src: string, volume = 1, playbackRate = 1, options?: VideoLoadOptions) =>
      loadVideoSourceAsync(src, volume, playbackRate, { src, type: "url" }, undefined, options),
    [loadVideoSourceAsync],
  );

  /** Shows a shared screen or window until its tracks end or something else is opened. */
  const loadLiveAsync = useCallback(
    (stream: MediaStream, options?: { preserveScale?: boolean; mirrored?: boolean }) =>
      loadVideoSourceAsync(stream, 0, 1, { type: "live" }, undefined, options),
    [loadVideoSourceAsync],
  );

  // Async action: load media (routes to image or video)
  const loadMediaAsync = useCallback(
    (file: File, volume = 1, playbackRate = 1, options?: VideoLoadOptions) => {
      if (file.type.startsWith("video/")) {
        return loadVideoAsync(file, volume, playbackRate, options);
      } else {
        return loadImageAsync(file, options);
      }
    },
    [loadImageAsync, loadVideoAsync],
  );

  const autoResolutionsRef = useRef<Resolutions>({});
  const resolutionOf = (entry: ChainEntry) =>
    entry.resolution ?? autoResolutionsRef.current[entry.id] ?? 1;

  const cloneLiveTemporalState = () => ({
    prevOutputMap: new Map(
      Array.from(prevOutputMapRef.current, ([id, pixels]) => [id, new Uint8ClampedArray(pixels)]),
    ),
    prevInputMap: new Map(
      Array.from(prevInputMapRef.current, ([id, pixels]) => [id, new Uint8ClampedArray(pixels)]),
    ),
    emaMap: new Map(
      Array.from(emaMapRef.current, ([id, values]) => [id, new Float32Array(values)]),
    ),
    frameIndex: frameCountRef.current,
  });

  const commitLiveTemporalState = (temporalState: LiveTemporalState) => {
    prevOutputMapRef.current = temporalState.prevOutputMap;
    prevInputMapRef.current = temporalState.prevInputMap;
    emaMapRef.current = temporalState.emaMap;
  };

  // Main-thread filter execution (fallback path). Async so filters that
  // return a Promise<canvas> (e.g. glitchblob — async Blob round-trip)
  // fit the same contract as the worker path does.
  const filterOnMainThread = async (
    canvas: HTMLCanvasElement | OffscreenCanvas,
    enabledEntries: ChainEntry[],
    {
      startIdx = 0,
      isAnimating,
      curState,
      timing,
      temporalState,
      dispatchOverride = dispatch,
      previews,
      expectedGeneration,
      time,
      areas,
      source,
    }: {
      startIdx?: number;
      isAnimating: boolean;
      curState: FilterReducerState;
      timing: FrameTiming;
      temporalState: LiveTemporalState;
      dispatchOverride?: typeof dispatch;
      previews?: { retain: boolean; sizes: ReadonlyMap<string, number> };
      expectedGeneration?: number;
      time: number | null;
      areas: Areas;
      source?: HTMLCanvasElement | OffscreenCanvas | null;
    },
  ) => {
    const stagedOutputs = new Map<string, HTMLCanvasElement>();
    const stagedThumbnails = new Map<string, HTMLCanvasElement>();
    const chain: FilterChainEntry[] = enabledEntries.map((entry) => ({
      id: entry.id,
      filter:
        entry.filter.name === "Custom shader"
          ? {
              ...entry.filter,
              func: async (input, opts = {}) => {
                // Export uses the page runtime. Keep editable GLSL in a worker there too.
                if (!USE_WORKER) throw new Error("Custom shaders require worker support");
                const { _prevOutput, _frameIndex, ...options } = opts;
                const history = new Map();
                if (_prevOutput instanceof Uint8ClampedArray)
                  history.set(0, { output: _prevOutput });
                return renderPreview({
                  input: input as HTMLCanvasElement,
                  history,
                  frameIndex: Number(_frameIndex ?? 0),
                  isAnimating,
                  hasVideoInput: !!curState.video,
                  steps: [{ name: entry.displayName, filter: entry.filter, options }],
                });
              },
            }
          : entry.filter,
      displayName: entry.displayName,
      resolution: resolutionOf(entry),
      ...mixNow(entry, time),
      ...tracksOf(entry, areas),
      ...(entry.filter.options ? { options: entry.filter.options } : {}),
    }));
    const libraryTemporalState: TemporalFilterState = {
      prevOutputs: temporalState.prevOutputMap,
      prevInputs: temporalState.prevInputMap,
      ema: temporalState.emaMap,
      frameIndex: temporalState.frameIndex,
    };
    try {
      const result = await runFilterChain(
        canvas,
        chain,
        {
          linearize: curState.linearize,
          wasmAcceleration: curState.wasmAcceleration,
          webglAcceleration: curState.webglAcceleration,
          onError: (error, entry) => {
            if (typeof entry.filter !== "string" && entry.filter.name === "Custom shader")
              throw error;
            console.error(`Filter "${entry.displayName ?? String(entry.filter)}" threw:`, error);
          },
        },
        {
          ...timing,
          frameIndex: temporalState.frameIndex,
          isAnimating,
          hasVideoInput: !!curState.video,
          degaussFrame: degaussFrameRef.current,
          startIndex: startIdx,
          ...(source ? { source } : {}),
          dispatch: dispatchOverride,
          temporalState: libraryTemporalState,
          resolveOptions: (_entry, index) => optionsNow(enabledEntries[index], time),
          onStep: (step) => {
            const generationCurrent =
              expectedGeneration === undefined ||
              expectedGeneration === processingGenerationRef.current;
            if (generationCurrent && previews) {
              if (previews.retain) {
                if (step.canvas instanceof HTMLCanvasElement && step.canvas !== canvas)
                  stagedOutputs.set(step.id, step.canvas);
              } else {
                const size = previews.sizes.get(step.id);
                const thumbnail = size && copyPreview(step.canvas, size);
                if (thumbnail) stagedThumbnails.set(step.id, thumbnail);
              }
            }
            recordFilterStepMs(step.filterName, step.ms);
          },
          retainStepCanvases: previews?.retain ?? false,
          ...(previews && !previews.retain && previews.sizes.size
            ? { previewStep: (id: string) => previews.sizes.has(id) }
            : {}),
          ...(expectedGeneration === undefined
            ? {}
            : { shouldAbort: () => expectedGeneration !== processingGenerationRef.current }),
        },
      );
      const stepTimes = result.steps.map((step) =>
        step.backend
          ? { id: step.id, name: step.name, ms: step.ms, backend: step.backend }
          : { id: step.id, name: step.name, ms: step.ms },
      );
      return {
        canvas: result.canvas,
        stepTimes,
        totalTime: result.totalTime,
        stagedOutputs,
        stagedThumbnails,
      };
    } catch (error) {
      discardStagedOutputs(stagedThumbnails, canvas);
      discardStagedOutputs(stagedOutputs, canvas);
      throw error;
    }
  };

  const emitOutput = (
    canvas: HTMLCanvasElement | OffscreenCanvas,
    totalTime: number,
    stepTimes: { name: string; ms: number; backend?: string }[],
    frameToken: number,
    sourceTime: number,
    reduced: boolean,
    chain: ChainEntry[],
    layers: Layer[],
    frame: number | null,
  ) => {
    clearFailure();
    const sequence = ++frameCountRef.current;
    if (canvas instanceof HTMLCanvasElement) {
      pinCachedCanvas(canvas);
      outputPins.current.set(sequence, canvas);
    }
    filteringRef.current = false;
    dispatch({
      type: "FILTER_IMAGE",
      sequence,
      image: canvas as HTMLCanvasElement,
      frameToken,
      time: sourceTime,
      frameTime: totalTime,
      passTime: performance.now() - passStartedRef.current,
      stepTimes,
      reduced,
      chain,
      layers,
      frame,
    });
    if (pendingFilterRef.current) {
      pendingFilterRef.current = false;
      pictureFrame(() => {
        const latestCanvas = stateRef.current.inputCanvas;
        if (latestCanvas) {
          filterImageAsyncRef.current?.(latestCanvas);
        }
      });
    }
  };

  useEffect(
    () =>
      onGraphicsRestored(() => {
        clearCachedOutputs();
        filterImageAsyncRef.current?.(stateRef.current.inputCanvas);
      }),
    [clearCachedOutputs],
  );

  const filterImageAsync: FilterRunner = (input) => {
    if (!input) return;
    if (failure.current && failure.current.input !== input) clearFailure();
    if (failure.current?.blocked || recovery.current !== null) return;
    // Drop frame if previous filter hasn't finished (prevents queue buildup during video)
    if (filteringRef.current) {
      pendingFilterRef.current = true;
      return;
    }
    filteringRef.current = true;
    if (editedDuringRunRef.current) {
      editedDuringRunRef.current = false;
      clearCachedOutputs();
    }
    passStartedRef.current = performance.now();
    const processingGeneration = processingGenerationRef.current;
    const curState = stateRef.current;
    const sourceFrameToken = curState.inputFrameToken ?? 0;
    const sourceTime = curState.time ?? 0;
    const timing = frameTiming(input);
    const chain = curState.areaDraft ? [...curState.chain, curState.areaDraft] : curState.chain;
    const allLayers = curState.layersDraft ?? curState.layers;
    const frame = frameNow(curState);
    const layers = layersAt(allLayers, frame);
    const isAnimating = Boolean(
      animLoopRef.current != null ||
      degaussAnimRef.current != null ||
      (curState.video && !curState.video.paused),
    );

    let sourceCanvasId = sourceCanvasIdsRef.current.get(input);
    if (sourceCanvasId === undefined) {
      sourceCanvasId = nextSourceCanvasIdRef.current;
      nextSourceCanvasIdRef.current += 1;
      sourceCanvasIdsRef.current.set(input, sourceCanvasId);
    }
    const stepKeys = chain.map((e) =>
      JSON.stringify([e.id, e.enabled, resolutionOf(e), e.area, e.branch]),
    );
    // Changing renderer preferences also invalidates the cached timings of
    // a paused frame. Read once so the cache and request use the same choice.
    const webgpu = webGPUAcceleration.read();
    const chainKey = [sourceFrameToken, sourceCanvasId, webgpu].join("|");
    // Paint and text change the picture under every filter.
    const paint = onPicture(layers);
    const samePaint = sameLayers(paint, drawnPaintRef.current);
    drawnPaintRef.current = paint;
    if (chainKey !== cachedChainOrderRef.current || !samePaint) {
      clearCachedOutputs();
      cachedChainOrderRef.current = chainKey;
    } else {
      const previous = previousSteps.current;
      const first = chain.findIndex((entry, i) => previous.keys[i] !== stepKeys[i]);
      let changed = first < 0 ? chain.length : first;
      // A group's final canvas includes its join. Adding or removing its tail
      // changes that canvas, even when its own options did not change.
      const prior = chain[changed - 1];
      if ((first >= 0 || chain.length !== previous.chain.length) && (prior?.branch || prior?.area))
        changed--;
      evictCachedOutputsFromChainIndex(changed, previous.chain);
    }
    previousSteps.current = { chain, keys: stepKeys };

    let canvas = input;
    const stepTimes: StepTime[] = [];

    const areas = areasOf(layers);
    let enabledEntries = runnableEntries(chain, areas);
    // Stamp only the temporary chain shared by the worker and its fallback.
    // Start on the first submitted frame, even if another was still in flight.
    if (crtBursts.current.size) {
      const active = crtBursts.current;
      crtBursts.current = new Map();
      if (isAnimating) {
        const frame = frameCountRef.current;
        enabledEntries = enabledEntries.map((entry) => {
          const { id, filter } = entry;
          const pulse = active.get(id);
          if (!pulse || filter.name !== "CRT Degauss" || filter.options?.triggerMode !== pulse.mode)
            return entry;
          pulse.start ??= frame;
          if (frame >= pulse.start + pulse.frames) return entry;
          crtBursts.current.set(id, pulse);
          const options = { ...filter.options, _crtBurstFrame: pulse.start };
          return { ...entry, filter: { ...filter, options } };
        });
      }
    }
    let splitBase: HTMLCanvasElement | null = null;
    // What comes after a changed area shows it too.
    const drawnAreas = drawnAreasRef.current;
    const changedArea = chain.findIndex(
      ({ area }) => area && areas.get(area) !== drawnAreas.get(area),
    );
    drawnAreasRef.current = areas;
    if (changedArea >= 0) evictCachedOutputsFromChainIndex(changedArea, chain);
    // Neither what sound moves now nor what it moved last time is as it was.
    const followed = followedRef.current;
    followedRef.current = new Set(chain.filter(followsSound).map(({ id }) => id));
    const moved = chain.findIndex(({ id }) => followed.has(id) || followedRef.current.has(id));
    if (moved >= 0) evictCachedOutputsFromChainIndex(moved, chain);

    const reduced = enabledEntries.some((entry) => resolutionOf(entry) < (entry.resolution ?? 1));

    let startIdx = 0;
    let pinnedPrefixCanvas: HTMLCanvasElement | null = null;
    if (isAnimating) cacheTicksRef.current.length = 0;
    else if (enabledEntries.length > 1 || enabledEntries[0]?.filter.cacheTick) {
      // A tick invalidates the damage and what follows, never an expensive prefix.
      const ticks = cacheTicksRef.current;
      for (const [index, entry] of chain.entries()) {
        if (!entry.enabled || !entry.filter.cacheTick) continue;
        const tick = entry.filter.cacheTick({
          ...entry.filter.options,
          _frameIndex: frameCountRef.current,
          _mediaTime: timing.mediaTime,
          _playbackTime: timing.playbackTime,
        });
        if (tick !== ticks[index] && cachedOutputsRef.current.has(entry.id))
          evictCachedOutputsFromChainIndex(index, chain);
        ticks[index] = tick;
      }
      for (let i = enabledEntries.length - 1; i >= 0; i--) {
        const cached = cachedOutputsRef.current.get(enabledEntries[i].id);
        // In the middle of an area or a branch it would not be known what lies below.
        if (cached && canStartBehind(enabledEntries, i)) {
          const resume = resumeBranch(
            enabledEntries,
            i,
            (id) => cachedOutputsRef.current.get(id) ?? null,
          );
          if (!resume) continue;
          enabledEntries = resume.steps;
          splitBase = resume.base;
          if (splitBase) pinCachedCanvas(splitBase);
          canvas = cached;
          pinnedPrefixCanvas = cached;
          pinCachedCanvas(cached);
          startIdx = i + 1;
          stepTimes.push(
            ...cachedStepTimes(enabledEntries.slice(0, startIdx), curState.stepTimes ?? []),
          );
          break;
        }
      }
    }
    let prefixReleased = false;
    const releasePinnedPrefix = () => {
      if (!pinnedPrefixCanvas || prefixReleased) return;
      prefixReleased = true;
      unpinCachedCanvas(pinnedPrefixCanvas);
      if (splitBase) unpinCachedCanvas(splitBase);
    };

    let preprocessingCanvas: HTMLCanvasElement | null = null;
    /** What areas and some branches start from, when earlier filters are not run again. */
    let source: HTMLCanvasElement | OffscreenCanvas | null =
      startIdx > 0 &&
      enabledEntries.slice(startIdx).some(({ area, branch }) => area || branch?.from === "source")
        ? input
        : null;
    if (splitBase) source = splitBase;
    else if ((startIdx === 0 || source) && curState.convertGrayscale) {
      const maybeGrayscale = grayscale.func(input, {
        _linearize: curState.linearize,
        _webglAcceleration: curState.webglAcceleration,
      });
      if (maybeGrayscale instanceof HTMLCanvasElement) {
        if (maybeGrayscale !== input) preprocessingCanvas = maybeGrayscale;
        if (source) source = maybeGrayscale;
        else canvas = maybeGrayscale;
      }
    }
    // A resumed suffix does not include the original source.
    const sourcePreview =
      startIdx === 0 ? stageSource(input, preprocessingCanvas, isAnimating) : null;
    let preprocessingReleased = false;
    const releasePreprocessingCanvas = (usedAsOutput = false) => {
      if (preprocessingReleased) return;
      preprocessingReleased = true;
      sourcePreview?.release();
      if (preprocessingCanvas && !usedAsOutput) releaseOrDeferCanvas(preprocessingCanvas);
    };

    const entriesToRun = enabledEntries.slice(startIdx);
    const time = videoTimeOf(curState);
    const useWorker = USE_WORKER && !workerUnavailable.current;

    // Keep full-size steps for reusable stills. A playing preview requests
    // a single frame at the largest visible size, on either renderer.
    const stepOutputs = !isAnimating;
    const sizes = takePreviewRequests();
    const commitPreviews = (
      outputs: Map<string, HTMLCanvasElement>,
      thumbnails: Map<string, HTMLCanvasElement>,
    ) => {
      if (stepOutputs) {
        clearThumbnails();
        commitCachedOutputs(outputs);
      } else {
        clearCachedOutputs();
        commitThumbnails(thumbnails);
      }
      sourcePreview?.commit();
    };
    const drawOnMain = async () => {
      const mainTemporalState = cloneLiveTemporalState();
      const result = await filterOnMainThread(canvas, enabledEntries, {
        startIdx,
        isAnimating,
        curState,
        timing,
        temporalState: mainTemporalState,
        previews: { retain: stepOutputs, sizes },
        expectedGeneration: processingGeneration,
        time,
        areas,
        source,
      });
      if (processingGeneration !== processingGenerationRef.current) {
        discardStagedOutputs(result.stagedThumbnails, canvas);
        discardStagedOutputs(result.stagedOutputs, canvas);
        if (!stepOutputs && result.canvas !== canvas && result.canvas instanceof HTMLCanvasElement)
          releaseOrDeferCanvas(result.canvas);
        releasePreprocessingCanvas();
        return;
      }
      commitPreviews(result.stagedOutputs, result.stagedThumbnails);
      commitLiveTemporalState(mainTemporalState);
      setUncachedOutput(
        result.canvas instanceof HTMLCanvasElement &&
          (result.canvas === preprocessingCanvas ||
            (!stepOutputs && result.canvas !== canvas && result.canvas !== source))
          ? result.canvas
          : null,
      );
      releasePreprocessingCanvas(result.canvas === preprocessingCanvas);
      stepTimes.push(...result.stepTimes);
      emitOutput(
        result.canvas,
        result.totalTime,
        stepTimes,
        sourceFrameToken,
        sourceTime,
        reduced,
        curState.chain,
        allLayers,
        frame,
      );
    };

    if (useWorker && entriesToRun.length > 0) {
      // Worker path — async, dispatches output when done
      workerRequestInFlightRef.current = true;
      const historyById = new Map<string, ReturnType<typeof getFilterHistory>>();
      let workerRequest: ReturnType<typeof workerRPC>;
      let transferKey = "",
        tryBitmap = false,
        transferStart = 0;
      try {
        const ctx = canvas.getContext("2d", { willReadFrequently: true }) as
          | CanvasRenderingContext2D
          | OffscreenCanvasRenderingContext2D
          | null;
        if (!ctx) throw new Error("Failed to initialize filter input canvas");

        const chainConfig = entriesToRun.map((e, index) => ({
          id: e.id,
          place: startIdx + index,
          ...(!stepOutputs && sizes.has(e.id) ? { previewSize: sizes.get(e.id)! } : {}),
          filterName: e.filter.name,
          displayName: e.displayName,
          options: serializeOptions(optionsNow(e, time)),
          resolution: resolutionOf(e),
          ...mixNow(e, time),
          ...tracksOf(e, areas),
        }));
        const sourceContext = source?.getContext("2d", { willReadFrequently: true }) as
          | CanvasRenderingContext2D
          | OffscreenCanvasRenderingContext2D
          | null
          | undefined;
        const sourceImage =
          source && sourceContext?.getImageData(0, 0, source.width, source.height);
        const sourceData = sourceImage?.data.buffer as ArrayBuffer | undefined;

        entriesToRun.forEach((entry, i) =>
          historyById.set(entry.id, getFilterHistory(entry.filter, chainConfig[i].options)),
        );
        const serializedPrevOutputs: Record<string, ArrayBuffer> = {};
        for (const entry of entriesToRun) {
          const prev = prevOutputMapRef.current.get(entry.id);
          if (prev && historyById.get(entry.id)?.prevOutput) {
            const copy = new Uint8ClampedArray(prev);
            serializedPrevOutputs[entry.id] = copy.buffer as ArrayBuffer;
          }
        }
        const serializedPrevInputs: Record<string, ArrayBuffer> = {};
        for (const entry of entriesToRun) {
          const prev = prevInputMapRef.current.get(entry.id);
          if (prev && historyById.get(entry.id)?.prevInput) {
            const copy = new Uint8ClampedArray(prev);
            serializedPrevInputs[entry.id] = copy.buffer as ArrayBuffer;
          }
        }
        const serializedEmaMaps: Record<string, ArrayBuffer> = {};
        for (const entry of entriesToRun) {
          const ema = emaMapRef.current.get(entry.id);
          if (ema && historyById.get(entry.id)?.ema) {
            const copy = new Float32Array(ema);
            serializedEmaMaps[entry.id] = copy.buffer as ArrayBuffer;
          }
        }

        const transfers: ArrayBuffer[] = [];
        if (sourceData) transfers.push(sourceData);
        for (const buf of Object.values(serializedPrevOutputs)) transfers.push(buf);
        for (const buf of Object.values(serializedPrevInputs)) transfers.push(buf);
        for (const buf of Object.values(serializedEmaMaps)) transfers.push(buf);

        const request = {
          progress: true,
          retry: !!failure.current,
          ...(sourceImage && sourceData
            ? {
                sourceData,
                sourceWidth: sourceImage.width,
                sourceHeight: sourceImage.height,
              }
            : {}),
          width: canvas.width,
          height: canvas.height,
          chain: chainConfig,
          ...timing,
          frameIndex: frameCountRef.current,
          isAnimating,
          hasVideoInput: !!curState.video,
          stepOutputs,
          shareFinalOutput: true,
          webgpu,
          linearize: curState.linearize,
          wasmAcceleration: curState.wasmAcceleration,
          webglAcceleration: curState.webglAcceleration,
          convertGrayscale: false,
          prevOutputs: serializedPrevOutputs,
          prevInputs: serializedPrevInputs,
          emaMaps: serializedEmaMaps,
          // Propagate degauss trigger to rgbStripe in the worker. -Infinity
          // (the "never degaussed" sentinel) doesn't survive structured-clone
          // cleanly — use a large negative sentinel instead so the worker
          // sees a finite number.
          degaussFrame: Number.isFinite(degaussFrameRef.current)
            ? degaussFrameRef.current
            : -2147483648,
        };
        if (
          isAnimating &&
          curState.video &&
          request.webgpu &&
          !source &&
          !transfers.length &&
          typeof createImageBitmap === "function" &&
          ![...historyById.values()].some((h) => h.prevInput || h.prevOutput || h.ema)
        ) {
          transferKey = videoTransfers.key(
            canvas.width,
            canvas.height,
            chainConfig,
            curState.linearize,
          );
          tryBitmap = videoTransfers.next(transferKey);
          transferStart = performance.now();
        }
        workerRequest = sendWorkerFrame(
          ctx,
          request,
          transfers,
          workerRPC,
          tryBitmap ? () => processingGeneration === processingGenerationRef.current : undefined,
        );
      } catch (error) {
        // Normalize every synchronous setup failure into the same contained
        // worker-fallback path. Attaching the chain below guarantees that
        // preprocessing and cached-prefix ownership always reach `finally`.
        workerRequest = Promise.reject(error);
      }
      workerRequest
        .then((result) => {
          if (processingGeneration !== processingGenerationRef.current) {
            result.bitmap?.close();
            releasePreprocessingCanvas();
            return;
          }
          workerRequestInFlightRef.current = false;
          workerHasAnsweredRef.current = true;
          // Skip staging obsolete stills. Keep first paint and at least every
          // other result so continuous scrubbing cannot starve the stage.
          if (
            !isAnimating &&
            editedDuringRunRef.current &&
            pendingFilterRef.current &&
            curState.outputImage &&
            !skippedEdit.current &&
            stateRef.current.inputCanvas
          ) {
            skippedEdit.current = true;
            releasePreprocessingCanvas();
            filteringRef.current = false;
            pendingFilterRef.current = false;
            filterImageAsyncRef.current?.(stateRef.current.inputCanvas);
            return;
          }
          skippedEdit.current = false;
          const stagedWorkerOutputs = new Map<string, HTMLCanvasElement>();
          const stagedThumbnails = new Map<string, HTMLCanvasElement>();
          const ownedWorkerCanvases = new Set<HTMLCanvasElement>();
          // The worker owns copies. Staging only replaces map entries and
          // never mutates existing pixels, unlike the main-thread fallback.
          const stagedWorkerTemporalState = {
            prevOutputMap: new Map(prevOutputMapRef.current),
            prevInputMap: new Map(prevInputMapRef.current),
            emaMap: new Map(emaMapRef.current),
            frameIndex: frameCountRef.current,
          };
          for (const [id, history] of historyById) {
            if (!history.prevOutput) stagedWorkerTemporalState.prevOutputMap.delete(id);
            if (!history.prevInput) stagedWorkerTemporalState.prevInputMap.delete(id);
            if (!history.ema) stagedWorkerTemporalState.emaMap.delete(id);
          }
          let outCanvas: HTMLCanvasElement;
          let finalCached = false;
          let transactionCommitted = false;
          try {
            outCanvas = takePooledCanvas(result.width, result.height) as HTMLCanvasElement;
            ownedWorkerCanvases.add(outCanvas);
            const outContext = outCanvas.getContext(
              "2d",
              result.bitmap ? {} : { willReadFrequently: true },
            );
            if (!outContext) throw new Error("Failed to initialize worker output canvas");
            if (result.bitmap) outContext.drawImage(result.bitmap, 0, 0);
            else
              outContext.putImageData(
                new ImageData(new Uint8ClampedArray(result.imageData), result.width, result.height),
                0,
                0,
              );
            if (transferKey) {
              videoTransfers.record(
                transferKey,
                tryBitmap,
                !!result.bitmapEligible,
                !!result.bitmap,
                performance.now() - transferStart,
              );
            }

            const stage = (
              entryId: string,
              payload: (typeof result.prevOutputs)[string],
              thumbnail = false,
            ) => {
              const { pixels, width, height } = getWorkerPrevOutputFrame(
                payload as WorkerPrevOutputPayload,
                result.width,
                result.height,
              );
              if (!thumbnail && historyById.get(entryId)?.prevOutput)
                stagedWorkerTemporalState.prevOutputMap.set(
                  entryId,
                  payload.worked ? new Uint8ClampedArray(payload.worked) : pixels,
                );

              if (!stepOutputs && !thumbnail) return;
              // The worker may return the very same buffer for the final
              // step. Reuse its canvas too, with the cache owning its release.
              if (
                !thumbnail &&
                !result.bitmap &&
                pixels.buffer === result.imageData &&
                width === result.width &&
                height === result.height
              ) {
                stagedWorkerOutputs.set(entryId, outCanvas);
                finalCached = true;
                return;
              }
              // A preview remains invisible until the complete worker response
              // validates. Never mutate a live cached canvas in place: fallback
              // must continue to see the last successfully committed preview.
              const stepCanvas = takePooledCanvas(width, height) as HTMLCanvasElement;
              ownedWorkerCanvases.add(stepCanvas);
              const stepContext = stepCanvas.getContext("2d", { willReadFrequently: true });
              if (!stepContext)
                throw new Error(`Failed to initialize worker preview canvas for ${entryId}`);
              stepContext.putImageData(new ImageData(pixels, width, height), 0, 0);
              (thumbnail ? stagedThumbnails : stagedWorkerOutputs).set(entryId, stepCanvas);
            };
            for (const [id, payload] of Object.entries(result.prevOutputs)) stage(id, payload);
            for (const [id, payload] of Object.entries(result.previews ?? {}))
              stage(id, payload, true);

            // Merge into a private temporal snapshot. A malformed buffer or a
            // bookkeeping exception must not affect fallback's starting state.
            for (const [entryId, buffer] of Object.entries(result.prevInputs ?? {})) {
              if (historyById.get(entryId)?.prevInput)
                stagedWorkerTemporalState.prevInputMap.set(entryId, new Uint8ClampedArray(buffer));
            }
            for (const [entryId, buffer] of Object.entries(result.emaMaps ?? {})) {
              if (historyById.get(entryId)?.ema)
                stagedWorkerTemporalState.emaMap.set(entryId, new Float32Array(buffer));
            }

            const workerStepTimes = [...stepTimes, ...result.stepTimes];
            const workerTotalTime = result.stepTimes.reduce((a, s) => a + s.ms, 0);
            // Run timing bookkeeping before publishing any staged state. Tests
            // and instrumentation may reject, in which case fallback must start
            // from the previous committed transaction.
            for (const step of result.stepTimes) {
              // A combined time cannot establish that one filter should be
              // excluded from future looks for the rest of the session.
              if (!step.groupSize) recordFilterStepMs(step.filterName ?? step.name, step.ms);
            }

            commitPreviews(stagedWorkerOutputs, stagedThumbnails);
            commitLiveTemporalState(stagedWorkerTemporalState);
            transactionCommitted = true;

            // Ownership of previews transfers to the cache and ownership of the
            // final canvas transfers to reducer state through emitOutput below.
            ownedWorkerCanvases.clear();
            setUncachedOutput(finalCached ? null : outCanvas);
            releasePreprocessingCanvas();
            emitOutput(
              outCanvas,
              workerTotalTime,
              workerStepTimes,
              sourceFrameToken,
              sourceTime,
              reduced,
              curState.chain,
              allLayers,
              frame,
            );
          } finally {
            result.bitmap?.close();
            if (!transactionCommitted) {
              stagedWorkerOutputs.clear();
              for (const owned of ownedWorkerCanvases) releaseOrDeferCanvas(owned);
              ownedWorkerCanvases.clear();
            }
          }
        })
        .catch(async (err) => {
          if (processingGeneration !== processingGenerationRef.current) {
            releasePreprocessingCanvas();
            return;
          }
          workerRequestInFlightRef.current = false;
          workerHasAnsweredRef.current = false;
          videoTransfers.reset();
          if (editedDuringRunRef.current) {
            // The setting that failed is gone, and here it could hold up the page.
            releasePreprocessingCanvas();
            const drawAgain = pendingFilterRef.current;
            filteringRef.current = false;
            pendingFilterRef.current = false;
            console.warn("Worker failed on a setting that has changed since:", err);
            if (drawAgain) filterImageAsyncRef.current?.(stateRef.current.inputCanvas);
            return;
          }
          if (err?.message?.startsWith("Custom shader:")) {
            releasePreprocessingCanvas();
            filteringRef.current = pendingFilterRef.current = false;
            failure.current = {
              input,
              step: "Custom shader",
              startup: false,
              blocked: err.message,
            };
            setFilterError(err.message);
            return;
          }
          const graphics = err?.message === "Graphics context interrupted";
          const prior = failure.current;
          if (err?.name === "WorkerFailure" || graphics || prior) {
            const step = entriesToRun[err?.step]?.displayName ?? prior?.step;
            const startup = err?.startup === true;
            if (prior?.startup && startup) {
              // Two workers failed before any filter ran. Avoid paying the
              // startup timeout again for every frame of the same video.
              workerUnavailable.current = true;
            } else {
              releasePreprocessingCanvas();
              filteringRef.current = false;
              pendingFilterRef.current = false;
              if (prior) {
                const message = graphics
                  ? "Graphics unavailable. Reload the page or turn off the affected filters."
                  : (step ?? "Filtering") +
                    " stopped responding. Change settings or turn off the filter.";
                prior.blocked = message;
                setFilterError(message);
              } else {
                failure.current = { input, step, startup };
                recovery.current = window.setTimeout(() => {
                  recovery.current = null;
                  if (processingGeneration === processingGenerationRef.current)
                    filterImageAsyncRef.current?.(stateRef.current.inputCanvas ?? input);
                }, 150);
              }
              return;
            }
          }
          console.error("Worker failed, falling back to main thread:", err);
          await drawOnMain();
        })
        .catch((fallbackError) => {
          releasePreprocessingCanvas();
          if (processingGeneration === processingGenerationRef.current) {
            const drawAgain = pendingFilterRef.current && editedDuringRunRef.current;
            filteringRef.current = false;
            pendingFilterRef.current = false;
            console.error("Main-thread worker fallback failed:", fallbackError);
            // It was the old setting that failed.
            if (drawAgain)
              pictureFrame(() => filterImageAsyncRef.current?.(stateRef.current.inputCanvas));
          }
        })
        .finally(releasePinnedPrefix);
    } else {
      // Main thread path — may await filters that return a Promise
      // (e.g. glitchblob's async Blob round-trip).
      void (async () => {
        try {
          await drawOnMain();
        } catch (error) {
          releasePreprocessingCanvas();
          if (processingGeneration === processingGenerationRef.current) {
            filteringRef.current = false;
            pendingFilterRef.current = false;
            if (!(error instanceof Error && error.message === "Graphics context interrupted"))
              console.error("Main-thread filter chain failed:", error);
          }
        } finally {
          releasePinnedPrefix();
        }
      })();
    }
  };
  filterImageAsyncRef.current = filterImageAsync;

  const triggerDegauss = (inputCanvas: HTMLCanvasElement | null) => {
    if (degaussAnimRef.current != null) return; // already running
    degaussFrameRef.current = frameCountRef.current;
    playDegaussSound();
    const DEGAUSS_FRAMES = 45;
    let frame = 0;
    const animate = () => {
      if (frame >= DEGAUSS_FRAMES || !inputCanvas) {
        degaussAnimRef.current = null;
        return;
      }
      filterImageAsync(inputCanvas);
      frame += 1;
      degaussAnimRef.current = pictureFrame(animate);
    };
    degaussAnimRef.current = pictureFrame(animate);
  };

  const triggerBurst = (inputCanvas: HTMLCanvasElement | null, frames: number, fps = 6) => {
    // A second press can extend a finite burst. Never add another loop
    // alongside a playing filter or keep rendering the previous source.
    if (animLoopRef.current != null) {
      if (burstRemaining.current !== null)
        burstRemaining.current = Math.max(burstRemaining.current, frames);
      return;
    }
    burstRemaining.current = frames;
    const interval = 1000 / fps;
    let lastTime = 0;
    const animate = (timestamp: number) => {
      if (!inputCanvas || burstRemaining.current === null || burstRemaining.current <= 0) {
        animLoopRef.current = null;
        burstRemaining.current = null;
        // Finish on the normal display phase, with the still cache restored.
        if (inputCanvas) filterImageAsyncRef.current?.(inputCanvas);
        return;
      }
      // A busy or recovering renderer drops the request. Keep that pulse
      // frame for the next tick, including a press during the first draw.
      if (timestamp - lastTime >= interval && !filteringRef.current && recovery.current === null) {
        lastTime = timestamp;
        burstRemaining.current--;
        filterImageAsyncRef.current?.(inputCanvas);
      }
      animLoopRef.current = pictureFrame(animate);
    };
    animLoopRef.current = pictureFrame(animate);
  };

  const startAnimLoop = (inputCanvas: HTMLCanvasElement | null, fps = 15) => {
    if (animLoopRef.current != null) return; // already running
    setAnimating(true);
    animParamsRef.current = { inputCanvas, fps };
    animLastTimeRef.current = 0;
    const animate = (timestamp: number) => {
      const params = animParamsRef.current;
      if (!params || !params.inputCanvas) {
        animLoopRef.current = null;
        setAnimating(false);
        return;
      }
      const curState = stateRef.current;
      const animSpeed = curState.selected?.filter?.options?.animSpeed;
      const curFps = typeof animSpeed === "number" ? animSpeed : params.fps;
      const interval = 1000 / curFps;
      if (timestamp - animLastTimeRef.current >= interval) {
        animLastTimeRef.current = timestamp;
        const filterFn = filterImageAsyncRef.current;
        if (filterFn) {
          filterFn(params.inputCanvas);
        }
      }
      animLoopRef.current = pictureFrame(animate);
    };
    animLoopRef.current = pictureFrame(animate);
  };

  const stopAnimLoop = () => {
    burstRemaining.current = null;
    if (animLoopRef.current != null) {
      cancelPictureFrame(animLoopRef.current);
      animLoopRef.current = null;
      // A last pass that keeps the picture after each step, for the next edit to start from.
      const { inputCanvas, realtimeFiltering } = stateRef.current;
      if (realtimeFiltering && inputCanvas) filterImageAsyncRef.current?.(inputCanvas);
    }
    setAnimating(false);
    animLoopAutoStartedRef.current = false;
  };

  const isAnimating = () => animLoopRef.current != null;

  // Called after any chain mutation. If the current animation loop was
  // started by `autoAnimate` and no filter in the chain still opts in,
  // stop the loop so we don't keep running the pipeline for no visible
  // reason. User-started loops (clicking Play on a filter) are left
  // alone so removing one filter doesn't kill an animation the user
  // explicitly started on another.
  const maybeStopAutoAnimLoop = (chain = stateRef.current.chain) => {
    if (!animLoopAutoStartedRef.current) return;
    const stillWantsAuto = chain.some((e) => e.enabled && e.filter?.autoAnimate);
    if (!stillWantsAuto) stopAnimLoop();
  };

  const renderFrameForExport = async (
    inputCanvas: HTMLCanvasElement | null,
    {
      sessionId,
      time = 0,
      mediaTime,
      video = null,
      withLayers = false,
      isOther = false,
    }: ExportFrameOptions,
  ) => {
    if (!inputCanvas) return null;
    // Exports run on the page, so never replay a suspected hang here.
    const issue = failure.current;
    if (issue?.blocked) throw new Error(issue.blocked);
    if (issue?.step)
      throw new Error("Waiting for " + issue.step + " to recover. Try again shortly.");

    let session = exportSessionsRef.current.get(sessionId);
    if (!session) {
      session = {
        prevOutputMap: new Map(),
        prevInputMap: new Map(),
        emaMap: new Map(),
        frameIndex: 0,
        outputCanvas: null,
      };
      exportSessionsRef.current.set(sessionId, session);
    }

    if (session.outputCanvas) {
      releasePooledCanvas(session.outputCanvas);
      session.outputCanvas = null;
    }

    const exportCanvas = document.createElement("canvas");
    exportCanvas.width = inputCanvas.width;
    exportCanvas.height = inputCanvas.height;
    const ownedInputs = new Set<HTMLCanvasElement>([exportCanvas]);
    let resultCanvas: HTMLCanvasElement | OffscreenCanvas | null = null;
    try {
      const exportCtx = exportCanvas.getContext("2d", { willReadFrequently: true });
      if (!exportCtx) return null;
      const {
        inputImage,
        layers: allLayers,
        animation,
        scalingAlgorithm,
        video: openVideo,
      } = stateRef.current;
      const layers = layersAt(allLayers, animation && frameAt(animation, time));
      // A frame of a video file comes without the video, but it is not a still.
      if (withLayers && !openVideo && inputImage && !isOther) {
        // The canvas of a still has its layers already, as they were at one moment.
        exportCtx.imageSmoothingEnabled = scalingAlgorithm === SCALING_ALGORITHM.AUTO;
        exportCtx.drawImage(inputImage, 0, 0, exportCanvas.width, exportCanvas.height);
      } else exportCtx.drawImage(inputCanvas, 0, 0);
      if (withLayers) drawLayers(exportCtx, onPicture(layers), { glint: glintAt(time) });

      let canvas = exportCanvas;
      const exportState = {
        ...stateRef.current,
        time,
        // Some filters settle on a still, and must not do so on the frames of a video.
        video: video ?? (isOther ? null : openVideo),
      };

      if (exportState.convertGrayscale) {
        const maybeGrayscale = grayscale.func(canvas, {
          _linearize: exportState.linearize,
          _webglAcceleration: exportState.webglAcceleration,
        });
        if (maybeGrayscale instanceof HTMLCanvasElement) {
          ownedInputs.add(maybeGrayscale);
          canvas = maybeGrayscale;
        }
      }

      const areas = areasOf(exportState.layers);
      const enabledEntries = runnableEntries(exportState.chain, areas);
      const result = await filterOnMainThread(canvas, enabledEntries, {
        isAnimating: true,
        curState: exportState,
        timing: { playbackTime: time, ...(mediaTime !== undefined && { mediaTime }) },
        temporalState: session,
        dispatchOverride: () => {},
        // It draws without the video itself, but at a place in it.
        time: videoTimeOf({ video: stateRef.current.video, time }),
        areas,
      });
      resultCanvas = result.canvas;
      session.frameIndex += 1;
      session.outputCanvas = result.canvas instanceof HTMLCanvasElement ? result.canvas : null;
      const top = withLayers ? onResult(layers) : [];
      if (top.length === 0) return result.canvas;
      // On a copy, as the next frame may start from this one.
      const finished = document.createElement("canvas");
      finished.width = result.canvas.width;
      finished.height = result.canvas.height;
      const finishedContext = finished.getContext("2d", { willReadFrequently: true });
      if (!finishedContext) return result.canvas;
      finishedContext.drawImage(result.canvas, 0, 0);
      drawLayers(finishedContext, top, { glint: glintAt(time) });
      return finished;
    } catch (error) {
      session.prevOutputMap.clear();
      session.prevInputMap.clear();
      session.emaMap.clear();
      session.frameIndex = 0;
      session.outputCanvas = null;
      exportSessionsRef.current.delete(sessionId);
      throw error;
    } finally {
      for (const owned of ownedInputs) {
        if (owned !== resultCanvas) releasePooledCanvas(owned);
      }
    }
  };

  const clearExportSession = (sessionId: string) => {
    const session = exportSessionsRef.current.get(sessionId);
    if (session?.outputCanvas) releasePooledCanvas(session.outputCanvas);
    exportSessionsRef.current.delete(sessionId);
  };

  const startAutoAnimation = (filter: FilterDefinition) => {
    // Continuous effects share a single animation loop.
    if (filter.autoAnimate && animLoopRef.current == null) {
      const canvas = stateRef.current.inputCanvas;
      if (canvas instanceof HTMLCanvasElement) {
        startAnimLoop(canvas, filter.autoAnimateFps ?? 20);
        animLoopAutoStartedRef.current = true;
      }
    }
  };

  const actions: FilterActions = {
    loadMediaAsync,
    loadVideoFromUrlAsync,
    loadLiveAsync,
    filterImageAsync,
    triggerDegauss,
    triggerCrtDegauss: (input, frames) => {
      const { chain, activeIndex, video, realtimeFiltering } = stateRef.current;
      const entry = chain[activeIndex];
      if (!input || !entry?.enabled || entry.filter.name !== "CRT Degauss") return;
      crtBursts.current.set(entry.id, { frames, mode: entry.filter.options?.triggerMode });
      if (!video || video.paused || !realtimeFiltering) triggerBurst(input, frames, 20);
    },
    triggerBurst,
    startAnimLoop,
    stopAnimLoop,
    isAnimating,
    renderFrameForExport,
    clearExportSession,
    cancelLoading: () => {
      mediaLoadGenerationRef.current += 1;
      pendingMediaLoadRejectRef.current?.(
        new DOMException("Media load was superseded", "AbortError"),
      );
    },
    loadImage: (
      image: CanvasImageSource,
      time?: number | null,
      video?: AnimatedVideoElement | null,
    ) => {
      resetProcessingState();
      dispatch({
        type: "LOAD_IMAGE",
        image: image as any,
        time: time || 0,
        frameToken: stateRef.current.inputFrameToken ?? 0,
        video: video || null,
        dispatch,
      });
    },
    selectFilter: (name, filter, start = {}) => {
      invalidateProcessingGeneration();
      stopAnimLoop();
      prevOutputMapRef.current.clear();
      prevInputMapRef.current.clear();
      emaMapRef.current.clear();
      clearMotionVectorsState();
      clearCachedOutputs();
      dispatch({ type: "SELECT_FILTER", name, filter, start });
      maybeStopAutoAnimLoop();
    },
    setConvertGrayscale: (value: boolean) => {
      invalidateProcessingGeneration();
      clearCachedOutputs();
      dispatch({ type: "SET_GRAYSCALE", value });
    },
    setLinearize: (value: boolean) => {
      invalidateProcessingGeneration();
      clearCachedOutputs();
      dispatch({ type: "SET_LINEARIZE", value });
    },
    setWasmAcceleration: (value: boolean) => {
      invalidateProcessingGeneration();
      clearCachedOutputs();
      writePreference("ditherer-wasm-accel", value ? "1" : "0");
      dispatch({ type: "SET_WASM_ACCELERATION", value });
    },
    setWebglAcceleration: (value: boolean) => {
      invalidateProcessingGeneration();
      clearCachedOutputs();
      writePreference("ditherer-webgl-accel", value ? "1" : "0");
      dispatch({ type: "SET_WEBGL_ACCELERATION", value });
    },
    setRandomCycleSeconds: (seconds: number | null) =>
      dispatch({ type: "SET_RANDOM_CYCLE_SECONDS", seconds }),
    setScale: (scale: number) => {
      invalidateProcessingGeneration();
      clearCachedOutputs();
      dispatch({ type: "SET_SCALE", scale });
    },
    setOutputScale: (scale: number) => {
      invalidateProcessingGeneration();
      clearCachedOutputs();
      dispatch({ type: "SET_OUTPUT_SCALE", scale });
    },
    setRealtimeFiltering: (enabled: boolean) => {
      invalidateProcessingGeneration();
      dispatch({ type: "SET_REAL_TIME_FILTERING", enabled });
    },
    setInputCanvas: (canvas: HTMLCanvasElement | null) => {
      invalidateProcessingGeneration();
      clearCachedOutputs();
      dispatch({ type: "SET_INPUT_CANVAS", canvas });
    },
    setInputVolume: (volume: number) => dispatch({ type: "SET_INPUT_VOLUME", volume }),
    setInputPlaybackRate: (rate: number) => dispatch({ type: "SET_INPUT_PLAYBACK_RATE", rate }),
    toggleVideo: () => {
      const video = stateRef.current.video as AnimatedVideoElement | null;
      if (!video) return;
      if (video.paused) {
        video.__manualPause = false;
        video.play();
      } else {
        video.__manualPause = true;
        video.pause();
      }
    },
    setScalingAlgorithm: (algorithm: string) => {
      invalidateProcessingGeneration();
      clearCachedOutputs();
      dispatch({ type: "SET_SCALING_ALGORITHM", algorithm });
    },
    setFilterOption: (optionName: string, value: FilterOptionValue, chainIndex?: number) => {
      supersedeRun();
      const ci = chainIndex ?? stateRef.current.activeIndex;
      evictCachedOutputsFromChainIndex(ci);
      clearMotionVectorsState();
      dispatch({
        type: "SET_FILTER_OPTION",
        optionName,
        value,
        ...(chainIndex !== undefined ? { chainIndex } : {}),
      });
    },
    setFilterPaletteOption: (optionName: string, value: FilterOptionValue, chainIndex?: number) => {
      supersedeRun();
      const ci = chainIndex ?? stateRef.current.activeIndex;
      evictCachedOutputsFromChainIndex(ci);
      clearMotionVectorsState();
      dispatch({
        type: "SET_FILTER_PALETTE_OPTION",
        optionName,
        value,
        ...(chainIndex !== undefined ? { chainIndex } : {}),
      });
    },
    addPaletteColor: (color: number[], chainIndex?: number) => {
      supersedeRun();
      const ci = chainIndex ?? stateRef.current.activeIndex;
      evictCachedOutputsFromChainIndex(ci);
      clearMotionVectorsState();
      dispatch({
        type: "ADD_PALETTE_COLOR",
        color,
        ...(chainIndex !== undefined ? { chainIndex } : {}),
      });
    },
    importState: (json: string, origin = "imported chain") => {
      const given = JSON.parse(json) as SerializedFilterState;
      const staying = filtersThatStay(stateRef.current, given);
      const deserialized = withFreeIds(given, staying);
      if (isShareStateV2(deserialized)) readLayerImages(deserialized.p);
      invalidateProcessingGeneration();
      prevOutputMapRef.current.clear();
      prevInputMapRef.current.clear();
      emaMapRef.current.clear();
      clearMotionVectorsState();
      clearCachedOutputs();
      dispatch({ type: "LOAD_STATE", data: deserialized, origin });
      if (staying.length === 0) restoreAudioVizFromShareState(deserialized);
      else
        setGlobalAudioVizModulation(
          "chain",
          mixBeside(deserialized, staying, getGlobalAudioVizModulation("chain")),
        );
    },
    saveCurrentColorPalette: (name: string, colors: number[][]) => {
      window.localStorage.setItem(
        `_palette_${name.replace(" ", "")}`,
        JSON.stringify({ type: PALETTE, name, colors }),
      );
      THEMES[name] = colors;
      dispatch({ type: "SAVE_CURRENT_COLOR_PALETTE", name });
    },
    deleteCurrentColorPalette: (name: string) => {
      window.localStorage.removeItem(`_palette_${name.replace(" ", "")}`);
      delete THEMES[name];
      dispatch({ type: "DELETE_CURRENT_COLOR_PALETTE", name });
    },
    // Chain actions
    chainAdd: (displayName: string, filter, start = {}) => {
      invalidateProcessingGeneration();
      const near = stateRef.current.chain.findIndex(
        ({ id }) => id === (start.beside ?? start.behind),
      );
      if (near >= 0) evictCachedOutputsFromChainIndex(near + 1);
      clearMotionVectorsState();
      dispatch({ type: "CHAIN_ADD", displayName, filter, start });
      startAutoAnimation(filter);
    },
    chainRemove: (id: string) => {
      invalidateProcessingGeneration();
      const chainIndex = stateRef.current.chain.findIndex((entry) => entry.id === id);
      evictCachedOutputsFromChainIndex(chainIndex);
      const nextChain = stateRef.current.chain.filter((entry) => entry.id !== id);
      prevOutputMapRef.current.delete(id);
      prevInputMapRef.current.delete(id);
      emaMapRef.current.delete(id);
      clearMotionVectorsState();
      dispatch({ type: "CHAIN_REMOVE", id });
      maybeStopAutoAnimLoop(nextChain);
    },
    chainReorder: (fromIndex: number, toIndex: number) => {
      invalidateProcessingGeneration();
      prevOutputMapRef.current.clear();
      prevInputMapRef.current.clear();
      emaMapRef.current.clear();
      evictCachedOutputsFromChainIndex(Math.min(fromIndex, toIndex));
      clearMotionVectorsState();
      dispatch({ type: "CHAIN_REORDER", fromIndex, toIndex });
    },
    chainSetActive: (index: number) => {
      dispatch({ type: "CHAIN_SET_ACTIVE", index });
    },
    chainToggle: (id: string) => {
      invalidateProcessingGeneration();
      const chainIndex = stateRef.current.chain.findIndex((entry) => entry.id === id);
      evictCachedOutputsFromChainIndex(chainIndex);
      const nextChain = stateRef.current.chain.map((entry) =>
        entry.id === id ? { ...entry, enabled: !entry.enabled } : entry,
      );
      dispatch({ type: "CHAIN_TOGGLE", id });
      maybeStopAutoAnimLoop(nextChain);
      const toggled = nextChain[chainIndex];
      if (toggled?.enabled) startAutoAnimation(toggled.filter);
    },
    chainSetResolution: (id: string, resolution: number | null) => {
      supersedeRun();
      evictCachedOutputsFromChainIndex(
        stateRef.current.chain.findIndex((entry) => entry.id === id),
      );
      dispatch({ type: "CHAIN_SET_RESOLUTION", id, resolution });
    },
    chainSetMix: (id: string, mix: FilterMix | null) => {
      supersedeRun();
      evictCachedOutputsFromChainIndex(
        stateRef.current.chain.findIndex((entry) => entry.id === id),
      );
      dispatch({ type: "CHAIN_SET_MIX", id, mix });
    },
    chainSetBranch: (id: string, change: BranchChange | null) => {
      supersedeRun();
      const { chain } = stateRef.current;
      const one = chain.find((entry) => entry.id === id);
      if (one) evictCachedOutputsFromChainIndex(chain.findIndex((entry) => sameTrack(entry, one)));
      dispatch({ type: "CHAIN_SET_BRANCH", id, change });
    },
    chainSetKeys: (id: string, keys: Keyframes | null) => {
      supersedeRun();
      evictCachedOutputsFromChainIndex(
        stateRef.current.chain.findIndex((entry) => entry.id === id),
      );
      dispatch({ type: "CHAIN_SET_KEYS", id, keys });
    },
    setAutoResolutions,
    chainReplace: (id: string, displayName: string, filter) => {
      invalidateProcessingGeneration();
      const chainIndex = stateRef.current.chain.findIndex((entry) => entry.id === id);
      evictCachedOutputsFromChainIndex(chainIndex);
      const nextChain = stateRef.current.chain.map((entry) =>
        entry.id === id ? { ...entry, displayName, filter } : entry,
      );
      prevOutputMapRef.current.delete(id);
      prevInputMapRef.current.delete(id);
      emaMapRef.current.delete(id);
      clearMotionVectorsState();
      dispatch({ type: "CHAIN_REPLACE", id, displayName, filter });
      // If the new filter is autoAnimate and no loop is running, start
      // one; otherwise maybe stop an auto-loop whose trigger is gone.
      if (filter?.autoAnimate && animLoopRef.current == null) {
        const canvas = stateRef.current.inputCanvas;
        if (canvas instanceof HTMLCanvasElement) {
          startAnimLoop(canvas, filter.autoAnimateFps ?? 20);
          animLoopAutoStartedRef.current = true;
        }
      } else {
        maybeStopAutoAnimLoop(nextChain);
      }
    },
    chainDuplicate: (id: string) => {
      invalidateProcessingGeneration();
      const chainIndex = stateRef.current.chain.findIndex((entry) => entry.id === id);
      if (chainIndex >= 0) evictCachedOutputsFromChainIndex(chainIndex + 1);
      clearMotionVectorsState();
      dispatch({ type: "CHAIN_DUPLICATE", id });
    },
    chainPaste: (entries, behind, place) => {
      invalidateProcessingGeneration();
      evictCachedOutputsFromChainIndex(
        Math.max(
          0,
          stateRef.current.chain.findIndex(({ id }) => id === behind),
        ),
      );
      clearMotionVectorsState();
      dispatch({ type: "CHAIN_PASTE", entries, behind, ...(place && { place }) });
      const animated = entries.find(({ enabled, filter }) => enabled && filter.autoAnimate);
      if (animated) startAutoAnimation(animated.filter);
    },
    chainPasteSettings: (id, from) => {
      invalidateProcessingGeneration();
      evictCachedOutputsFromChainIndex(
        stateRef.current.chain.findIndex((entry) => entry.id === id),
      );
      clearMotionVectorsState();
      dispatch({ type: "CHAIN_PASTE_SETTINGS", id, from });
    },
    setChainAudioModulation: (id: string, modulation: EntryAudioModulation | null) => {
      supersedeRun();
      const chainIndex = stateRef.current.chain.findIndex((entry) => entry.id === id);
      evictCachedOutputsFromChainIndex(chainIndex);
      clearMotionVectorsState();
      dispatch({ type: "SET_CHAIN_AUDIO_MODULATION", id, modulation });
    },
    copyChainToClipboard: () => {
      try {
        const { chain, activeIndex } = stateRef.current;
        const json = serializeStateJson(
          stateRef.current,
          false,
          false,
          false,
          chain[activeIndex]?.area,
        );
        navigator.clipboard.writeText(json);
      } catch (e) {
        console.warn("Failed to copy chain:", e);
      }
    },
    pasteChainFromClipboard: async () => {
      try {
        const text = await navigator.clipboard.readText();
        const given = JSON.parse(text) as SerializedFilterState;
        const data = withFreeIds(given, filtersThatStay(stateRef.current, given));
        invalidateProcessingGeneration();
        prevOutputMapRef.current.clear();
        prevInputMapRef.current.clear();
        emaMapRef.current.clear();
        clearMotionVectorsState();
        clearCachedOutputs();
        dispatch({ type: "LOAD_STATE", data, origin: "clipboard" });
        maybeStopAutoAnimLoop();
      } catch (e) {
        console.warn("Failed to paste chain:", e);
      }
    },
    getExportUrl: (filterState: FilterReducerState) => {
      const json = serializeStateJson(filterState);
      const hash = getShareHash(json, DEFAULT_SHARE_STATE_JSON);
      const search = getShareableTestMediaSearch(window.location.search);
      return `${window.location.origin}${getShareUrl(window.location.pathname, search, hash)}`;
    },
    exportState: (filterState, options) =>
      serializeStateJson(filterState, true, options?.forUndo, options?.withLayers, options?.area),
    setLayers: (layers, draft = false, area) => {
      const { layers: kept, layersDraft } = stateRef.current;
      // An area is laid over the result, so the picture and the other filters stay as they are.
      const samePicture = sameLayers(onPicture(layersDraft ?? kept), onPicture(layers));
      if (!samePicture) supersedeRun();
      dispatch({
        type: "SET_LAYERS",
        layers,
        draft,
        ...(area ? { area } : {}),
        ...(samePicture ? {} : { frameToken: ++videoFrameTokenRef.current }),
      });
    },
    setAnimation: (animation, layers, frame) => {
      supersedeRun();
      dispatch({
        type: "SET_ANIMATION",
        animation,
        layers,
        frame,
        frameToken: ++videoFrameTokenRef.current,
      });
    },
    showFrame: (frame, playing = false) =>
      dispatch({
        type: "SHOW_FRAME",
        frame,
        playing,
        frameToken: ++videoFrameTokenRef.current,
      }),
    setGlint: (glint) =>
      dispatch({ type: "SET_GLINT", glint, frameToken: ++videoFrameTokenRef.current }),
    getIntermediatePreview,
  };

  const calmState = Object.fromEntries(
    Object.entries(state).filter(([key]) => !(FRAME_KEYS as readonly string[]).includes(key)),
  ) as CalmFilterValue["state"];
  const calm = useSteady({
    state: useSteady(calmState),
    actions: useSteady(actions),
    filterList,
    grayscale,
    animating,
    filterError,
  });

  return (
    <FilterContext.Provider
      value={{ state, actions, filterList, grayscale, animating, filterError }}
    >
      <CalmFilterContext.Provider value={calm}>{children}</CalmFilterContext.Provider>
    </FilterContext.Provider>
  );
};
