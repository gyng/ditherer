import { useEffect, type RefObject } from "react";
import { isBefore, isPast, type Marks } from "utils/marks";

/**
 * A playing video repeats the marked part instead of all of it. Someone can still play from
 * elsewhere: it joins at the end of the part, or once the video starts over.
 */
export const useMarkedLoop = (
  video: HTMLVideoElement | null | undefined,
  marks: Marks | null,
  /** Set right before a seek that someone asked for. */
  askedRef: RefObject<boolean>,
) => {
  // Also without marks, so that no earlier seek is taken for the next one.
  useEffect(() => {
    askedRef.current = false;
    if (!video || marks) return;
    const forget = () => {
      askedRef.current = false;
    };
    video.addEventListener("seeking", forget);
    return () => video.removeEventListener("seeking", forget);
  }, [video, !marks, askedRef]);
  useEffect(() => {
    if (!video || !marks) return;
    /** Someone went past the part, so it plays on from there. */
    let past = false;
    const check = () => {
      if (video.paused || video.seeking || past || video.currentTime < marks.end) return;
      video.currentTime = marks.start;
    };
    const onSeeking = () => {
      const asked = askedRef.current;
      askedRef.current = false;
      past = asked && isPast(marks, video.currentTime);
      // The browser starts the video over by itself. The time it reports is rounded, so right at
      // the mark it can be a little less.
      if (!asked && !video.paused && isBefore(marks, video.currentTime))
        video.currentTime = marks.start;
    };
    let frame = 0;
    const onFrame = () => {
      check();
      frame = video.requestVideoFrameCallback(onFrame);
    };
    const byFrame = typeof video.requestVideoFrameCallback === "function";
    if (byFrame) frame = video.requestVideoFrameCallback(onFrame);
    video.addEventListener("timeupdate", check);
    video.addEventListener("play", check);
    video.addEventListener("seeking", onSeeking);
    check();
    return () => {
      if (byFrame) video.cancelVideoFrameCallback(frame);
      video.removeEventListener("timeupdate", check);
      video.removeEventListener("play", check);
      video.removeEventListener("seeking", onSeeking);
    };
  }, [video, marks, askedRef]);
};
