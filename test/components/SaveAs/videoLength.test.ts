import { expect, it, vi } from "vitest";
import { findVideoLength } from "components/SaveAs/export/videoLength";

const videoOf = (duration: number) => {
  const video = document.createElement("video");
  Object.defineProperty(video, "duration", { configurable: true, value: duration });
  video.load = vi.fn();
  return video;
};

it("asks a copy to go to the end when the file does not state its length", async () => {
  expect(await findVideoLength(videoOf(4), vi.fn())).toBe(4);

  const playing = videoOf(Infinity);
  const copy = videoOf(Infinity);
  Object.defineProperty(copy, "currentTime", {
    set: () => {
      Object.defineProperty(copy, "duration", { value: 15 });
      copy.dispatchEvent(new Event("durationchange"));
    },
  });
  expect(await findVideoLength(playing, () => Promise.resolve(copy))).toBe(15);
  expect(playing.currentTime).toBe(0);
});

it("gives up with a reason when the end cannot be found", async () => {
  vi.useFakeTimers();
  const found = findVideoLength(videoOf(Infinity), () => Promise.resolve(videoOf(Infinity)));
  const outcome = expect(found).rejects.toThrow("length of this video");
  await vi.advanceTimersByTimeAsync(20_000);
  await outcome;
  vi.useRealTimers();
});
