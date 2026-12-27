import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setKey } from "utils/keyframes";
import { useVideoTransport } from "components/App/useVideoTransport";

let transport: ReturnType<typeof useVideoTransport>;
let video: HTMLVideoElement;
let root: Root;

const Probe = ({ time }: { time: number }) => {
  transport = useVideoTransport({ video, time });
  return null;
};
const showTime = (time: number) => act(() => root.render(<Probe time={time} />));

describe("useVideoTransport", () => {
  beforeAll(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  });

  beforeEach(() => {
    vi.useFakeTimers();
    video = document.createElement("video");
    Object.defineProperty(video, "duration", { value: 10 });
    root = createRoot(document.createElement("div"));
    showTime(0.98);
  });

  afterEach(() => {
    act(() => root.unmount());
    vi.useRealTimers();
  });

  it("keeps the first key when an edit follows a keyboard seek before another frame", () => {
    const first = setKey([], video.currentTime, 0);
    act(() => transport.seekVideo(video.duration));
    expect(setKey(first, video.currentTime, 1)).toHaveLength(2);
  });

  it("keeps the chosen position until a small seek has happened", () => {
    act(() => transport.seekVideo(0.99));
    // The next arrow press counts from here, so falling back to 0.98 loses one.
    expect(transport.seekDraftTime).toBe(0.99);
    act(() => vi.advanceTimersByTime(1000));
    expect(video.currentTime).toBe(0.99);
    showTime(0.99);
    expect(transport.seekDraftTime).toBeNull();
  });

  describe("while the seek bar is held", () => {
    const play = (playing: boolean) => {
      Object.defineProperty(video, "paused", { configurable: true, value: !playing });
      act(() => void video.dispatchEvent(new Event(playing ? "play" : "pause")));
    };
    beforeEach(() => {
      video.pause = vi.fn(() => play(false));
      video.play = vi.fn(() => Promise.resolve(play(true)));
    });

    it("waits, shows where it is, and plays on from there", () => {
      play(true);
      act(() => transport.scrubVideo(true));
      expect(video.paused).toBe(true);
      // The controls do not change under the pointer.
      expect(transport.videoPaused).toBe(false);

      act(() => transport.seekVideo(4));
      act(() => vi.advanceTimersByTime(30));
      act(() => transport.seekVideo(5));
      act(() => vi.advanceTimersByTime(30));
      expect(video.currentTime).toBe(5);

      act(() => transport.seekVideo(6));
      act(() => transport.scrubVideo(false));
      expect(video.currentTime).toBe(6);
      expect(video.paused).toBe(false);
    });

    it("stays paused if it was", () => {
      play(false);
      act(() => transport.scrubVideo(true));
      act(() => transport.scrubVideo(false));
      expect(video.play).not.toHaveBeenCalled();
      expect(transport.videoPaused).toBe(true);
    });
  });
});
