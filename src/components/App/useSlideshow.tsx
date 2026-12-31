import { t } from "@src/i18n";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { SCALING_ALGORITHM } from "@gyng/ditherer-filters";
import {
  AudioMixer,
  buildAudioConnectionDraft,
  buildNormalizedMetricsDraft,
  type AutoVizMode,
} from "components/App/AudioMixer";
import { SlideshowDetails } from "components/App/SlideshowDetails";
import { getScaleForMaxWidth } from "context/autoScale";
import type { ShellApp } from "components/Shell/types";
import type { FilterActions, FilterState } from "context/filterContextValue";
import { createReadableVideo } from "utils/decodeMedia";
import { buildAutoVizConnections } from "utils/autoViz";
import type { AudioVizConnection, AudioVizMetric } from "utils/audioVizBridge";
import {
  getAudioVizSnapshot,
  getSignalSnapshot,
  getGlobalAudioVizModulation,
  setActiveAudioVizChannel,
  setGlobalAudioVizModulation,
  nextBeat,
  subscribeAudioViz,
  updateAudioVizChannel,
} from "utils/audioVizBridge";
import {
  dispatchScreensaverCycleSeconds,
  getCurrentScreensaverCycleSeconds,
  notifyScreensaverVideoSwap,
  resetScreensaverSwapMarkers,
} from "utils/randomCycleBridge";
import { parseSharedTestMedia, type SharedTestMedia } from "utils/testMediaShare";
import {
  cloneImageToCanvas,
  isBundledTestVideoSource,
  syncSharedTestMediaUrl,
  testAssetUrl,
} from "./bundledMedia";
import { buildGlobalModulation, type AudioMapping } from "./useAudioMapping";
import type { useOutputFullscreen } from "./useOutputFullscreen";
import type { OpenCamera, Opening, SourceMedia } from "./useSourceMedia";

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

const DEFAULT_SCREENSAVER_MAX_VIDEO_WIDTH = 250;

type ScreensaverMediaRestore = {
  filename: string | null;
  sharedMedia: SharedTestMedia | null;
  wasRandomTestVideo: boolean;
} & (
  | { kind: "image"; image: HTMLCanvasElement }
  | {
      kind: "live";
      stream: MediaStream;
      still: HTMLCanvasElement;
      camera: OpenCamera | null;
    }
  | {
      kind: "video";
      source: string | File;
      time: number;
      paused: boolean;
      volume: number;
      playbackRate: number;
    }
);

type ScreensaverRestore = {
  fullscreenMode: "contain" | "cover";
  scale: number;
  scalingAlgorithm: string;
  media: Promise<ScreensaverMediaRestore | null>;
};

type SlideshowInputs = {
  state: FilterState;
  actions: FilterActions;
  /** The state as of the last render, for code that runs after a load. */
  latestRef: RefObject<{ state: FilterState }>;
  media: SourceMedia;
  audio: AudioMapping;
  fullscreen: ReturnType<typeof useOutputFullscreen>;
  openingRef: RefObject<Opening>;
};

/** Swaps looks, and videos if asked, in fullscreen, then puts the project back. */
export const useSlideshow = ({
  state,
  actions,
  latestRef,
  media: {
    inputFilename,
    setInputFilename,
    setInputLoadError,
    currentInputIsRandomTestVideoRef,
    lastTestImageAssetRef,
    lastTestVideoAssetRef,
    loadTestVideoFromSrc,
    showLive,
    camera,
    getNextRandomTestVideoSrc,
  },
  audio: {
    chainWideRangeOptions,
    chainWideRangeOptionsRef,
    chainWideOptionValues,
    chainStructureSignature,
    requestAudioVizPermissions,
  },
  fullscreen: {
    outputWindowRef,
    outputFullscreen,
    outputFullscreenMode,
    setOutputFullscreenMode,
    fullscreenCursorHidden,
    requestFullscreen,
  },
  openingRef,
}: SlideshowInputs) => {
  /** After it ends, until the picture from before is back. */
  const [isPuttingBack, setIsPuttingBack] = useState(false);
  const [failedVideo, setFailedVideo] = useState<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (failedVideo && failedVideo !== state.video) setFailedVideo(null);
  }, [failedVideo, state.video]);
  const [screensaverActive, setScreensaverActive] = useState(false);

  const [showScreensaverDialog, setShowScreensaverDialog] = useState(false);

  const [screensaverSwapSecondsDraft, setScreensaverSwapSecondsDraft] = useState("2");

  const [screensaverRandomVideoDraft, setScreensaverRandomVideoDraft] = useState(false);

  const [screensaverVideoSwapSecondsDraft, setScreensaverVideoSwapSecondsDraft] = useState("8");

  const [screensaverScalingAlgorithmDraft, setScreensaverScalingAlgorithmDraft] = useState(
    state.scalingAlgorithm,
  );

  const [screensaverVideoMaxWidthDraft, setScreensaverVideoMaxWidthDraft] = useState(
    String(DEFAULT_SCREENSAVER_MAX_VIDEO_WIDTH),
  );

  const [screensaverAudioGlobalConnectionsDraft, setScreensaverAudioGlobalConnectionsDraft] =
    useState<AudioVizConnection[]>([]);

  const [
    screensaverAudioGlobalNormalizedMetricsDraft,
    setScreensaverAudioGlobalNormalizedMetricsDraft,
  ] = useState<AudioVizMetric[]>([]);

  const [screensaverAudioAutoVizMode, setScreensaverAudioAutoVizMode] =
    useState<AutoVizMode>("balanced");

  const [screensaverAudioAutoVizOnChainChange, setScreensaverAudioAutoVizOnChainChange] =
    useState(true);

  const [screensaverBpmSwapEnabled, setScreensaverBpmSwapEnabled] = useState(false);

  const [screensaverBpmSwapBeats, setScreensaverBpmSwapBeats] = useState("4");

  const [screensaverVideoBpmSwapEnabled, setScreensaverVideoBpmSwapEnabled] = useState(false);

  const [screensaverVideoBpmSwapBeats, setScreensaverVideoBpmSwapBeats] = useState("16");

  const screensaverVideoSwapSecondsRef = useRef<number>(8);

  const [slideshowDetailsOpen, setSlideshowDetailsOpen] = useState(false);

  /** What opened the window, to focus again once the slideshow ends. */
  const openerRef = useRef<Element | null>(null);

  const screensaverRestoreRef = useRef<ScreensaverRestore | null>(null);

  const screensaverHasEnteredFullscreenRef = useRef(false);

  const screensaverConfigRef = useRef<{
    swapSeconds: number;
    randomVideo: boolean;
    videoSwapSeconds: number;
    scalingAlgorithm: string;
    videoMaxWidth: number;
  }>({
    swapSeconds: 2,
    randomVideo: false,
    videoSwapSeconds: 8,
    scalingAlgorithm: SCALING_ALGORITHM.PIXELATED,
    videoMaxWidth: DEFAULT_SCREENSAVER_MAX_VIDEO_WIDTH,
  });

  const screensaverVideoSwapTimerRef = useRef<number | null>(null);

  const screensaverVideoSwapGenerationRef = useRef(0);

  const screensaverVideoSwapInFlightRef = useRef<Promise<void> | null>(null);

  const warmedTestVideoRef = useRef<HTMLVideoElement | null>(null);

  const warmedTestVideoSrcRef = useRef<string | null>(null);

  const warmedTestVideoPromiseRef = useRef<Promise<string | null> | null>(null);

  /**
   * The video shown after `previous`, once it plays. Loading ends before its first
   * frame, and pausing it before it plays would be undone.
   */
  const playingVideo = async (previous: HTMLVideoElement | null) => {
    const deadline = performance.now() + 5000;
    let video: (HTMLVideoElement & { __manualPause?: boolean }) | null = null;
    while (performance.now() < deadline && !(video && video.currentTime > 0)) {
      await nextFrame();
      const shown = latestRef.current.state.video;
      // Something else was opened meanwhile.
      if (shown !== previous && (!shown || (video && shown !== video))) return null;
      if (shown !== previous) video = shown;
    }
    return video;
  };

  const stopScreensaverVideoSwapLoop = useCallback(() => {
    screensaverVideoSwapGenerationRef.current += 1;
    if (screensaverVideoSwapTimerRef.current != null) {
      window.clearTimeout(screensaverVideoSwapTimerRef.current);
      screensaverVideoSwapTimerRef.current = null;
    }
  }, []);

  const clearWarmedTestVideo = useCallback(() => {
    const warmedVideo = warmedTestVideoRef.current;
    if (warmedVideo) {
      warmedVideo.pause();
      warmedVideo.removeAttribute("src");
      warmedVideo.load();
    }
    warmedTestVideoRef.current = null;
    warmedTestVideoSrcRef.current = null;
    warmedTestVideoPromiseRef.current = null;
  }, []);

  useEffect(() => clearWarmedTestVideo, [clearWarmedTestVideo]);

  // Its sound is heard only while the slideshow or its window is open, and comes
  // back with them. A shared tab does not, because that would ask again.
  const resumeListeningRef = useRef(false);
  const stopListening = useCallback(() => {
    const { enabled, source } = getAudioVizSnapshot("screensaver");
    resumeListeningRef.current = enabled && source !== "display";
    if (enabled) void updateAudioVizChannel("screensaver", { enabled: false });
  }, []);

  useEffect(
    () => () => {
      dispatchScreensaverCycleSeconds(null);
    },
    [],
  );

  useEffect(() => {
    setActiveAudioVizChannel(screensaverActive || showScreensaverDialog ? "screensaver" : "chain");
  }, [screensaverActive, showScreensaverDialog]);

  useEffect(() => {
    if (screensaverActive && outputFullscreen) {
      screensaverHasEnteredFullscreenRef.current = true;
    }

    if (!screensaverHasEnteredFullscreenRef.current) return;
    if (outputFullscreen || !screensaverActive) return;
    const restore = screensaverRestoreRef.current;
    const pendingVideoSwap = screensaverVideoSwapInFlightRef.current;
    setScreensaverActive(false);
    if (openerRef.current instanceof HTMLElement) openerRef.current.focus();
    screensaverHasEnteredFullscreenRef.current = false;
    stopListening();
    if (!restore) return;
    stopScreensaverVideoSwapLoop();
    clearWarmedTestVideo();
    dispatchScreensaverCycleSeconds(null);
    setOutputFullscreenMode(restore.fullscreenMode);
    screensaverRestoreRef.current = null;
    setIsPuttingBack(true);
    const { turn } = openingRef.current;
    const putBack = async () => {
      if (pendingVideoSwap) await pendingVideoSwap.catch(() => undefined);
      const media = await restore.media.catch((error) => {
        console.error("Failed to preserve the pre-screensaver input:", error);
        return null;
      });
      // Something else was opened, which stays.
      if (openingRef.current.turn !== turn) {
        actions.setScalingAlgorithm(restore.scalingAlgorithm);
        if (media?.kind === "live") for (const track of media.stream.getTracks()) track.stop();
        return;
      }

      if (media?.kind === "image") {
        actions.loadImage(media.image);
      } else if (media?.kind === "live") {
        // Sharing may have ended meanwhile.
        if (media.stream.active) {
          await showLive(media.stream, media.filename ?? "Shared screen", {
            camera: media.camera,
          });
        } else {
          actions.loadImage(media.still);
          media.filename = `${media.filename}, stopped`;
        }
      } else if (media?.kind === "video") {
        const slideshowVideo = latestRef.current.state.video;
        if (typeof media.source === "string") {
          await actions.loadVideoFromUrlAsync(media.source, media.volume, media.playbackRate, {
            preserveScale: true,
            waitForFrame: true,
          });
        } else {
          await actions.loadMediaAsync(media.source, media.volume, media.playbackRate, {
            preserveScale: true,
            waitForFrame: true,
          });
        }
        const restoredVideo = await playingVideo(slideshowVideo);
        if (openingRef.current.turn !== turn) return;
        if (!restoredVideo) throw new Error("The restored video did not appear");
        if (Number.isFinite(media.time) && media.time > 0) {
          try {
            restoredVideo.currentTime = media.time;
          } catch {
            /* media may not be seekable */
          }
        }
        if (media.paused) {
          restoredVideo.__manualPause = true;
          restoredVideo.pause();
        } else {
          restoredVideo.play().catch(() => undefined);
        }
      }

      if (media) {
        setInputFilename(media.filename);
        currentInputIsRandomTestVideoRef.current = media.wasRandomTestVideo;
        if (media.sharedMedia) {
          const restoredSrc = testAssetUrl(media.sharedMedia.kind, media.sharedMedia.file);
          syncSharedTestMediaUrl(media.sharedMedia.kind, restoredSrc);
          if (media.sharedMedia.kind === "image") lastTestImageAssetRef.current = restoredSrc;
          else lastTestVideoAssetRef.current = restoredSrc;
        } else {
          syncSharedTestMediaUrl(null);
        }
      }
      actions.setScale(restore.scale);
      actions.setScalingAlgorithm(restore.scalingAlgorithm);
    };
    void putBack()
      .catch((error: unknown) => {
        if (openingRef.current.turn !== turn) return;
        setFailedVideo(latestRef.current.state.video);
        setInputLoadError({
          message: t("Could not restore the video. Reopen it before saving."),
          detail: String(error),
        });
        console.error("Failed to put back what was open before the slideshow:", error);
      })
      .finally(() =>
        // After the picture is on the screen, as its coming back is not a change to keep.
        setTimeout(() => setIsPuttingBack(false), 100),
      );
  }, [
    actions,
    clearWarmedTestVideo,
    outputFullscreen,
    screensaverActive,
    stopScreensaverVideoSwapLoop,
  ]);

  /** The slideshow settings, or a sentence saying what is wrong with them. */
  const buildScreensaverConfig = useCallback(() => {
    // Until a beat is heard, a swap timed in beats goes by its seconds.
    const interval = (seconds: string, beats: string, synced: boolean, fallback: number) => {
      const shown = Number.parseFloat(synced ? beats : seconds);
      if (!(shown > 0)) return null;
      const own = Number.parseFloat(seconds);
      return own > 0 ? own : fallback;
    };
    const swapSeconds = interval(
      screensaverSwapSecondsDraft,
      screensaverBpmSwapBeats,
      screensaverBpmSwapEnabled,
      2,
    );
    if (!swapSeconds) return t("New look every needs a number above 0.");

    let videoSwapSeconds = interval(
      screensaverVideoSwapSecondsDraft,
      screensaverVideoBpmSwapBeats,
      screensaverVideoBpmSwapEnabled,
      8,
    );
    let videoMaxWidth = Number.parseFloat(screensaverVideoMaxWidthDraft.trim());
    if (screensaverRandomVideoDraft) {
      if (!videoSwapSeconds) return t("New video every needs a number above 0.");
      if (!(videoMaxWidth > 0)) return t("Video width needs a number above 0.");
    } else {
      videoSwapSeconds = null;
      videoMaxWidth =
        screensaverConfigRef.current.videoMaxWidth || DEFAULT_SCREENSAVER_MAX_VIDEO_WIDTH;
    }

    return {
      swapSeconds,
      randomVideo: screensaverRandomVideoDraft,
      videoSwapSeconds: videoSwapSeconds ?? swapSeconds * 4,
      scalingAlgorithm: screensaverScalingAlgorithmDraft,
      videoMaxWidth,
    };
  }, [
    screensaverBpmSwapBeats,
    screensaverBpmSwapEnabled,
    screensaverVideoBpmSwapBeats,
    screensaverVideoBpmSwapEnabled,
    screensaverRandomVideoDraft,
    screensaverScalingAlgorithmDraft,
    screensaverSwapSecondsDraft,
    screensaverVideoMaxWidthDraft,
    screensaverVideoSwapSecondsDraft,
  ]);

  useEffect(() => {
    if (!screensaverActive || !screensaverConfigRef.current.randomVideo) return;
    if (!state.video || !state.inputImage || !currentInputIsRandomTestVideoRef.current) return;

    const rounded = getScaleForMaxWidth(
      state.inputImage.width,
      screensaverConfigRef.current.videoMaxWidth,
    );
    if (Math.abs(rounded - state.scale) > 0.001) {
      actions.setScale(rounded);
    }
  }, [actions, screensaverActive, state.inputImage, state.scale, state.video]);

  const warmTestVideoSrc = useCallback(
    (src: string) => {
      if (warmedTestVideoSrcRef.current === src && warmedTestVideoPromiseRef.current) {
        return warmedTestVideoPromiseRef.current;
      }

      clearWarmedTestVideo();

      const warmedVideo = createReadableVideo();
      warmedVideo.preload = "auto";
      warmedVideo.muted = true;
      warmedVideo.loop = true;
      warmedVideo.playsInline = true;

      const warmedPromise = new Promise<string | null>((resolve) => {
        let settled = false;
        const finalize = (value: string | null) => {
          if (settled) return;
          settled = true;
          warmedVideo.onloadeddata = null;
          warmedVideo.onerror = null;
          resolve(value);
        };

        warmedVideo.onloadeddata = () => finalize(src);
        warmedVideo.onerror = () => finalize(null);
        warmedVideo.src = src;
        const playPromise = warmedVideo.play();
        if (playPromise) {
          playPromise
            .then(() => {
              warmedVideo.pause();
            })
            .catch(() => {
              // Some browsers won't autoplay the detached preloader even when muted.
              // Keeping the src loaded is still useful for cache warmup.
            });
        }
      }).then((warmedSrc) => {
        if (warmedSrc !== src) {
          if (warmedTestVideoRef.current === warmedVideo) {
            warmedTestVideoRef.current = null;
          }
          if (warmedTestVideoSrcRef.current === src) {
            warmedTestVideoSrcRef.current = null;
          }
          if (warmedTestVideoPromiseRef.current === warmedPromise) {
            warmedTestVideoPromiseRef.current = null;
          }
          warmedVideo.pause();
          warmedVideo.removeAttribute("src");
          warmedVideo.load();
          return null;
        }

        warmedTestVideoRef.current = warmedVideo;
        warmedTestVideoSrcRef.current = src;
        if (warmedTestVideoPromiseRef.current === warmedPromise) {
          warmedTestVideoPromiseRef.current = null;
        }
        return src;
      });

      warmedTestVideoPromiseRef.current = warmedPromise;
      return warmedPromise;
    },
    [clearWarmedTestVideo],
  );

  const warmNextRandomTestVideo = useCallback(
    (excludeSrc?: string | null) => {
      const nextSrc = getNextRandomTestVideoSrc(excludeSrc);
      return warmTestVideoSrc(nextSrc);
    },
    [getNextRandomTestVideoSrc, warmTestVideoSrc],
  );

  const captureScreensaverMedia = useCallback(async (): Promise<ScreensaverMediaRestore | null> => {
    const inputImage = state.inputImage;
    if (!inputImage) return null;

    const common = {
      filename: inputFilename,
      sharedMedia: parseSharedTestMedia(window.location.search),
      wasRandomTestVideo: currentInputIsRandomTestVideoRef.current,
    };
    const video = state.video;
    if (!video) {
      return {
        ...common,
        kind: "image",
        image: cloneImageToCanvas(inputImage),
      };
    }

    // The shared screen stops once a random video takes its place, but not a copy.
    if (video.srcObject instanceof MediaStream) {
      return {
        ...common,
        kind: "live",
        stream: video.srcObject.clone(),
        camera,
        still: cloneImageToCanvas(inputImage),
      };
    }

    const src = video.currentSrc || video.src;
    if (!src) return null;
    let source: string | File = src;
    if (src.startsWith("blob:")) {
      const response = await fetch(src);
      if (!response.ok) throw new Error(`Unable to snapshot uploaded video (${response.status})`);
      const blob = await response.blob();
      source = new File([blob], inputFilename || "screensaver-input.webm", {
        type: blob.type || "video/webm",
      });
    }

    return {
      ...common,
      kind: "video",
      source,
      time: video.currentTime,
      paused: video.paused,
      volume: state.videoVolume,
      playbackRate: state.videoPlaybackRate,
    };
  }, [
    camera,
    inputFilename,
    state.inputImage,
    state.video,
    state.videoPlaybackRate,
    state.videoVolume,
  ]);

  const videoSwapsOnBeatRef = useRef(screensaverVideoBpmSwapEnabled);
  videoSwapsOnBeatRef.current = screensaverVideoBpmSwapEnabled;
  /** Seconds between videos at the tempo being heard, or null without one. */
  const videoBeatSecondsRef = useRef<() => number | null>(() => null);
  videoBeatSecondsRef.current = () => {
    const { enabled, status, detectedBpm } = getSignalSnapshot("screensaver");
    const beats = Number.parseFloat(screensaverVideoBpmSwapBeats);
    if (!videoSwapsOnBeatRef.current || !enabled || status !== "live") return null;
    return detectedBpm && beats > 0 ? (60 / detectedBpm) * beats : null;
  };

  const startScreensaverVideoSwapLoop = useCallback(
    (videoSwapSeconds: number) => {
      stopScreensaverVideoSwapLoop();
      const generation = screensaverVideoSwapGenerationRef.current;
      screensaverVideoSwapSecondsRef.current = videoBeatSecondsRef.current() ?? videoSwapSeconds;
      void warmNextRandomTestVideo(lastTestVideoAssetRef.current);

      let lastSwapAt = performance.now();
      const scheduleNextSwap = () => {
        if (generation !== screensaverVideoSwapGenerationRef.current) return;
        // From when the last swap began, so loading time does not add up.
        const interval = Math.max(0.05, screensaverVideoSwapSecondsRef.current) * 1000;
        // Half a beat early, so that the wait below ends on the beat that is due.
        const bpm = videoSwapsOnBeatRef.current
          ? getSignalSnapshot("screensaver").detectedBpm
          : null;
        const lead = bpm ? 30000 / bpm : 0;
        const wait = Math.max(50, lastSwapAt + interval - lead - performance.now());
        screensaverVideoSwapTimerRef.current = window.setTimeout(async () => {
          if (videoSwapsOnBeatRef.current) await nextBeat("screensaver");
          if (generation !== screensaverVideoSwapGenerationRef.current) return;
          lastSwapAt = performance.now();
          notifyScreensaverVideoSwap();
          const warmedSrc = warmedTestVideoSrcRef.current;
          const nextSrc = warmedSrc || getNextRandomTestVideoSrc(lastTestVideoAssetRef.current);
          clearWarmedTestVideo();
          const load = loadTestVideoFromSrc(nextSrc, {
            isRandomPick: true,
            getMaxWidth: () => screensaverConfigRef.current.videoMaxWidth,
          });
          screensaverVideoSwapInFlightRef.current = load;
          await load;
          if (screensaverVideoSwapInFlightRef.current === load) {
            screensaverVideoSwapInFlightRef.current = null;
          }
          if (generation !== screensaverVideoSwapGenerationRef.current) return;
          void warmNextRandomTestVideo(nextSrc);
          scheduleNextSwap();
        }, wait);
      };

      scheduleNextSwap();
    },
    [
      clearWarmedTestVideo,
      getNextRandomTestVideoSrc,
      loadTestVideoFromSrc,
      stopScreensaverVideoSwapLoop,
      warmNextRandomTestVideo,
    ],
  );

  const startScreensaver = useCallback(
    async (config: {
      swapSeconds: number;
      randomVideo: boolean;
      videoSwapSeconds: number;
      scalingAlgorithm: string;
      videoMaxWidth: number;
    }) => {
      const outputWindow = outputWindowRef.current;
      // First, because leaving fullscreen is the only way to stop.
      if (!outputWindow || !(await requestFullscreen(outputWindow))) {
        stopListening();
        return;
      }
      // Fullscreen drops focus on anything outside it.
      outputWindow.focus();

      const media = config.randomVideo
        ? captureScreensaverMedia()
        : Promise.resolve<ScreensaverMediaRestore | null>(null);
      screensaverRestoreRef.current = {
        fullscreenMode: outputFullscreenMode,
        scale: state.scale,
        scalingAlgorithm: state.scalingAlgorithm,
        media,
      };
      screensaverHasEnteredFullscreenRef.current = false;
      resetScreensaverSwapMarkers();
      setScreensaverActive(true);
      setOutputFullscreenMode("cover");
      screensaverConfigRef.current = config;
      dispatchScreensaverCycleSeconds(config.swapSeconds);
      // The current file keeps the scaling it is shown with.
      if (config.randomVideo) actions.setScalingAlgorithm(config.scalingAlgorithm);
      if (!config.randomVideo) {
        stopScreensaverVideoSwapLoop();
        clearWarmedTestVideo();
      }

      if (config.randomVideo) {
        await media;
        if (screensaverRestoreRef.current?.media === media) {
          startScreensaverVideoSwapLoop(config.videoSwapSeconds);
        }
      }
    },
    [
      actions,
      captureScreensaverMedia,
      clearWarmedTestVideo,
      outputFullscreenMode,
      startScreensaverVideoSwapLoop,
      state.scale,
      state.scalingAlgorithm,
      stopScreensaverVideoSwapLoop,
    ],
  );

  useEffect(() => {
    if (!screensaverVideoBpmSwapEnabled) return;
    const syncVideoBpmSwap = () => {
      const seconds = videoBeatSecondsRef.current();
      if (seconds) screensaverVideoSwapSecondsRef.current = seconds;
    };

    syncVideoBpmSwap();
    return subscribeAudioViz((changedChannel) => {
      if (changedChannel !== "screensaver") return;
      syncVideoBpmSwap();
    });
  }, [screensaverVideoBpmSwapBeats, screensaverVideoBpmSwapEnabled]);

  // Only while it runs, or setting it up would already change the chain.
  useEffect(() => {
    if (!screensaverActive || !screensaverBpmSwapEnabled) return;

    const beatsPerSwap = Number.parseFloat(screensaverBpmSwapBeats);
    if (!Number.isFinite(beatsPerSwap) || beatsPerSwap <= 0) {
      return;
    }

    const syncBpmSwap = () => {
      // Sound still arrives between leaving the slideshow and the next render.
      if (getCurrentScreensaverCycleSeconds() === null) return;
      const snapshot = getSignalSnapshot("screensaver");
      if (
        !snapshot.enabled ||
        snapshot.status !== "live" ||
        !snapshot.detectedBpm ||
        snapshot.detectedBpm <= 0
      ) {
        return;
      }
      const secondsPerSwap = (60 / snapshot.detectedBpm) * beatsPerSwap;
      dispatchScreensaverCycleSeconds(secondsPerSwap > 0 ? secondsPerSwap : null);
    };

    syncBpmSwap();
    return subscribeAudioViz((changedChannel) => {
      if (changedChannel !== "screensaver") return;
      syncBpmSwap();
    });
  }, [screensaverActive, screensaverBpmSwapBeats, screensaverBpmSwapEnabled]);

  const seedScreensaverDrafts = useCallback(() => {
    const currentSwapSeconds = screensaverConfigRef.current.swapSeconds;
    const currentVideoSrc = state.video?.currentSrc || state.video?.src || null;
    const randomVideoDefault =
      currentInputIsRandomTestVideoRef.current ||
      isBundledTestVideoSource(currentVideoSrc) ||
      screensaverConfigRef.current.randomVideo;
    const videoSwapSeconds =
      screensaverConfigRef.current.videoSwapSeconds > 0
        ? screensaverConfigRef.current.videoSwapSeconds
        : currentSwapSeconds * 4;
    const screensaverAudioMod = getGlobalAudioVizModulation("screensaver");
    setScreensaverSwapSecondsDraft(currentSwapSeconds.toString());
    setScreensaverRandomVideoDraft(randomVideoDefault);
    setScreensaverVideoSwapSecondsDraft(videoSwapSeconds.toString());
    setScreensaverScalingAlgorithmDraft(
      screensaverConfigRef.current.scalingAlgorithm || state.scalingAlgorithm,
    );
    setScreensaverVideoMaxWidthDraft(
      (
        screensaverConfigRef.current.videoMaxWidth || DEFAULT_SCREENSAVER_MAX_VIDEO_WIDTH
      ).toString(),
    );
    setScreensaverAudioGlobalConnectionsDraft(buildAudioConnectionDraft(screensaverAudioMod));
    setScreensaverAudioGlobalNormalizedMetricsDraft(
      buildNormalizedMetricsDraft(screensaverAudioMod),
    );
  }, [state.scalingAlgorithm, state.video]);

  const openScreensaverDialog = useCallback(() => {
    openerRef.current = document.activeElement;
    seedScreensaverDrafts();
    setShowScreensaverDialog(true);
    if (resumeListeningRef.current) void updateAudioVizChannel("screensaver", { enabled: true });
    resumeListeningRef.current = false;
  }, [seedScreensaverDrafts]);

  const changeScreensaverRandomVideo = useCallback(
    (enabled: boolean) => {
      setScreensaverRandomVideoDraft(enabled);
      if (!enabled) return;
      const swapSeconds = Number.parseFloat(screensaverSwapSecondsDraft);
      if (!Number.isFinite(swapSeconds) || swapSeconds <= 0) return;
      setScreensaverVideoSwapSecondsDraft((swapSeconds * 4).toFixed(3).replace(/\.?0+$/, ""));
    },
    [screensaverSwapSecondsDraft],
  );

  const listenToSlideshow = () => requestAudioVizPermissions("screensaver");
  // The shared clock can already be running without an audio input.
  const syncToBeats = (setSynced: (on: boolean) => void) => (on: boolean) => {
    setSynced(on);
    if (on && !getSignalSnapshot("screensaver").enabled) listenToSlideshow();
  };

  const startConfiguredScreensaver = useCallback((): string | null => {
    if (isPuttingBack) return t("Wait for the previous slideshow to finish restoring the picture.");
    if (failedVideo) return t("Reopen the original video before starting another slideshow.");
    const config = buildScreensaverConfig();
    if (typeof config === "string") return config;
    screensaverConfigRef.current = config;
    setGlobalAudioVizModulation(
      "screensaver",
      buildGlobalModulation(
        screensaverAudioGlobalConnectionsDraft,
        screensaverAudioGlobalNormalizedMetricsDraft,
      ),
    );
    setShowScreensaverDialog(false);
    void startScreensaver(config);
    return null;
  }, [
    failedVideo,
    isPuttingBack,
    buildScreensaverConfig,
    screensaverAudioGlobalConnectionsDraft,
    screensaverAudioGlobalNormalizedMetricsDraft,
    startScreensaver,
  ]);

  const suggestSlideshowMix = () => {
    const next = buildAutoVizConnections(
      screensaverAudioAutoVizMode,
      chainWideRangeOptionsRef.current,
      screensaverAudioGlobalConnectionsDraft,
    );
    setScreensaverAudioGlobalConnectionsDraft(next.connections);
    setScreensaverAudioGlobalNormalizedMetricsDraft(next.normalizedMetrics);
    setGlobalAudioVizModulation(
      "screensaver",
      buildGlobalModulation(next.connections, next.normalizedMetrics),
    );
  };
  const repeatSlideshowMix = (on: boolean) => {
    setScreensaverAudioAutoVizOnChainChange(on);
    if (on && screensaverAudioGlobalConnectionsDraft.length === 0) suggestSlideshowMix();
  };

  // Only a changed chain gets a new mix, so the switch and style keep one made by hand.
  const mixedChainRef = useRef<string | null>(null);
  useEffect(() => {
    if (mixedChainRef.current === chainStructureSignature) return;
    mixedChainRef.current = chainStructureSignature;
    if (!screensaverAudioAutoVizOnChainChange) return;
    if (chainWideRangeOptionsRef.current.length > 0) suggestSlideshowMix();
  }, [chainStructureSignature]);

  const screensaverOverlay = screensaverActive && (
    <SlideshowDetails
      open={slideshowDetailsOpen}
      onToggle={() => setSlideshowDetailsOpen((open) => !open)}
      idle={fullscreenCursorHidden}
      chain={state.chain}
      settings={chainWideRangeOptions}
      lookSeconds={getCurrentScreensaverCycleSeconds() ?? screensaverConfigRef.current.swapSeconds}
      videoSeconds={
        screensaverConfigRef.current.randomVideo ? screensaverVideoSwapSecondsRef.current : null
      }
    />
  );

  const screensaverPatchPanel = (
    <AudioMixer
      channel="screensaver"
      rangeOptions={chainWideRangeOptions}
      optionValues={chainWideOptionValues}
      connections={screensaverAudioGlobalConnectionsDraft}
      normalizedMetrics={screensaverAudioGlobalNormalizedMetricsDraft}
      onNormalizedMetricsChange={setScreensaverAudioGlobalNormalizedMetricsDraft}
      onConnectionsChange={setScreensaverAudioGlobalConnectionsDraft}
      autoVizMode={screensaverAudioAutoVizMode}
      onAutoVizModeChange={setScreensaverAudioAutoVizMode}
      autoVizOnChainChange={screensaverAudioAutoVizOnChainChange}
      onAutoVizOnChainChange={repeatSlideshowMix}
    />
  );

  const shell: ShellApp["slideshow"] = {
    open: showScreensaverDialog,
    show: openScreensaverDialog,
    close: () => {
      setShowScreensaverDialog(false);
      stopListening();
    },
    start: startConfiguredScreensaver,
    seconds: screensaverSwapSecondsDraft,
    setSeconds: setScreensaverSwapSecondsDraft,
    swap: {
      synced: screensaverBpmSwapEnabled,
      setSynced: syncToBeats(setScreensaverBpmSwapEnabled),
      beats: screensaverBpmSwapBeats,
      setBeats: setScreensaverBpmSwapBeats,
    },
    randomVideo: screensaverRandomVideoDraft,
    setRandomVideo: changeScreensaverRandomVideo,
    videoSeconds: screensaverVideoSwapSecondsDraft,
    setVideoSeconds: setScreensaverVideoSwapSecondsDraft,
    videoSwap: {
      synced: screensaverVideoBpmSwapEnabled,
      setSynced: syncToBeats(setScreensaverVideoBpmSwapEnabled),
      beats: screensaverVideoBpmSwapBeats,
      setBeats: setScreensaverVideoBpmSwapBeats,
    },
    videoWidth: screensaverVideoMaxWidthDraft,
    setVideoWidth: setScreensaverVideoMaxWidthDraft,
    videoScaling: screensaverScalingAlgorithmDraft,
    setVideoScaling: setScreensaverScalingAlgorithmDraft,
    mix: screensaverAudioAutoVizOnChainChange ? screensaverAudioAutoVizMode : null,
    listen: listenToSlideshow,
    panel: screensaverPatchPanel,
  };

  return {
    screensaverActive,
    isPuttingBack: isPuttingBack || (failedVideo !== null && failedVideo === state.video),
    screensaverBpmSwapEnabled,
    screensaverOverlay,
    shell,
  };
};
