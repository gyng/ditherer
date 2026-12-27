import { useCallback, useEffect, useRef, useState } from "react";
import { useMarkedLoop } from "./useMarkedLoop";
import type { Marks } from "utils/marks";
import type { FilterState } from "context/filterContextValue";

/** Pausing, seeking and stepping the open video. */
export const useVideoTransport = (state: Pick<FilterState, "video" | "time">) => {
  const [videoPaused, setVideoPaused] = useState(false);

  const [seekDraftTime, setSeekDraftTime] = useState<number | null>(null);

  const [marks, setMarks] = useState<Marks | null>(null);
  useEffect(() => setMarks(null), [state.video]);
  const seekAskedRef = useRef(false);
  useMarkedLoop(state.video, marks, seekAskedRef);

  const dragging = useRef(false);
  const [scrubbing, setScrubbing] = useState(false);
  /** The video to play again when the seek bar is let go. */
  const resumesRef = useRef<HTMLVideoElement | null>(null);

  const seekCommitTimerRef = useRef<number | null>(null);
  /** Where a seek that has yet to be committed is going. */
  const pendingSeekRef = useRef<number | null>(null);

  const estimatedFrameStepRef = useRef(1 / 30);

  useEffect(() => {
    const video = state.video;
    if (!video) {
      setVideoPaused(false);
      estimatedFrameStepRef.current = 1 / 30;
      setSeekDraftTime(null);
      if (seekCommitTimerRef.current) {
        window.clearTimeout(seekCommitTimerRef.current);
        seekCommitTimerRef.current = null;
        pendingSeekRef.current = null;
      }
      return;
    }

    // While the seek bar is held it only waits, and the controls stay as they are.
    const syncPaused = () => {
      if (resumesRef.current !== video) setVideoPaused(video.paused);
    };
    const onPause = () => {
      // The last frame shown can be a little older, and the seek bar would step back to it.
      if (resumesRef.current !== video && video.paused) setSeekDraftTime(video.currentTime);
      syncPaused();
    };
    syncPaused();
    video.addEventListener("play", syncPaused);
    video.addEventListener("pause", onPause);
    video.addEventListener("loadedmetadata", syncPaused);

    return () => {
      video.removeEventListener("play", syncPaused);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("loadedmetadata", syncPaused);
      resumesRef.current = null;
    };
  }, [state.video]);

  useEffect(() => {
    return () => {
      if (seekCommitTimerRef.current) {
        window.clearTimeout(seekCommitTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (seekDraftTime == null) return;
    if (state.time == null) return;
    // Already being close does not count until the seek is made: dropping the
    // draft early loses arrow presses.
    if (pendingSeekRef.current !== null) return;
    // A playing video has moved on by the next frame, by more at a higher speed.
    const playing = state.video && !state.video.paused && !state.video.seeking;
    if (playing || Math.abs(state.time - seekDraftTime) < 0.005) {
      setSeekDraftTime(null);
    }
  }, [seekDraftTime, state.time, state.video]);

  useEffect(() => {
    const video = state.video as
      | (HTMLVideoElement & {
          requestVideoFrameCallback?: (
            callback: (now: number, metadata: { mediaTime: number }) => void,
          ) => number;
          cancelVideoFrameCallback?: (handle: number) => void;
        })
      | null;
    if (!video || typeof video.requestVideoFrameCallback !== "function") return;

    let frameHandle: number | null = null;
    let lastMediaTime: number | null = null;
    let cancelled = false;

    const onFrame = (_now: number, metadata: { mediaTime: number }) => {
      if (cancelled) return;
      if (lastMediaTime != null) {
        const delta = metadata.mediaTime - lastMediaTime;
        if (delta > 0 && Number.isFinite(delta) && delta < 0.25) {
          estimatedFrameStepRef.current = delta;
        }
      }
      lastMediaTime = metadata.mediaTime;
      frameHandle = video.requestVideoFrameCallback?.(onFrame) ?? null;
    };

    frameHandle = video.requestVideoFrameCallback(onFrame);

    return () => {
      cancelled = true;
      if (frameHandle != null && typeof video.cancelVideoFrameCallback === "function") {
        video.cancelVideoFrameCallback(frameHandle);
      }
    };
  }, [state.video]);

  const commitSeekVideo = useCallback(
    (nextTime: number) => {
      const video = state.video;
      if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return;
      const clampedTime = Math.max(0, Math.min(video.duration, nextTime));
      setSeekDraftTime(clampedTime);
      pendingSeekRef.current = null;
      seekAskedRef.current = true;
      video.currentTime = clampedTime;
    },
    [state.video],
  );

  const seekVideo = useCallback(
    (nextTime: number) => {
      // Keyboard changes have no pointer release to flush the draft.
      // Keyframe edits read currentTime even before the new frame arrives.
      if (!dragging.current) return commitSeekVideo(nextTime);
      const video = state.video;
      if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return;
      const clampedTime = Math.max(0, Math.min(video.duration, nextTime));
      setSeekDraftTime(clampedTime);
      pendingSeekRef.current = clampedTime;
      // One that waits takes the newest place, so frames keep coming during a long drag.
      seekCommitTimerRef.current ??= window.setTimeout(() => {
        seekCommitTimerRef.current = null;
        commitSeekVideo(pendingSeekRef.current ?? clampedTime);
      }, 40);
    },
    [commitSeekVideo, state.video],
  );

  const flushSeekVideo = useCallback(
    (nextTime: number) => {
      if (seekCommitTimerRef.current) {
        window.clearTimeout(seekCommitTimerRef.current);
        seekCommitTimerRef.current = null;
      }
      commitSeekVideo(nextTime);
    },
    [commitSeekVideo],
  );

  const scrubVideo = useCallback(
    (held: boolean) => {
      const video = state.video as (HTMLVideoElement & { __manualPause?: boolean }) | null;
      dragging.current = held;
      setScrubbing(held);
      if (held) {
        if (!video || video.paused) return;
        resumesRef.current = video;
        video.__manualPause = true;
        video.pause();
        return;
      }
      if (pendingSeekRef.current !== null) flushSeekVideo(pendingSeekRef.current);
      if (!video || resumesRef.current !== video) return;
      resumesRef.current = null;
      video.__manualPause = false;
      video.play().catch(() => setVideoPaused(video.paused));
    },
    [flushSeekVideo, state.video],
  );

  const getEstimatedFrameStep = useCallback(() => {
    const video = state.video as
      | (HTMLVideoElement & {
          webkitDecodedFrameCount?: number;
          mozPresentedFrames?: number;
          getVideoPlaybackQuality?: () => { totalVideoFrames?: number };
        })
      | null;
    if (!video) return 1 / 30;

    const observed = estimatedFrameStepRef.current;
    if (observed > 0 && Number.isFinite(observed)) return observed;

    const elapsed = video.currentTime;
    const qualityFrames = video.getVideoPlaybackQuality?.().totalVideoFrames;
    if (elapsed > 0.1 && qualityFrames && qualityFrames > 0) return elapsed / qualityFrames;

    const webkitFrames = video.webkitDecodedFrameCount;
    if (elapsed > 0.1 && webkitFrames && webkitFrames > 0) return elapsed / webkitFrames;

    const mozFrames = video.mozPresentedFrames;
    if (elapsed > 0.1 && mozFrames && mozFrames > 0) return elapsed / mozFrames;

    return 1 / 30;
  }, [state.video]);

  const stepVideoFrame = useCallback(
    (direction: -1 | 1) => {
      const video = state.video;
      if (!video) return;
      (video as HTMLVideoElement & { __manualPause?: boolean }).__manualPause = true;
      video.pause();
      setVideoPaused(true);
      const from = pendingSeekRef.current ?? video.currentTime;
      flushSeekVideo(from + getEstimatedFrameStep() * direction);
    },
    [flushSeekVideo, getEstimatedFrameStep, state.video],
  );

  return {
    videoPaused,
    seekDraftTime,
    seekVideo,
    scrubbing,
    scrubVideo,
    stepVideoFrame,
    marks,
    setMarks,
  };
};
