import { expect, it, vi } from "vitest";
import { frameTiming, stampFrame, watchVideoFrames } from "utils/videoTiming";

function player() {
  const video = document.createElement("video");
  let callback: VideoFrameRequestCallback;
  let id = 0;
  video.requestVideoFrameCallback = (next) => {
    callback = next;
    return ++id;
  };
  video.cancelVideoFrameCallback = vi.fn();
  const present = (mediaTime: number, presentedFrames: number) =>
    callback(0, { mediaTime, presentedFrames } as VideoFrameCallbackMetadata);
  return { video, present };
}

it("keeps the timestamp with the captured pixels and drops stale times on seeks", () => {
  const { video, present } = player();
  const stop = watchVideoFrames(video);
  const canvas = document.createElement("canvas");
  video.currentTime = 0.51;
  present(0.5, 1);
  stampFrame(canvas, video);
  video.currentTime = 0.55;
  present(0.54, 2);
  expect(frameTiming(canvas)).toEqual({ mediaTime: 0.5, playbackTime: 0.51 });
  expect(frameTiming(video).mediaTime).toBe(0.54);
  video.currentTime = 0.01;
  video.dispatchEvent(new Event("seeking"));
  expect(frameTiming(video).mediaTime).toBe(0.01);
  present(0, 3);
  expect(frameTiming(video).mediaTime).toBe(0);
  stop();
  expect(video.cancelVideoFrameCallback).toHaveBeenCalledWith(4);
  expect(frameTiming(video).mediaTime).toBe(0.01);
});

it("advances capture damage only on a newly presented frame", () => {
  const { video, present } = player();
  video.srcObject = {} as MediaStream;
  const stop = watchVideoFrames(video);
  present(0, 7);
  const first = frameTiming(video).mediaTime;
  video.currentTime = 12;
  expect(frameTiming(video).mediaTime).toBe(first);
  present(0, 8);
  expect(frameTiming(video).mediaTime).not.toBe(first);
  stop();
});

it("falls back to playback time without video callbacks", () => {
  const video = document.createElement("video");
  video.currentTime = 1.25;
  const stop = watchVideoFrames(video);
  expect(frameTiming(video)).toEqual({ mediaTime: 1.25, playbackTime: 1.25 });
  stop();
});
