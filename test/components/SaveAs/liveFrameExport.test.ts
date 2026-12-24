import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { captureLiveFrames } from "components/SaveAs/export/liveFrameExport";
import type { RenderedFrame } from "components/SaveAs/export/renderVideoFrames";

let now = 0;

beforeEach(() => {
  now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  // A screen that manages one frame every 25 ms.
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    now += 25;
    queueMicrotask(() => callback(now));
    return 1;
  });
});
afterEach(() => vi.restoreAllMocks());

const stage = () => {
  const canvas = document.createElement("canvas");
  canvas.width = 4;
  canvas.height = 2;
  return canvas;
};

const capture = async (options: Partial<Parameters<typeof captureLiveFrames>[0]> = {}) => {
  const times: number[][] = [];
  const onProgress = vi.fn();
  await captureLiveFrames({
    frameCount: 3,
    fps: 10,
    getScaledCanvas: stage,
    sink: {
      addFrame: ({ timestampUs, durationUs }: RenderedFrame) => {
        times.push([timestampUs, durationUs]);
      },
    },
    isAborted: () => false,
    onProgress,
    ...options,
  });
  return { times, onProgress };
};

it("gives each frame the time it was really shown for", async () => {
  const { times, onProgress } = await capture();
  expect(times).toEqual([
    [0, 100_000],
    [100_000, 100_000],
    [200_000, 100_000],
  ]);
  expect(onProgress).toHaveBeenLastCalledWith(3, 1);

  // Faster than the screen: fewer frames a second, but still in step with the clock.
  expect((await capture({ fps: 100 })).times[2]).toEqual([50_000, 25_000]);
});

it("keeps what it has when stopped, and needs a result to copy", async () => {
  let asked = 0;
  const { times } = await capture({ isAborted: () => ++asked > 4 });
  expect(times.length).toBeLessThan(3);
  await expect(capture({ getScaledCanvas: () => null })).rejects.toThrow("no result to export");
});

it("keeps its size when the shared window is resized", async () => {
  const sizes: number[][] = [];
  let width = 4;
  await capture({
    getScaledCanvas: () => {
      const canvas = stage();
      canvas.width = width;
      width *= 2;
      return canvas;
    },
    sink: { addFrame: ({ canvas }) => void sizes.push([canvas.width, canvas.height]) },
  });
  expect(sizes).toEqual([
    [4, 2],
    [4, 2],
    [4, 2],
  ]);
});
