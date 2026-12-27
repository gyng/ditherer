import { beforeEach, describe, expect, it, vi } from "vitest";

const readSourceFrames = vi.hoisted(() => vi.fn());
vi.mock("components/SaveAs/export/sourceFrames", () => ({ readSourceFrames }));

import {
  framePartInRange,
  renderVideoFrames,
  type RenderedFrame,
} from "components/SaveAs/export/renderVideoFrames";

const FPS = 10;
/** A file of 10 frames, a tenth of a second each. */
const playFile = async ({
  isAborted,
  onInfo,
  onFrame,
}: {
  isAborted: () => boolean;
  onInfo: (info: object) => void;
  onFrame: (frame: object) => Promise<boolean>;
}) => {
  onInfo({ frameRate: FPS, hasSound: false });
  for (let index = 0; index < 10 && !isAborted(); index += 1) {
    const more = await onFrame({
      timestampUs: index * 100_000,
      durationUs: 100_000,
      frame: document.createElement("canvas"),
      rotation: 0,
      last: index === 9,
    });
    if (!more) return;
  }
};

const render = async (options: Record<string, unknown> = {}) => {
  const video = document.createElement("video");
  Object.defineProperties(video, {
    duration: { value: 1 },
    videoWidth: { value: 8 },
    videoHeight: { value: 4 },
  });
  const times: number[] = [];
  const infos: Record<string, unknown>[] = [];
  const clearExportSession = vi.fn();
  const waitForVideoSeekSettled = vi.fn(() => Promise.resolve());
  const result = await renderVideoFrames({
    video,
    lengthSec: 1,
    sourceUrl: "blob:clip",
    inputScale: 0.5,
    smoothInput: true,
    outputScale: 2,
    renderFrameForExport: (canvas: HTMLCanvasElement) => Promise.resolve(canvas),
    clearExportSession,
    createHiddenExportVideo: () => Promise.resolve(video),
    waitForVideoSeekSettled,
    startSec: 0,
    endSec: 1,
    rate: "source",
    createSink: (info: Record<string, unknown>) => {
      infos.push(info);
      return { addFrame: ({ timestampUs }: RenderedFrame) => void times.push(timestampUs / 1000) };
    },
    isAborted: () => false,
    onProgress: vi.fn(),
    ...options,
  } as never);
  return { result, times, infos, clearExportSession, waitForVideoSeekSettled };
};

beforeEach(() => {
  readSourceFrames.mockReset().mockImplementation(playFile);
});

describe("renderVideoFrames", () => {
  it("keeps the source timestamp for repeated slots and a trimmed first frame", async () => {
    const frames: number[][] = [];
    await render({
      startSec: 0.025,
      endSec: 0.2,
      rate: { fps: 20 },
      renderFrameForExport: async (
        canvas: HTMLCanvasElement,
        frame: { time: number; mediaTime: number },
      ) => {
        frames.push([frame.time, frame.mediaTime]);
        return canvas;
      },
    });
    expect(frames).toEqual([
      [0.025, 0],
      [0.075, 0],
      [0.125, 0.1],
      [0.175, 0.1],
    ]);
  });

  it("renders every frame of the file once, at the size on the stage", async () => {
    const { result, times, infos, clearExportSession } = await render();
    expect(times).toEqual([0, 100, 200, 300, 400, 500, 600, 700, 800, 900]);
    expect(result).toMatchObject({ frameCount: 10, aborted: false, inexact: null });
    expect(infos).toEqual([{ width: 8, height: 4, startSec: 0, frameRate: FPS, hasSound: false }]);
    expect(clearExportSession).toHaveBeenCalledOnce();
  });

  it("waits for a slow filter and leaves nothing out", async () => {
    let busy = 0;
    const renderFrameForExport = vi.fn(async (canvas: HTMLCanvasElement) => {
      busy += 1;
      expect(busy).toBe(1);
      for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
      busy -= 1;
      return canvas;
    });
    expect((await render({ renderFrameForExport })).result.frameCount).toBe(10);
  });

  it("takes the frames that are mostly within a range, and starts them at zero", async () => {
    expect((await render({ startSec: 0.26, endSec: 0.56 })).times).toEqual([0, 100, 200]);
  });

  it("repeats or skips frames only when asked for another rate", async () => {
    expect((await render({ rate: { fps: 5 } })).times).toEqual([0, 200, 400, 600, 800]);
    expect((await render({ rate: { fps: 20 } })).times).toHaveLength(20);
    expect((await render({ rate: { count: 4 } })).times).toEqual([0, 250, 500, 750]);
  });

  it("shows each finished frame", async () => {
    const showFrame = vi.fn();
    await render({ showFrame });
    expect(showFrame).toHaveBeenCalledTimes(10);
  });

  it("stops between frames and keeps those that are done", async () => {
    let done = 0;
    const { result, times } = await render({
      isAborted: () => done >= 3,
      onProgress: (count: number) => (done = count),
    });
    expect(times).toHaveLength(3);
    expect(result).toMatchObject({ frameCount: 3, aborted: true });
  });

  it("uses timestamps from the fallback player when available and slots otherwise", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let present: VideoFrameRequestCallback;
    const player = document.createElement("video");
    player.requestVideoFrameCallback = (callback) => {
      present = callback;
      return 1;
    };
    player.cancelVideoFrameCallback = vi.fn();
    const times: number[] = [];
    await render({
      sourceUrl: null,
      rate: { fps: 4 },
      createHiddenExportVideo: async () => player,
      waitForVideoSeekSettled: async () => {
        player.dispatchEvent(new Event("seeking"));
        if (times.length < 2) present?.(0, { mediaTime: 0.1 } as VideoFrameCallbackMetadata);
      },
      renderFrameForExport: async (canvas: HTMLCanvasElement, frame: { mediaTime: number }) => {
        times.push(frame.mediaTime);
        return canvas;
      },
    });
    expect(times).toEqual([0.1, 0.1, 0.5, 0.75]);
    expect(player.cancelVideoFrameCallback).toHaveBeenCalledOnce();
  });

  it("seeks through a file it cannot read, from the start, and says so", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    readSourceFrames.mockImplementation(async (options) => {
      let count = 0;
      await playFile({
        ...options,
        onFrame: async (frame) => {
          if (count++ === 2) throw new Error("Broken file.");
          return options.onFrame(frame);
        },
      });
    });
    const { result, infos, waitForVideoSeekSettled } = await render();
    expect(infos).toHaveLength(2);
    expect(result.frameCount).toBe(10);
    expect(result.inexact).toContain("Broken file.");
    expect(waitForVideoSeekSettled).toHaveBeenCalledTimes(10);
  });

  it("does not start again when a filter or the encoder fails", async () => {
    const renderFrameForExport = vi.fn(() => Promise.reject(new Error("Out of memory.")));
    await expect(render({ renderFrameForExport })).rejects.toThrow("Out of memory.");
    expect(renderFrameForExport).toHaveBeenCalledOnce();
  });
});

describe("framePartInRange", () => {
  // Shown from 1 to 9 seconds, as when nothing happens in a screen recording.
  const held = { timestampUs: 1e6, durationUs: 8e6 };
  const part = (from: number, to: number) => {
    const found = framePartInRange(held, from * 1e6, to * 1e6);
    return found && [found.timestampUs / 1e6, found.durationUs / 1e6];
  };

  it("cuts a held frame to the range", () => {
    expect(part(0, 4)).toEqual([1, 3]);
    expect(part(2, 4)).toEqual([2, 2]);
    expect(part(8, 12)).toEqual([8, 1]);
    expect(part(0, 1)).toBeNull();
    expect(part(9, 12)).toBeNull();
  });

  it("keeps an ordinary frame whole, or leaves it out", () => {
    const frame = { timestampUs: 1e6, durationUs: 40_000 };
    expect(framePartInRange(frame, 1_010_000, 2e6)).toBe(frame);
    expect(framePartInRange(frame, 1_030_000, 2e6)).toBeNull();
    // Unless the range is shorter than the frame.
    expect(framePartInRange(frame, 1_030_000, 1_035_000)).toMatchObject({ durationUs: 5000 });
  });
});
