import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { useMarkedLoop } from "components/App/useMarkedLoop";
import type { Marks } from "utils/marks";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

/** A video whose time is set by the test. */
const makeVideo = () => {
  const video = document.createElement("video");
  let time = 0;
  let paused = false;
  let seeks = 0;
  Object.defineProperties(video, {
    paused: {
      get: () => paused,
      set: (next) => {
        paused = next;
      },
    },
    seeking: { value: false },
    currentTime: {
      get: () => time,
      set: (next: number) => {
        // Browsers round it, here to something less.
        time = Math.floor(next * 1e4) / 1e4;
        seeks += 1;
        if (seeks > 50) throw new Error("It seeks on and on");
        video.dispatchEvent(new Event("seeking"));
      },
    },
  });
  return {
    video: video as HTMLVideoElement & { paused: boolean },
    playTo: (next: number) => {
      time = next;
      video.dispatchEvent(new Event("timeupdate"));
    },
  };
};

const loop = (marks: Marks | null, at = 0) => {
  const made = makeVideo();
  made.playTo(at);
  const asked = { current: false };
  const Host = ({ part }: { part: Marks | null }) => {
    useMarkedLoop(made.video, part, asked);
    return null;
  };
  const root = createRoot(document.createElement("div"));
  const mark = (part: Marks | null) => act(() => root.render(<Host part={part} />));
  mark(marks);
  return {
    ...made,
    mark,
    seek: (to: number) => {
      asked.current = true;
      made.video.currentTime = to;
    },
  };
};

it("repeats the part, also when its end is set where the video is", () => {
  const { video, playTo, mark } = loop({ start: 3, end: 10 }, 5);
  playTo(6);
  expect(video.currentTime).toBe(6);
  mark({ start: 3, end: 6 });
  expect(video.currentTime).toBe(3);
  playTo(6.02);
  expect(video.currentTime).toBe(3);
});

it("plays on from where someone goes, and joins the part from there", () => {
  const { video, playTo, seek } = loop({ start: 3, end: 7 }, 5);
  seek(1);
  playTo(1.5);
  expect(video.currentTime).toBe(1.5);
  playTo(7.1);
  expect(video.currentTime).toBe(3);

  seek(8);
  playTo(9);
  expect(video.currentTime).toBe(9);
  // The browser starts it over, however long ago the last picture was.
  video.currentTime = 0;
  expect(video.currentTime).toBe(3);
  playTo(7);
  expect(video.currentTime).toBe(3);
});

it("leaves a paused video where it is", () => {
  const { video, seek, playTo } = loop({ start: 3, end: 7 }, 5);
  video.paused = true;
  playTo(9);
  expect(video.currentTime).toBe(9);
  seek(7);
  video.paused = false;
  video.dispatchEvent(new Event("play"));
  expect(video.currentTime).toBe(3);
});

it("settles at a mark between two times the browser can have", () => {
  const { video, playTo } = loop({ start: 3.00004999, end: 7 }, 5);
  playTo(7.01);
  expect(video.currentTime).toBe(3);
});

it("does not take a seek from before the marks for a later one", () => {
  const { video, playTo, mark, seek } = loop(null, 1);
  seek(4);
  mark({ start: 3, end: 10 });
  playTo(9.9);
  // The browser starts it over.
  video.currentTime = 0;
  expect(video.currentTime).toBe(3);
});
