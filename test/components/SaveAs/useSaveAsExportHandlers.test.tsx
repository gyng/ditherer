import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { useSaveAsExportHandlers } from "components/SaveAs/hooks/useSaveAsExportHandlers";

const mocks = vi.hoisted(() => ({
  copyBlobWithFeedback: vi.fn(() => Promise.resolve()),
  exportFrames: vi.fn(),
  runReliableVideoExport: vi.fn(),
  saveBlob: vi.fn(),
  startCanvasRecording: vi.fn(),
  startRealtimeLoopRecording: vi.fn(),
}));

vi.mock("components/SaveAs/export/exportFrames", () => ({ exportFrames: mocks.exportFrames }));
vi.mock("components/SaveAs/export/blobActions", () => ({
  copyBlobWithFeedback: mocks.copyBlobWithFeedback,
  saveBlob: mocks.saveBlob,
}));
vi.mock("components/SaveAs/export/realtimeVideoRecording", () => ({
  startCanvasRecording: mocks.startCanvasRecording,
  startRealtimeLoopRecording: mocks.startRealtimeLoopRecording,
}));
vi.mock("components/SaveAs/export/reliableVideoExport", () => ({
  runReliableVideoExport: mocks.runReliableVideoExport,
}));

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLDivElement;
let root: Root;
let latest: ReturnType<typeof useSaveAsExportHandlers>;
let canvas: HTMLCanvasElement;
let video: HTMLVideoElement;
let options: Record<string, unknown>;

const callbacks = [
  "setRecordedResult",
  "setFrameResult",
  "setCopySuccess",
  "setCapturing",
  "setRecordingTime",
  "setExporting",
  "updateProgress",
  "clearProgress",
  "showFrame",
  "waitForVideoSeekSettled",
  "createHiddenExportVideo",
  "setManualPause",
] as const;

const Harness = ({ value }: { value: Record<string, unknown> }) => {
  latest = useSaveAsExportHandlers(value as never);
  return null;
};

const render = (overrides: Record<string, unknown> = {}) => {
  options = { ...options, ...overrides };
  act(() => root.render(<Harness value={options} />));
};

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  canvas = document.createElement("canvas");
  canvas.width = 16;
  canvas.height = 12;
  Object.defineProperty(canvas, "toBlob", {
    configurable: true,
    value: vi.fn((callback: BlobCallback) => callback(new Blob(["image"], { type: "image/png" }))),
  });
  video = {
    duration: 10,
    currentTime: 2,
    paused: false,
    pause: vi.fn(),
    play: vi.fn(() => Promise.resolve()),
  } as unknown as HTMLVideoElement;
  const actionFns = {
    renderFrameForExport: vi.fn((source: HTMLCanvasElement) => Promise.resolve(source)),
    clearExportSession: vi.fn(),
  };
  const fns = Object.fromEntries(callbacks.map((name) => [name, vi.fn()]));
  options = {
    outputCanvasRef: { current: canvas },
    stateVideo: null,
    live: false,
    videoDuration: 0,
    inputCanvas: canvas,
    inputScale: 1,
    smoothInput: true,
    outputScale: 1,
    actions: actionFns,
    capturing: false,
    exporting: false,
    format: "png",
    quality: 0.8,
    includeVideoAudio: true,
    activeRecFormat: { mimeType: "video/webm", ext: "webm", label: "WebM" },
    bitrate: 2.5,
    autoBitrate: true,
    autoRecordFps: true,
    recordFps: 30,
    videoLoopMode: "realtime",
    reliableScope: "loop",
    reliableRangeStart: 0,
    reliableRangeEnd: 10,
    frames: 5,
    gifFps: 10,
    loopAutoFps: true,
    loopExportScope: "loop",
    loopRangeStart: 0,
    loopRangeEnd: 10,
    contactColumns: 3,
    videoFormat: "gif",
    mediaRecorderRef: { current: null },
    streamRef: { current: null },
    chunksRef: { current: [] },
    timerRef: { current: null },
    exportAbortRef: { current: false },
    setStopping: vi.fn(),
    recordedBlob: new Blob(["recorded"], { type: "video/webm" }),
    frameResult: { format: "gif", blob: new Blob(["gif"], { type: "image/gif" }), note: null },
    getScaledCanvas: vi.fn(() => canvas),
    ...fns,
  };
  render();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

describe("useSaveAsExportHandlers", () => {
  it("saves and copies each kind of result with its own extension", async () => {
    latest.handleSave();
    expect(canvas.toBlob).toHaveBeenCalledWith(expect.any(Function), "image/png", undefined);
    render({ format: "jpeg", quality: 0.6 });
    latest.handleSave();
    expect(canvas.toBlob).toHaveBeenLastCalledWith(expect.any(Function), "image/jpeg", 0.6);
    await latest.handleCopy();

    latest.handleSaveVideo();
    await latest.handleCopyVideo();
    render({ recordedBlob: new Blob(["mp4"], { type: "video/mp4" }) });
    latest.handleSaveVideo();
    for (const format of ["gif", "apng", "sequence", "contact"]) {
      render({ frameResult: { format, blob: new Blob([format]), note: null } });
      latest.handleSaveFrames();
      await latest.handleCopyFrames();
    }
    expect(mocks.saveBlob.mock.calls.map((call) => call[1])).toEqual([
      "png",
      "jpeg",
      "webm",
      "mp4",
      "gif",
      "png",
      "zip",
      "png",
    ]);
    expect(mocks.copyBlobWithFeedback).toHaveBeenCalledTimes(6);

    mocks.saveBlob.mockClear();
    render({ recordedBlob: null, frameResult: null });
    latest.handleSaveVideo();
    latest.handleSaveFrames();
    expect(mocks.saveBlob).not.toHaveBeenCalled();
  });

  it("starts and stops realtime recordings through lifecycle callbacks", () => {
    latest.handleRecord();
    expect(mocks.startCanvasRecording).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceCanvas: canvas,
        includeVideoAudio: true,
        fps: undefined,
      }),
    );
    const recording = mocks.startCanvasRecording.mock.calls[0][0];
    recording.onStart();
    expect(options.setCapturing).toHaveBeenCalledWith(true);
    expect(options.setRecordingTime).toHaveBeenCalledWith(0);
    recording.onBlobReady(new Blob(["ready"]));
    expect(options.setRecordedResult).toHaveBeenCalled();
    recording.onStop();

    const stop = vi.fn();
    const timerRef = { current: 123 };
    const clear = vi.spyOn(globalThis, "clearInterval").mockImplementation(() => undefined);
    render({
      capturing: true,
      mediaRecorderRef: { current: { state: "recording", stop } },
      timerRef,
    });
    latest.handleRecord();
    expect(stop).toHaveBeenCalled();
    expect(clear).toHaveBeenCalledWith(123);
    expect(timerRef.current).toBeNull();
    expect(options.setCapturing).toHaveBeenCalledWith(false);
  });

  it("renders a video from its file with playback paused, then goes on playing", async () => {
    mocks.runReliableVideoExport.mockResolvedValue({
      blob: new Blob(["x".repeat(2000)]),
      frameCount: 12,
      aborted: false,
      audioUnavailable: true,
      inexact: null,
    });
    render({
      stateVideo: video,
      videoLoopMode: "offline",
      reliableScope: "range",
      reliableRangeStart: 2,
      reliableRangeEnd: 20,
      autoRecordFps: false,
      recordFps: 25,
      autoBitrate: false,
      bitrate: 4,
    });
    latest.handleRecordLoop();
    await flush();
    expect(video.pause).toHaveBeenCalled();
    expect(mocks.runReliableVideoExport).toHaveBeenCalledWith(
      expect.objectContaining({ startSec: 2, endSec: 10, fps: 25, bitrate: 4_000_000 }),
    );
    expect(options.updateProgress).toHaveBeenLastCalledWith(
      "Video ready, 12 frames. 2 KB. The source audio could not be read, so it is silent.",
      null,
    );
    expect(video.play).toHaveBeenCalled();
    expect(options.setExporting).toHaveBeenLastCalledWith(false);

    render({ autoRecordFps: true, autoBitrate: true });
    latest.handleRecordLoop();
    await flush();
    expect(mocks.runReliableVideoExport).toHaveBeenLastCalledWith(
      expect.objectContaining({ fps: null, bitrate: undefined }),
    );
  });

  it("records one loop as it plays, and stops a running export", () => {
    render({ stateVideo: video });
    latest.handleRecordLoop();
    expect(mocks.startRealtimeLoopRecording).toHaveBeenCalledOnce();
    render({ videoLoopMode: "offline", exporting: true });
    latest.handleRecordLoop();
    expect((options.exportAbortRef as { current: boolean }).current).toBe(true);
    expect(mocks.runReliableVideoExport).not.toHaveBeenCalled();
  });

  it("exports frames from a video, a still or whatever is playing", async () => {
    const result = { format: "gif", blob: new Blob(["gif"]), note: "GIF ready, 5 frames." };
    mocks.exportFrames.mockResolvedValue(result);
    const sent = async (overrides: Record<string, unknown>) => {
      render(overrides);
      latest.handleVideoExport();
      await flush();
      return mocks.exportFrames.mock.calls.slice(-1)[0][0];
    };
    expect(await sent({})).toMatchObject({ format: "gif", fps: 10, source: { kind: "still" } });
    expect(options.setFrameResult).toHaveBeenLastCalledWith(result);
    expect(options.updateProgress).toHaveBeenLastCalledWith("GIF ready, 5 frames. 1 KB.", null);
    expect(await sent({ live: true })).toMatchObject({ source: { kind: "live" } });
    expect(await sent({ live: false, stateVideo: video, videoFormat: "apng" })).toMatchObject({
      format: "apng",
      fps: null,
      source: { kind: "video", startSec: 0, endSec: 10 },
    });
    expect(await sent({ loopAutoFps: false })).toMatchObject({ fps: 10 });
  });

  it("shows why an export failed, and can export again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.exportFrames.mockRejectedValue(new Error("Out of memory."));
    latest.handleVideoExport();
    await flush();
    expect(options.updateProgress).toHaveBeenLastCalledWith(
      expect.stringContaining("Out of memory."),
      null,
    );
    expect(options.setExporting).toHaveBeenLastCalledWith(false);
  });
});
