import { useLanguage } from "@src/i18n";
import { writePreference } from "utils/preferences";
import { stampFrame } from "utils/videoTiming";
import { pictureFrame, cancelPictureFrame } from "utils/pictureFrames";
import { LiveSession } from "@src/live/session";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { SCALING_ALGORITHM } from "@gyng/ditherer-filters";

import Shell from "components/Shell";
import type { ShellApp } from "components/Shell/types";
import { useFilter } from "context/useFilter";
import { setAudioVizVideo } from "utils/audioVizBridge";
import { setCycleBeatChannel, getCurrentScreensaverCycleSeconds } from "utils/randomCycleBridge";
import { applyTheme, readStoredTheme, THEME_STORAGE_KEY } from "@src/ui/skin";
import { WebMCPAccess } from "@src/webmcp";
import { webGPUAcceleration } from "@src/ui/editorSettings";
import { useStayAwake } from "@src/pwa/attention";
import { TEST_IMAGE_OPTIONS, TEST_VIDEO_OPTIONS } from "./bundledMedia";
import { useAudioMapping } from "./useAudioMapping";
import { useHistory } from "./useHistory";
import { useOutputFullscreen } from "./useOutputFullscreen";
import { useSlideshow } from "./useSlideshow";
import { watchLongPress } from "@src/ui/longPress";
import { TooltipLayer } from "@src/ui/Tooltip";
import { withViewTransition } from "@src/ui/viewTransition";
import { useAdaptiveQuality } from "./useAdaptiveQuality";
import useSlowFrameWarning from "./useSlowFrameWarning";
import { projectResult } from "./projectResult";
import { useAutosave } from "./useAutosave";
import { type Opening, useSourceMedia, type SourceMedia } from "./useSourceMedia";
import { useVideoTransport } from "./useVideoTransport";

import { GLINTS, glintAt } from "utils/bling";
import { listProjects, picturesOf } from "utils/drawings";
import { frameNow, layersAt } from "utils/frames";
import { useSteady } from "@src/hooks/useSteady";
import {
  areasOf,
  drawLayers,
  layersMove,
  onPicture,
  onResult,
  sameLayers,
  type Layer,
} from "utils/layers";
import { useFramePlayer } from "./useFramePlayer";
import { useSoundOnStill } from "./useSoundOnStill";
import { useGlint } from "./useGlint";

type PreviousCanvasProps = {
  pausedFrame?: number | undefined;
  inputImage?: CanvasImageSource | null;
  outputImage?: CanvasImageSource | null;
  scale?: number;
  time?: number | null;
  layers?: Layer[];
  scalingAlgorithm?: string;
  glint?: number;
};

const App = () => {
  useLanguage();
  const { state, actions, filterList, filterError } = useFilter();
  const webgpu = webGPUAcceleration.use();

  const [theme, setTheme] = useState(readStoredTheme);

  const changeTheme = useCallback((nextTheme: string) => {
    writePreference(THEME_STORAGE_KEY, nextTheme);
    withViewTransition(
      () => {
        applyTheme(nextTheme);
        setTheme(nextTheme);
      },
      { kind: "page" },
    );
  }, []);

  const [filtering, setFiltering] = useState(false);

  const [showSaveAs, setShowSaveAs] = useState(false);

  const [comparisonEnabled, setComparisonEnabled] = useState(false);
  const [showsOriginal, setShowsOriginal] = useState(false);

  const slowFrameWarning = useSlowFrameWarning(state.frameTime);

  const {
    videoPaused,
    seekDraftTime,
    seekVideo,
    scrubbing,
    scrubVideo,
    stepVideoFrame,
    marks,
    setMarks,
  } = useVideoTransport(state);

  const [holds, setHolds] = useState(0);
  const adaptive = useAdaptiveQuality(
    state,
    actions.setAutoResolutions,
    (!state.video || !videoPaused) && !scrubbing && !showSaveAs && holds === 0,
  );
  const adaptiveRef = useRef(adaptive);
  adaptiveRef.current = adaptive;
  /** Waits for a result at full quality, and keeps it there until the returned call. */
  const holdQuality = useCallback(async (signal?: AbortSignal) => {
    setHolds((count) => count + 1);
    const deadline = performance.now() + 5000;
    const nextFrame = () => new Promise((resolve) => setTimeout(resolve, 30));
    do await nextFrame();
    while (!signal?.aborted && adaptiveRef.current.reduced && performance.now() < deadline);
    return () => setHolds((count) => count - 1);
  }, []);

  const [comparisonPosition, setComparisonPosition] = useState(50);

  const [menuOpen, setMenuOpen] = useState(false);

  const [access] = useState(() => new WebMCPAccess());
  const webMCPStatus = useSyncExternalStore(access.subscribe, access.read);

  const actionsRef = useRef(actions);
  actionsRef.current = actions;

  const sourceFileInputRef = useRef<HTMLInputElement | null>(null);

  const inputCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const outputCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const comparisonCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Ref callbacks run synchronously when the DOM node is attached, before any
  // effect or render-driven getContext call. willReadFrequently is a sticky
  // flag set on the very first getContext call per canvas, so claim the
  // context here to guarantee filterOnMainThread's downstream getImageData
  // reads don't pay a GPU readback cost.
  const bindReadbackCanvasRef =
    (ref: { current: HTMLCanvasElement | null }) => (el: HTMLCanvasElement | null) => {
      ref.current = el;
      if (el) el.getContext("2d", { willReadFrequently: true });
    };

  const inputCanvasRefCb = bindReadbackCanvasRef(inputCanvasRef);

  const outputCanvasRefCb = bindReadbackCanvasRef(outputCanvasRef);

  const latestRef = useRef({ state, actions, filterList, filterError });

  latestRef.current = { state, actions, filterList, filterError };
  const [live] = useState(
    () =>
      new LiveSession(
        () => {
          const current = latestRef.current.state;
          return {
            canvas: current.outputImage ? outputCanvasRef.current : null,
            source: current.video ?? current.inputImage,
            steps: current.stepTimes,
            input: current.inputImage ? inputCanvasRef.current : null,
            chain: current.chain,
            time: current.time,
            layers: layersAt(current.layers, frameNow(current)),
          };
        },
        undefined,
        () => autosaveRef.current.projectNow(false),
      ),
  );
  const showing = useSyncExternalStore(live.subscribe, live.active);
  useEffect(live.connect, [live]);

  const waitForWebMCPMediaReady = useCallback(
    (
      previousState: Pick<typeof state, "inputImage" | "outputImage" | "video">,
      signal?: AbortSignal,
    ) =>
      new Promise<void>((resolve, reject) => {
        const deadline = performance.now() + 10_000;
        let filterRequested = false;
        // A slow chain is always a few frames behind, so any result from here on will do.
        let started: { output: unknown; frameToken: number } | null = null;
        const check = () => {
          const { state: current } = latestRef.current;
          if (signal?.aborted) return resolve();
          const inputReady =
            Boolean(current.inputImage) &&
            current.inputImage !== previousState.inputImage &&
            // Every frame is a new image, so one of the old video says nothing.
            (current.video !== previousState.video || !current.video);
          const inputCanvasReady =
            inputReady &&
            Boolean(inputCanvasRef.current) &&
            inputCanvasRef.current?.width ===
              Math.max(1, Math.floor((current.inputImage?.width || 0) * current.scale)) &&
            inputCanvasRef.current?.height ===
              Math.max(1, Math.floor((current.inputImage?.height || 0) * current.scale));
          const outputReady =
            Boolean(current.outputImage) &&
            current.outputImage !== previousState.outputImage &&
            (current.outputFrameToken === current.inputFrameToken ||
              (started !== null &&
                current.outputImage !== started.output &&
                current.outputFrameToken >= started.frameToken &&
                current.outputFrameToken <= current.inputFrameToken));
          if (inputReady && !started)
            started = { output: current.outputImage, frameToken: current.inputFrameToken };
          if (inputCanvasReady && outputReady) {
            pictureFrame(() => resolve());
            return;
          }
          if (performance.now() >= deadline) {
            const diagnostic = {
              inputFrameToken: current.inputFrameToken,
              outputFrameToken: current.outputFrameToken,
              inputSize: current.inputImage
                ? [current.inputImage.width, current.inputImage.height]
                : null,
              outputSize: current.outputImage
                ? [current.outputImage.width, current.outputImage.height]
                : null,
            };
            console.error("[webmcp] Media output readiness timed out", diagnostic);
            reject(
              new Error(
                `Media loaded, but the filtered output did not become ready: ${JSON.stringify(diagnostic)}`,
              ),
            );
            return;
          }
          if (inputCanvasReady && !filterRequested) {
            filterRequested = true;
            latestRef.current.actions.filterImageAsync(inputCanvasRef.current);
          }
          pictureFrame(check);
        };
        pictureFrame(check);
      }),
    [],
  );

  const fullscreen = useOutputFullscreen();
  const {
    canUndo,
    canRedo,
    restoreHistory,
    goTo,
    readSteps,
    historyVersion,
    mixFollowsChainRef,
    restoredRef,
    forgetLayers,
    forgetHistory,
    notePicture,
  } = useHistory(state, actionsRef);

  // Apply saved theme on mount
  useEffect(() => {
    applyTheme(theme);
  }, []);

  const waitForResult = useCallback(
    (previous: typeof state, signal?: AbortSignal) =>
      new Promise<boolean>((resolve) => {
        const started = performance.now();
        let asked = false;
        const check = () => {
          const { state: current } = latestRef.current;
          if (signal?.aborted) return resolve(false);
          const framed =
            current.frame !== previous.frame || current.animation !== previous.animation;
          const drawn = framed || current.layers !== previous.layers;
          const changed = drawn || current.chain !== previous.chain;
          const isShown =
            current.outputChain === current.chain &&
            (!drawn ||
              (current.outputLayers === current.layers &&
                current.outputFrame === frameNow(current)));
          if (changed && isShown) {
            pictureFrame(() => resolve(true));
            return;
          }
          const waited = performance.now() - started;
          // Undo can leave everything as it was.
          if (waited > (changed ? 15_000 : 1000)) return resolve(!changed);
          if (changed && !asked) {
            asked = true;
            latestRef.current.actions.filterImageAsync(inputCanvasRef.current);
          }
          setTimeout(check, 16);
        };
        setTimeout(check, 16);
      }),
    [],
  );

  // Keep registration and the device preference independent of panel lifetimes.
  // Tool handlers read latest app state/actions via refs.
  useEffect(() => {
    return access.connect({
      live,
      getState: () => latestRef.current.state,
      getActions: () => latestRef.current.actions,
      getFilterList: () => latestRef.current.filterList,
      getOutputCanvas: () => {
        if (latestRef.current.filterError) throw new Error(latestRef.current.filterError);
        return outputCanvasRef.current;
      },
      getSource: () =>
        latestRef.current.state.layers.length > 0
          ? inputCanvasRef.current
          : (latestRef.current.state.inputImage as CanvasImageSource | null),
      waitForResult,
      newCanvas: (size) => mediaRef.current?.newCanvas(size),
      openFile: async (file, volume, playbackRate, signal) =>
        mediaRef.current?.openForAgent(file, volume, playbackRate, signal),
      undo: () => restoreHistory(-1),
      mapGamut: async (check, keepHue) => {
        if (!mediaRef.current) throw new Error("The picture is unavailable.");
        return mediaRef.current.mapGamut(check, keepHue);
      },
      replacePicture: (picture, layers) => mediaRef.current?.replacePicture(picture, layers),
      projects: {
        current: async () => {
          const { projectNow } = autosaveRef.current;
          return projectNow();
        },
        list: async () => {
          const kept = (await listProjects()).filter(({ title }) => title);
          return Promise.all(
            kept.map(async ({ key, title, pictures }) => ({
              name: title!,
              pictures,
              first: (await picturesOf(key))[0].id,
            })),
          );
        },
        save: async (name) => (await autosaveRef.current.saveProject(name)) !== "failed",
        open: async (id, signal) => (await autosaveRef.current.open(id, signal)) === true,
        close: () => autosaveRef.current.closeProject(),
      },
      holdQuality,
      waitForMediaReady: waitForWebMCPMediaReady,
    });
  }, [access, live, waitForWebMCPMediaReady, waitForResult, holdQuality, restoreHistory]);

  // Register input canvas with state
  useEffect(() => {
    if (inputCanvasRef.current) {
      actions.setInputCanvas(inputCanvasRef.current);
    }
  }, []);

  // Draw to canvas when input/output changes.
  const prevPropsRef = useRef<PreviousCanvasProps>({});
  // The final pause event can repeat the last playback timestamp. Draw
  // its pixels and run a still pass so newly opened previews have a cache.
  const pausedFrame = state.video && videoPaused ? state.inputFrameToken : undefined;
  const layers = layersAt(state.layersDraft ?? state.layers, frameNow(state));
  const glitters = layersMove(layers);
  const glint = glitters ? (glintAt(state.time ?? 0) + state.glint) % GLINTS : 0;
  useGlint({ state, actions, moves: glitters });
  useFramePlayer(state, actions);
  useSoundOnStill(state, actions);
  useEffect(() => watchLongPress(), []);

  // Before the next frame, which may filter the canvas. A pass over the old
  // pixels would leave its first steps in the cache for the new image.
  useLayoutEffect(() => {
    const prev = prevPropsRef.current;

    const drawToCanvas = (
      canvas: HTMLCanvasElement,
      image: CanvasImageSource & { width: number; height: number },
      scale: number,
      layers?: Layer[],
    ) => {
      const finalWidth = Math.max(1, image.width * scale);
      const finalHeight = Math.max(1, image.height * scale);
      canvas.width = finalWidth;
      canvas.height = finalHeight;
      // willReadFrequently on first access — this canvas (the React-mounted
      // input/output <canvas>) is repeatedly sampled by filterOnMainThread
      // via getImageData, and the flag is sticky from the first getContext call.
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (ctx) {
        ctx.imageSmoothingEnabled = state.scalingAlgorithm === SCALING_ALGORITHM.AUTO;
        ctx.drawImage(image, 0, 0, finalWidth, finalHeight);
        if (layers) drawLayers(ctx, layers, { changing: state.layersDraft !== null, glint });
      }
    };

    const newInput = state.inputImage !== prev.inputImage;
    const newScale = state.scale !== prev.scale;
    const newTime =
      state.time !== prev.time || (pausedFrame !== undefined && pausedFrame !== prev.pausedFrame);
    const newLayers = layers !== prev.layers;
    const newScaling = state.scalingAlgorithm !== prev.scalingAlgorithm;

    if (
      inputCanvasRef.current &&
      state.inputImage &&
      (newTime || newInput || newScale || newLayers || newScaling || glint !== prev.glint)
    ) {
      drawToCanvas(inputCanvasRef.current, state.inputImage, state.scale, onPicture(layers));
      stampFrame(inputCanvasRef.current, state.inputImage);
    }

    // With every filter off, the result is the input canvas itself, which was just drawn anew.
    const top = onResult(layers);
    const newOutput =
      state.outputImage !== prev.outputImage ||
      state.outputImage === inputCanvasRef.current ||
      !sameLayers(top, onResult(prev.layers ?? [])) ||
      (top.length > 0 && glint !== prev.glint);
    if (outputCanvasRef.current && state.outputImage && newOutput) {
      drawToCanvas(outputCanvasRef.current, state.outputImage, state.outputScale, top);
      if (live.output) live.frame();
    }

    if (comparisonCanvasRef.current && inputCanvasRef.current) {
      const comparison = comparisonCanvasRef.current;
      const output = outputCanvasRef.current;
      comparison.width = output?.width || inputCanvasRef.current.width;
      comparison.height = output?.height || inputCanvasRef.current.height;
      const comparisonContext = comparison.getContext("2d");
      if (comparisonContext) {
        comparisonContext.imageSmoothingEnabled =
          state.scalingAlgorithm !== SCALING_ALGORITHM.PIXELATED;
        comparisonContext.clearRect(0, 0, comparison.width, comparison.height);
        comparisonContext.drawImage(
          inputCanvasRef.current,
          0,
          0,
          comparison.width,
          comparison.height,
        );
      }
    }

    prevPropsRef.current = {
      pausedFrame,
      inputImage: state.inputImage,
      outputImage: state.outputImage,
      scale: state.scale,
      time: state.time,
      layers,
      scalingAlgorithm: state.scalingAlgorithm,
      glint,
    };
  }, [
    layers,
    glint,
    comparisonEnabled,
    showsOriginal,
    state.inputImage,
    state.outputImage,
    state.scale,
    state.outputScale,
    state.time,
    pausedFrame,
    state.scalingAlgorithm,
  ]);

  // A render can precede the layout effect that updates the mounted canvases.
  const committed = useRef({ state, filterError });
  useLayoutEffect(() => {
    committed.current = { state, filterError };
  }, [state, filterError]);

  // Auto-filter when settings change and realtimeFiltering is on
  useEffect(() => {
    if (!state.realtimeFiltering || !inputCanvasRef.current || !state.inputImage) return;
    pictureFrame(() => {
      actions.filterImageAsync(inputCanvasRef.current);
    });
  }, [
    layers,
    state.glint,
    state.chain,
    state.linearize,
    state.wasmAcceleration,
    state.webglAcceleration,
    webgpu,
    state.convertGrayscale,
    state.realtimeFiltering,
    state.inputImage,
    state.scale,
    state.outputScale,
    state.scalingAlgorithm,
    state.time,
    pausedFrame,
  ]);

  useEffect(() => {
    setAudioVizVideo(state.video);
  }, [state.video]);

  // Each needs the other: one opens the files, and one knows which was open.
  const mediaRef = useRef<SourceMedia | null>(null);
  // Here, so that both have it in the same render as the picture.
  const [filename, setFilename] = useState<string | null>(null);
  const slideshowRunsRef = useRef(false);
  const pausedRef = useRef(false);
  const openingRef = useRef<Opening>({ turn: 0, busy: 0 });
  const autosave = useAutosave({
    state,
    actionsRef,
    outputCanvasRef,
    filename,
    openFile: useCallback(
      async (file: File, href: string, signal?: AbortSignal) =>
        mediaRef.current?.reopenFile(file, href, signal),
      [],
    ),
    forgetHistory,
    forgetLayers,
    pausedRef,
    slideshowRunsRef,
    openingRef,
  });
  const autosaveRef = useRef(autosave);
  autosaveRef.current = autosave;
  const media = useSourceMedia({
    state,
    actions,
    latestRef,
    inputCanvasRef,
    outputCanvasRef,
    holdQuality,
    notePicture,
    forgetLayers,
    restoreAtStart: autosave.restoreAtStart,
    startAnother: autosave.startAnother,
    joins: autosave.joins,
    addPictures: autosave.addPictures,
    openingRef,
    inputFilename: filename,
    setInputFilename: setFilename,
  });
  mediaRef.current = media;
  const audio = useAudioMapping({
    live,
    state,
    actions,
    actionsRef,
    mixFollowsChainRef,
    restoredRef,
  });
  const slideshow = useSlideshow({
    state,
    actions,
    latestRef,
    media,
    audio,
    fullscreen,
    openingRef,
  });

  const { chainAudioBpmSwapEnabled } = audio;
  const { screensaverActive, screensaverBpmSwapEnabled } = slideshow;
  slideshowRunsRef.current = screensaverActive;
  // Until the picture from before is back as well.
  pausedRef.current = screensaverActive || slideshow.isPuttingBack;
  useStayAwake(screensaverActive || showing);
  useEffect(() => {
    // The slideshow keeps its own time, so it goes first while its switch is on.
    if (screensaverBpmSwapEnabled && getCurrentScreensaverCycleSeconds()) {
      setCycleBeatChannel("screensaver");
    } else {
      setCycleBeatChannel(chainAudioBpmSwapEnabled ? "chain" : null);
    }
    return () => setCycleBeatChannel(null);
  }, [chainAudioBpmSwapEnabled, screensaverActive, screensaverBpmSwapEnabled]);

  const fitInputTo = useCallback(
    (available: { width: number; height: number }) => {
      if (!state.inputImage) return;
      const fitScale = Math.min(
        available.width / state.inputImage.width,
        available.height / state.inputImage.height,
      );
      const clampedScale = Math.max(0.05, Math.min(16, fitScale));
      actions.setScale(Math.round(clampedScale * 100) / 100);
    },
    [actions, state.inputImage],
  );

  const areas = useSteady(Object.fromEntries(areasOf(state.layers)));
  // A new object whenever something that changes the result does.
  const renderInputs = useMemo(
    () => ({}),
    [
      areas,
      state.chain,
      state.convertGrayscale,
      state.linearize,
      state.wasmAcceleration,
      state.webglAcceleration,
      webgpu,
    ],
  );
  const [appliedInputs, setAppliedInputs] = useState(renderInputs);
  useEffect(() => {
    if (state.realtimeFiltering) setAppliedInputs(renderInputs);
  }, [renderInputs, state.realtimeFiltering]);

  const autoReduces = Object.keys(adaptive.resolutions).length > 0;
  // Nothing else may replace a reduced result on a paused video.
  useEffect(() => {
    if (!state.outputReduced || autoReduces) return;
    setAppliedInputs(renderInputs);
    const frame = pictureFrame(() => {
      actions.filterImageAsync(inputCanvasRef.current);
    });
    return () => cancelPictureFrame(frame);
  }, [autoReduces, state.outputReduced, state.realtimeFiltering]);

  const applyChain = useCallback(() => {
    setFiltering(true);
    document.body.style.cursor = "wait";
    pictureFrame(() => {
      actions.filterImageAsync(inputCanvasRef.current);
      setFiltering(false);
      document.body.style.cursor = "";
    });
  }, [actions]);

  const toggleMute = () => {
    const volume = state.videoVolume > 0 ? 0 : 1;
    actions.setInputVolume(volume);
    writePreference("ditherer-mute", volume === 0 ? "1" : "0");
  };

  const snapshotPNG = () =>
    new Promise<Blob>((resolve, reject) => {
      const output = outputCanvasRef.current;
      if (!output?.width || !output.height) throw new Error("No picture");
      output.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("No picture"))),
        "image/png",
      );
    });
  const resultImage = async () => {
    const release = await holdQuality();
    try {
      if (latestRef.current.filterError) throw new Error(latestRef.current.filterError);
      return await snapshotPNG();
    } finally {
      release();
    }
  };

  const shellApp: ShellApp = {
    live,
    theme,
    changeTheme,
    webMCPStatus,
    setWebMCP: access.setEnabled,
    slowFrames: slowFrameWarning,
    adaptive,
    media: {
      filename: media.inputFilename,
      loading: media.inputLoadingLabel,
      error: media.inputLoadError,
      dismissError: () => media.setInputLoadError(null),
      fileInputRef: sourceFileInputRef,
      loadFile: media.loadUserFile,
      newCanvas: media.newCanvas,
      replacePicture: media.replacePicture,
      mapGamut: (keepHue) => media.mapGamut(undefined, keepHue),
      drawings: autosave,
      images: TEST_IMAGE_OPTIONS,
      videos: TEST_VIDEO_OPTIONS,
      loadImage: media.loadTestImageFromSrc,
      loadVideo: (src) => void media.loadTestVideoFromSrc(src),
      randomImage: media.loadRandomTestImage,
      randomVideo: () => void media.loadRandomTestVideo(),
      keepWidth: media.preserveInputWidthOnNewMedia,
      setKeepWidth: media.setPreserveInputWidthOnNewMedia,
      copyOutputToInput: () => void media.copyOutputToInput(),
      captureLive: () => void media.captureLive(),
      stopLive: media.stopLive,
      camera: media.camera,
      startCamera: () => void media.startCamera(),
      switchCamera: () => void media.switchCamera(),
      mirrorCamera: media.mirrorCamera,
      fitInput: fitInputTo,
    },
    video: {
      paused: videoPaused,
      toggle: actions.toggleVideo,
      draftTime: seekDraftTime,
      seek: seekVideo,
      scrubbing,
      scrub: scrubVideo,
      step: stepVideoFrame,
      toggleMute,
      marks,
      setMarks,
    },
    history: {
      canUndo,
      canRedo,
      undo: () => restoreHistory(-1),
      redo: () => restoreHistory(1),
      goTo,
      read: readSteps,
      version: historyVersion,
    },
    canvas: {
      input: inputCanvasRefCb,
      output: outputCanvasRefCb,
      comparison: comparisonCanvasRef,
      outputRef: outputCanvasRef,
      frame: fullscreen.outputWindowRef,
      fullscreen: fullscreen.outputFullscreen,
      fullscreenMode: fullscreen.outputFullscreenMode,
      cursorHidden: fullscreen.outputFullscreen && fullscreen.fullscreenCursorHidden,
      fullscreenRefusals: fullscreen.fullscreenRefusals,
      enterFullscreen: (mode) => void fullscreen.toggleOutputFullscreen(mode),
      overlay: slideshow.screensaverOverlay,
    },
    compare: {
      enabled: comparisonEnabled,
      setEnabled: setComparisonEnabled,
      position: comparisonPosition,
      setPosition: setComparisonPosition,
      original: showsOriginal,
      setOriginal: setShowsOriginal,
    },
    apply: () => {
      setAppliedInputs(renderInputs);
      applyChain();
    },
    needsApply:
      !state.realtimeFiltering &&
      Boolean(state.inputImage) &&
      (renderInputs !== appliedInputs || state.inputFrameToken !== state.outputFrameToken),
    applying: filtering,
    shareUrl: () => actions.getExportUrl(state),
    exporting: {
      open: showSaveAs,
      show: () => {
        if (!latestRef.current.filterError) setShowSaveAs(true);
      },
      close: () => setShowSaveAs(false),
      image: resultImage,
      imageAfter: async (open, cancelled) => {
        const before = committed.current.state;
        const opened = await open();
        if (opened === null || cancelled()) return null;
        if (!opened) throw new Error("Could not open the saved picture");
        const turn = openingRef.current.turn;
        const interrupted = () => cancelled() || turn !== openingRef.current.turn;
        const release = await holdQuality();
        try {
          const blob = await projectResult(
            before,
            () => ({ ...committed.current, input: inputCanvasRef.current }),
            (input) => actionsRef.current.filterImageAsync(input),
            snapshotPNG,
            interrupted,
          );
          return interrupted() ? null : blob;
        } finally {
          release();
        }
      },
      hold: holdQuality,
      // Given at once and filled in later, as Safari only allows it right after a click.
      copyImage: async () =>
        navigator.clipboard.write([new ClipboardItem({ "image/png": resultImage() })]),
    },
    menu: { open: menuOpen, setOpen: setMenuOpen },
    audio: audio.shell,
    slideshow: slideshow.shell,
  };

  return (
    <>
      <Shell app={shellApp} />
      <TooltipLayer />
    </>
  );
};

export default App;
