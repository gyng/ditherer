import { t } from "@src/i18n";
import { budgetTime } from "utils/frameTiming";
import { readPreference, writePreference } from "utils/preferences";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FilterState } from "context/filterContextValue";
import { createResolutionControl, type Resolutions } from "utils/adaptiveResolution";

const STORAGE_KEY = "ditherer-adaptive";
export const TARGET_FRAME_RATES = [15, 24, 30, 60];
const DEFAULT_FRAME_RATE = 30;
/** Fewer pixels than this across, and the picture falls apart. */
const NARROWEST = 160;

export type AdaptiveSettings = { on: boolean; fps: number };

const readSettings = (): AdaptiveSettings => {
  const [on, fps] = (readPreference(STORAGE_KEY) ?? "").split(",");
  const rate = Number(fps);
  return {
    on: on !== "off",
    fps: TARGET_FRAME_RATES.includes(rate) ? rate : DEFAULT_FRAME_RATE,
  };
};

/** Copying takes the same at any resolution, so it may not use up all the time there is. */
const LEAST_FOR_FILTERS = 0.5;
const SMOOTHING = 0.2;

const FULL: Resolutions = {};

/** The most frames per second that a video has shown so far. */
const useVideoRate = (video: HTMLVideoElement | null) => {
  const rateRef = useRef(Infinity);
  useEffect(() => {
    rateRef.current = Infinity;
    if (!video || typeof video.requestVideoFrameCallback !== "function") return;
    let last: number | null = null;
    // Frames are skipped under load, so the shortest gap is the one to go by.
    let shortest = Infinity;
    const onFrame = (_now: number, { mediaTime }: { mediaTime: number }) => {
      if (last !== null && mediaTime - last > 0.001) {
        shortest = Math.min(shortest, mediaTime - last);
        rateRef.current = 1 / shortest;
      }
      last = mediaTime;
      handle = video.requestVideoFrameCallback(onFrame);
    };
    let handle = video.requestVideoFrameCallback(onFrame);
    return () => video.cancelVideoFrameCallback(handle);
  }, [video]);
  return rateRef;
};

/**
 * Lowers the resolution of the filters that keep a playing video from its frame rate.
 * Those with a resolution of their own keep it.
 */
export const useAdaptiveQuality = (
  state: Pick<
    FilterState,
    | "chain"
    | "video"
    | "inputImage"
    | "outputImage"
    | "outputReduced"
    | "passTime"
    | "scale"
    | "stepTimes"
  >,
  setAutoResolutions: (resolutions: Resolutions) => void,
  /** Off while the picture must be whole, as on a paused video or in an export. */
  allowed: boolean,
) => {
  const [settings, setSettings] = useState(readSettings);
  const [videoResolutions, setResolutions] = useState(FULL);
  const [drag, setDrag] = useState(FULL);
  const latest = useRef(state);
  latest.current = state;
  const canDrag = allowed && settings.on && !state.video;
  const resolutions = canDrag ? drag : state.video ? videoResolutions : FULL;
  useEffect(() => {
    if (!canDrag) {
      setDrag(FULL);
      return;
    }
    const down = (e: PointerEvent) => {
      if (
        !(e.target instanceof Element) ||
        !e.target.closest('[data-filter-controls] [data-part="slider"]') ||
        !e.isPrimary
      )
        return;
      const current = latest.current;
      if (!current.inputImage || current.inputImage.width * current.scale < NARROWEST * 2) return;
      const next: Record<string, number> = {};
      for (const step of current.stepTimes ?? []) {
        const { id } = step;
        if (!id || budgetTime(step) < 1000 / settings.fps) continue;
        const entry = current.chain.find((one) => one.id === id);
        if (entry?.enabled && entry.resolution === undefined && !entry.filter.history)
          next[id] = 0.5;
      }
      if (Object.keys(next).length) setDrag(next);
    };
    const stop = () => setDrag(FULL);
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", stop, true);
    window.addEventListener("pointercancel", stop, true);
    window.addEventListener("blur", stop);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", stop, true);
      window.removeEventListener("pointercancel", stop, true);
      window.removeEventListener("blur", stop);
    };
  }, [canDrag, settings.fps]);
  const controlRef = useRef(createResolutionControl());
  const copyingRef = useRef(0);
  const rateRef = useVideoRate(state.video);
  const active = settings.on && allowed && Boolean(state.video);

  const change = useCallback((next: Partial<AdaptiveSettings>) => {
    setSettings((current) => {
      const settled = { ...current, ...next };
      writePreference(STORAGE_KEY, `${settled.on ? "on" : "off"},${settled.fps}`);
      return settled;
    });
  }, []);

  useEffect(() => {
    controlRef.current.reset();
    copyingRef.current = 0;
    setResolutions(FULL);
  }, [active, settings.fps, state.video]);

  useEffect(
    () => controlRef.current.restart(),
    [state.chain, state.scale, state.inputImage?.width, state.inputImage?.height],
  );

  useEffect(() => {
    if (!active || !state.inputImage) return;
    const times = state.stepTimes ?? [];
    const steps = times.flatMap((step) => {
      const { id, name } = step;
      const ms = budgetTime(step);
      const entry = state.chain.find((one) => one.id === id);
      return entry
        ? [
            {
              id: entry.id,
              name,
              ms,
              auto: entry.resolution === undefined,
              ...(step.groupSize && { groupSize: step.groupSize }),
              ...(step.resizeMs && { resizeMs: step.resizeMs }),
            },
          ]
        : [];
    });
    if (steps.length === 0) return;
    const filtering = steps.reduce((sum, { ms }) => sum + ms, 0);
    const copying = Math.max(0, (state.passTime ?? filtering) - filtering);
    copyingRef.current += (copying - copyingRef.current) * SMOOTHING;
    // More frames than the video has would only be the same ones again.
    const playbackRate = state.video?.playbackRate || 1;
    const time = 1000 / Math.min(settings.fps, rateRef.current * playbackRate);
    setResolutions(
      controlRef.current.frame({
        steps,
        calibrating: times.some((step) => step.calibrating),
        webgpu: times.some((step) => step.backend === "WebGPU"),
        reduced: state.outputReduced,
        now: performance.now(),
        interval: time,
        budget: Math.max(time * LEAST_FOR_FILTERS, time - copyingRef.current),
        lowest: NARROWEST / (state.inputImage.width * state.scale),
      }),
    );
    // Once for each finished frame.
  }, [active, state.outputImage]);

  // Before the next frame is filtered.
  useLayoutEffect(() => setAutoResolutions(resolutions), [resolutions, setAutoResolutions]);

  return {
    settings,
    change,
    /** What Auto has come to, by filter. Empty at full size. */
    resolutions,
    /** Whether the picture is, or may soon be, at less than was chosen. */
    reduced: state.outputReduced || Object.keys(resolutions).length > 0,
  };
};

/** Off, or the frame rate to reach, as one choice. */
export const adaptiveChoice = ({
  settings,
  change,
}: Pick<ReturnType<typeof useAdaptiveQuality>, "settings" | "change">) => ({
  options: [
    { value: "off", label: t("Off") },
    ...TARGET_FRAME_RATES.map((fps) => ({ value: String(fps), label: t("{fps} fps", { fps }) })),
  ],
  selected: settings.on ? String(settings.fps) : "off",
  pick: (next: string) => change(next === "off" ? { on: false } : { on: true, fps: Number(next) }),
});
