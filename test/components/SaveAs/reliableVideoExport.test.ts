import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createOfflineVideoEncoder: vi.fn(),
  renderVideoFrames: vi.fn(),
}));
vi.mock("components/SaveAs/export/offlineVideoEncode", () => ({
  createOfflineVideoEncoder: mocks.createOfflineVideoEncoder,
}));
vi.mock("components/SaveAs/export/renderVideoFrames", () => ({
  renderVideoFrames: mocks.renderVideoFrames,
}));

import { runReliableVideoExport } from "components/SaveAs/export/reliableVideoExport";

const encoder = {
  addFrame: vi.fn(() => Promise.resolve()),
  finalize: vi.fn(() => Promise.resolve({ blob: new Blob(["video"]) })),
  dispose: vi.fn(),
  audioUnavailableReason: null as string | null,
};

/** Renders `count` frames of a file. */
const renders = (count: number, { aborted = false, hasSound = true as boolean | null } = {}) =>
  mocks.renderVideoFrames.mockImplementation(async ({ createSink }) => {
    const sink = await createSink({ width: 4, height: 2, startSec: 1, frameRate: 24, hasSound });
    const canvas = document.createElement("canvas");
    canvas.width = 4;
    canvas.height = 2;
    for (let index = 0; index < count; index += 1)
      await sink.addFrame({ canvas, timestampUs: index * 40_000, durationUs: 40_000 });
    return { sink, frameCount: count, aborted, inexact: null };
  });

const run = (overrides: Record<string, unknown> = {}) =>
  runReliableVideoExport({
    source: { video: document.createElement("video") } as never,
    fps: null,
    bitrate: 4_000_000,
    startSec: 1,
    endSec: 3,
    includeAudio: true,
    isAborted: () => false,
    updateProgress: vi.fn(),
    ...overrides,
  });

beforeEach(() => {
  vi.clearAllMocks();
  encoder.audioUnavailableReason = null;
  mocks.createOfflineVideoEncoder.mockResolvedValue(encoder);
});

it("encodes the frames of the source with the chosen bitrate and sound", async () => {
  renders(3);
  expect(await run()).toMatchObject({ frameCount: 3, aborted: false, audioUnavailable: false });
  expect(mocks.renderVideoFrames).toHaveBeenCalledWith(
    expect.objectContaining({ rate: "source", startSec: 1, endSec: 3 }),
  );
  expect(mocks.createOfflineVideoEncoder).toHaveBeenCalledWith(
    expect.objectContaining({
      fps: 24,
      bitrate: 4_000_000,
      startTimeSec: 1,
      durationUs: 2_000_000,
      includeAudio: true,
    }),
  );
  expect(encoder.addFrame).toHaveBeenLastCalledWith(
    expect.objectContaining({ width: 4, height: 2, timestampUs: 80_000, durationUs: 40_000 }),
  );
});

it("does not look for sound in a file without any", async () => {
  renders(1, { hasSound: false });
  await run();
  expect(mocks.createOfflineVideoEncoder).toHaveBeenCalledWith(
    expect.objectContaining({ includeAudio: false }),
  );
});

it("says when sound that is there could not be read", async () => {
  renders(1);
  encoder.audioUnavailableReason = "No decoder.";
  expect(await run()).toMatchObject({ audioUnavailable: true });
});

it("keeps a stopped video, unless it has no frames", async () => {
  renders(2, { aborted: true });
  expect(await run()).toMatchObject({ frameCount: 2, aborted: true });
  renders(0, { aborted: true });
  expect(await run()).toBeNull();
  expect(encoder.dispose).toHaveBeenCalledOnce();
});
