import { useEffect, useRef, useState } from "react";

type Frames = { mediaTime: number };
const SAMPLES = 24;

/**
 * The frame rate of a file from the times of its frames. Browsers do not say, and skip
 * frames under load, so this goes by the shorter gaps.
 */
export const rateFromTimes = (times: number[]) => {
  const gaps = times
    .slice(1)
    .map((time, index) => time - times[index])
    .filter((gap) => gap > 0.001)
    .sort((a, b) => a - b);
  return gaps.length < 4 ? null : 1 / gaps[Math.floor(gaps.length / 4)];
};

/** Measures while mounted: the rate a video has, and the rate at which results come out. */
export const useFrameRates = (video: HTMLVideoElement | null, output: unknown) => {
  const [input, setInput] = useState<number | null>(null);
  const [shown, setShown] = useState<number | null>(null);
  const resultsRef = useRef(0);

  useEffect(() => {
    resultsRef.current += 1;
  }, [output]);

  useEffect(() => {
    let last = { results: resultsRef.current, at: performance.now() };
    const timer = setInterval(() => {
      const now = { results: resultsRef.current, at: performance.now() };
      const rate = ((now.results - last.results) * 1000) / (now.at - last.at);
      setShown(video && !video.paused && rate > 0 ? rate : null);
      last = now;
    }, 1000);
    return () => clearInterval(timer);
  }, [video]);

  useEffect(() => {
    setInput(null);
    if (!video || typeof video.requestVideoFrameCallback !== "function") return;
    let times: number[] = [];
    const onFrame = (_now: number, { mediaTime }: Frames) => {
      // Looping or seeking back starts over.
      if (times.length && mediaTime < times[times.length - 1]) times = [];
      times = [...times.slice(1 - SAMPLES), mediaTime];
      const rate = rateFromTimes(times);
      if (rate) setInput(Math.round(rate * 10) / 10);
      handle = video.requestVideoFrameCallback(onFrame);
    };
    let handle = video.requestVideoFrameCallback(onFrame);
    return () => video.cancelVideoFrameCallback(handle);
  }, [video]);

  return { input, output: shown };
};
