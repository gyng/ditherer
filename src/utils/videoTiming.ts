import type { FrameTiming } from "@gyng/ditherer-filters";

const presented = new WeakMap<HTMLVideoElement, number>();
const captured = new WeakMap<object, FrameTiming>();

/** Observe the decoder without driving the picture loop. Capture streams have no seekable timeline. */
export function watchVideoFrames(video: HTMLVideoElement, onPausedFrame?: () => void) {
  if (typeof video.requestVideoFrameCallback !== "function") return () => {};
  let stopped = false;
  const forget = () => presented.delete(video);
  const next: VideoFrameRequestCallback = (_, frame) => {
    if (stopped) return;
    presented.set(video, video.srcObject ? frame.presentedFrames : frame.mediaTime);
    id = video.requestVideoFrameCallback(next);
    if (video.paused) onPausedFrame?.();
  };
  let id = video.requestVideoFrameCallback(next);
  video.addEventListener("seeking", forget);
  return () => {
    if (stopped) return;
    stopped = true;
    video.cancelVideoFrameCallback?.(id);
    video.removeEventListener("seeking", forget);
    forget();
  };
}

/** Undefined when the decoder has not identified the frame since a seek. */
export const presentedTime = (video: HTMLVideoElement) => presented.get(video);

export function frameTiming(source: object): FrameTiming {
  if (typeof HTMLVideoElement !== "undefined" && source instanceof HTMLVideoElement) {
    const stream = source.srcObject;
    const mediaTime =
      presentedTime(source) ??
      (stream ? source.getVideoPlaybackQuality?.().totalVideoFrames : undefined) ??
      source.currentTime;
    return {
      mediaTime,
      playbackTime: stream ? performance.now() / 1000 : source.currentTime,
    };
  }
  return captured.get(source) ?? { playbackTime: performance.now() / 1000 };
}

/** A canvas can be filtered or cued after the player has advanced. */
export function stampFrame(canvas: object, source: object) {
  const timing = source instanceof HTMLVideoElement ? frameTiming(source) : captured.get(source);
  if (timing) captured.set(canvas, timing);
  else captured.delete(canvas);
}
