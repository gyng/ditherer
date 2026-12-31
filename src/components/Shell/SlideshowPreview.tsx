import { t } from "@src/i18n";
import { createReadableVideo } from "utils/decodeMedia";
import { watchVideoFrames } from "utils/videoTiming";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SCALING_ALGORITHM, type FilterOptionValues } from "@gyng/ditherer-filters";
import useMediaQuery from "@src/hooks/useMediaQuery";
import { Button } from "@src/ui";
import { TEST_VIDEO_ASSETS, pickRandomDifferent } from "components/App/bundledMedia";
import { mixTargets } from "components/App/mixTargets";
import { findFilter, pickSlideshowLook } from "components/ChainList/randomLook";
import type { PreviewStep } from "components/LooksBrowser/items";
import { usePreview } from "components/LooksBrowser/usePreview";
import {
  applyAudioModulationToOptions,
  buildAutoVizConnections,
  type AutoVizMode,
} from "utils/autoViz";
import { getSignalSnapshot, nextBeat, subscribeAudioViz } from "utils/audioVizBridge";
import { isFlatImage } from "utils/flatImage";
import type { SwapTiming } from "./types";
import s from "./SlideshowPreview.module.css";

const MAX_SIZE = 480;
const BLANK_CHECK_MS = 300;
const MAX_BLANK_RETRIES = 3;

type Interval = { seconds: string; swap: SwapTiming };

const pickLook = (): PreviewStep[] =>
  pickSlideshowLook().flatMap(({ displayName, filter, mix, branch }) => {
    const entry = findFilter(displayName);
    return entry
      ? [{ entry, options: (filter.options ?? {}) as FilterOptionValues, mix, branch }]
      : [];
  });

/** Calls `swap` one interval after `shown` changes, on a beat if it is set in beats. */
const useSwap = (interval: Interval, shown: unknown, paused: boolean, swap: () => void) => {
  const latest = useRef({ interval, swap });
  latest.current = { interval, swap };
  useEffect(() => {
    if (paused) return;
    let stopped = false;
    const since = performance.now();
    // Checked as it goes, because the tempo and the settings change meanwhile.
    const timer = setInterval(async () => {
      const { seconds, swap: timing } = latest.current.interval;
      const bpm = timing.synced ? getSignalSnapshot("screensaver").detectedBpm : null;
      const beat = bpm ? 60_000 / bpm : 0;
      const wait = beat ? Number(timing.beats) * beat : Number(seconds) * 1000;
      if (!(wait > 0) || performance.now() - since < wait - beat / 2) return;
      clearInterval(timer);
      if (beat) await nextBeat("screensaver");
      if (!stopped) latest.current.swap();
    }, 50);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [shown, paused]);
};

/** Bundled videos in random order. Null until the first one can be drawn. */
const useRandomVideo = (on: boolean, interval: Interval, paused: boolean) => {
  const [src, setSrc] = useState(() => pickRandomDifferent(TEST_VIDEO_ASSETS));
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  useSwap(interval, src, paused || !on, () => setSrc(pickRandomDifferent(TEST_VIDEO_ASSETS, src)));

  useEffect(() => {
    if (!on) return;
    const element = createReadableVideo();
    element.muted = true;
    element.loop = true;
    element.playsInline = true;
    element.onloadeddata = () => setVideo(element);
    const stop = watchVideoFrames(element);
    element.src = src;
    return () => {
      stop();
      element.onloadeddata = null;
      element.pause();
      element.removeAttribute("src");
      element.load();
      setVideo(null);
    };
  }, [on, src]);

  useEffect(() => {
    if (paused) video?.pause();
    else video?.play().catch(() => {});
  }, [video, paused]);
  return video;
};

const useListening = () => {
  const read = () => getSignalSnapshot("screensaver").status === "live";
  const [listening, setListening] = useState(read);
  useEffect(() => subscribeAudioViz(() => setListening(read())), []);
  return listening;
};

export type SlideshowPreviewProps = {
  source: HTMLCanvasElement | HTMLImageElement | null;
  video: HTMLVideoElement | null;
  looks: Interval;
  /** Null shows the current file. */
  videos: (Interval & { width: string; scaling: string }) | null;
  /** How each new look is connected to the sound, or null to leave it alone. */
  mix: AutoVizMode | null;
};

/** Plays a slideshow of its own, away from the chain and its undo history. */
export const SlideshowPreview = ({ source, video, looks, videos, mix }: SlideshowPreviewProps) => {
  const [paused, setPaused] = useState(useMediaQuery("(prefers-reduced-motion: reduce)"));
  const [steps, setSteps] = useState(pickLook);
  const [drawn, setDrawn] = useState<PreviewStep[] | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const retriesRef = useRef(0);
  const showNext = () => {
    retriesRef.current = 0;
    setSteps(pickLook());
  };
  // A worker render can take longer than the interval. Replacing the steps
  // cancels its result, so start the clock only once the look reaches the canvas.
  useSwap(looks, drawn, paused || drawn !== steps, showNext);
  const randomVideo = useRandomVideo(videos !== null, videos ?? looks, paused);

  const listening = useListening();
  const modulate = useMemo(() => {
    if (!mix || !listening) return null;
    const targets = mixTargets(
      steps.map(({ entry, options }, index) => ({
        id: String(index),
        displayName: entry.displayName,
        enabled: true,
        filter: { ...entry.filter, options },
      })),
    );
    const connected = buildAutoVizConnections(mix, targets);
    return (options: FilterOptionValues, index: number) =>
      applyAudioModulationToOptions(
        options,
        (steps[index].entry.filter.optionTypes ?? {}) as never,
        connected,
        getSignalSnapshot("screensaver"),
        String(index),
      ) as FilterOptionValues;
  }, [steps, mix, listening]);

  const waitingForVideo = videos !== null && !randomVideo;
  const [previewFailed, setPreviewFailed] = useState(false);
  const setCanvas = usePreview({
    onFailure: setPreviewFailed,
    // Pause keeps the frame on screen, even for a look with a random first frame.
    steps: waitingForVideo || (paused && drawn === steps) ? null : steps,
    source,
    video: videos ? randomVideo : video,
    maxSize:
      videos && Number(videos.width) > 0 ? Math.min(MAX_SIZE, Number(videos.width)) : MAX_SIZE,
    modulate,
    still: paused,
    onShown: setDrawn,
  });
  const ref = useCallback(
    (canvas: HTMLCanvasElement | null) => {
      canvasRef.current = canvas;
      setCanvas(canvas);
    },
    [setCanvas],
  );

  // As in the slideshow, a look that leaves nothing to see is replaced. Some build up over
  // a few frames, so they get a moment from the first one.
  useEffect(() => {
    if (paused || drawn !== steps) return;
    const timer = setTimeout(() => {
      const canvas = canvasRef.current;
      if (!canvas || retriesRef.current >= MAX_BLANK_RETRIES || !isFlatImage(canvas)) return;
      const input = randomVideo ?? video ?? source;
      if (!input || isFlatImage(input)) return;
      retriesRef.current += 1;
      setSteps(pickLook());
    }, BLANK_CHECK_MS);
    return () => clearTimeout(timer);
  }, [steps, drawn, paused]);

  return (
    <div className={s.preview}>
      <canvas
        ref={ref}
        role="img"
        aria-label={t("Slideshow preview")}
        className={s.screen}
        style={{
          imageRendering: videos?.scaling === SCALING_ALGORITHM.AUTO ? "auto" : "pixelated",
        }}
      />
      <div className={s.controls}>
        <span className={s.names}>
          {previewFailed
            ? t("Preview unavailable. Try Next look.")
            : steps.map(({ entry }) => entry.displayName).join(", ")}
        </span>
        <Button onClick={() => setPaused(!paused)}>{paused ? t("Play") : t("Pause")}</Button>
        <Button onClick={showNext}>{t("Next look")}</Button>
      </div>
    </div>
  );
};
