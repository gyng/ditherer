import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ENTRANCE_MS, holdPlayback } from "utils/holdPlayback";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

const setup = () => {
  const video = document.createElement("video");
  const loaded = { state: 0 };
  Object.defineProperty(video, "readyState", { get: () => loaded.state });
  const shown = { now: false };
  const start = vi.fn();
  const release = holdPlayback({ video, isShown: () => shown.now, start });
  return { loaded, shown, start, release };
};

it("starts once the video is loaded and its first frame has come in", () => {
  const { loaded, shown, start } = setup();
  shown.now = true;
  vi.advanceTimersByTime(ENTRANCE_MS + 100);
  expect(start).not.toHaveBeenCalled();
  loaded.state = 4;
  vi.advanceTimersByTime(100);
  expect(start).toHaveBeenCalledOnce();
});

it("waits for the loading screen to go", () => {
  const boot = document.createElement("div");
  boot.id = "boot";
  document.body.append(boot);
  const { loaded, shown, start } = setup();
  loaded.state = 4;
  shown.now = true;
  vi.advanceTimersByTime(1500);
  expect(start).not.toHaveBeenCalled();
  boot.remove();
  vi.advanceTimersByTime(100);
  expect(start).toHaveBeenCalledOnce();
});

it("starts anyway when a browser loads nothing by itself, but not once released", () => {
  const { start } = setup();
  const other = setup();
  other.release();
  vi.advanceTimersByTime(10_000);
  expect(start).toHaveBeenCalledOnce();
  expect(other.start).not.toHaveBeenCalled();
});
