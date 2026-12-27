import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useSourceMedia, type SourceMedia } from "components/App/useSourceMedia";
import * as live from "utils/liveVideo";

it("drops the camera if a new canvas opens while cameras are being counted", async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(document.createElement("div"));
  const stop = vi.fn();
  const track = { stop, addEventListener: vi.fn() };
  const stream = {
    getTracks: () => [track],
    getVideoTracks: () => [track],
  } as unknown as MediaStream;
  const counting = Promise.withResolvers<boolean>();
  const started = Promise.withResolvers<void>();
  vi.spyOn(live, "openCamera").mockResolvedValue({
    stream,
    name: "Camera",
    facing: "user",
    knowsFacing: true,
    deviceId: undefined,
  });
  vi.spyOn(live, "hasMoreCameras").mockImplementation(() => {
    started.resolve();
    return counting.promise;
  });
  const actions = {
    loadLiveAsync: vi.fn(),
    cancelLoading: vi.fn(),
    loadImage: vi.fn(),
    setScale: vi.fn(),
  };
  const props = {
    state: { inputImage: document.createElement("canvas") },
    actions,
    inputCanvasRef: { current: null },
    openingRef: { current: { turn: 0, busy: 0 } },
    setInputFilename: vi.fn(),
    startAnother: vi.fn(),
    forgetLayers: vi.fn(),
  } as unknown as Parameters<typeof useSourceMedia>[0];
  let media!: SourceMedia;
  const Probe = () => {
    media = useSourceMedia(props);
    return null;
  };
  try {
    act(() => root.render(<Probe />));
    await act(async () => {
      const pending = media.startCamera();
      await started.promise;
      media.newCanvas({ width: 10, height: 10, color: null });
      counting.resolve(true);
      await pending;
    });
    expect(actions.loadLiveAsync).not.toHaveBeenCalled();
    expect(stop).toHaveBeenCalledOnce();
    expect(props.startAnother).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    vi.restoreAllMocks();
  }
});

it.each([true, false])(
  "records one loop at double speed and respects a replacement canvas (%s)",
  async (replace) => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const root = createRoot(document.createElement("div"));
    const stop = vi.fn();
    const release = vi.fn();
    const actions = {
      setInputPlaybackRate: vi.fn(),
      loadMediaAsync: vi.fn(),
      cancelLoading: vi.fn(),
      loadImage: vi.fn(),
      setScale: vi.fn(),
    };
    const props = {
      state: {
        inputImage: document.createElement("canvas"),
        video: { duration: 1, paused: false, playbackRate: 2 },
      },
      actions,
      outputCanvasRef: { current: { captureStream: () => ({ getTracks: () => [{ stop }] }) } },
      inputCanvasRef: { current: null },
      openingRef: { current: { turn: 0, busy: 0 } },
      holdQuality: async () => release,
      setInputFilename: vi.fn(),
      startAnother: vi.fn(),
      forgetLayers: vi.fn(),
    } as unknown as Parameters<typeof useSourceMedia>[0];
    let media!: SourceMedia;
    const Probe = () => {
      media = useSourceMedia(props);
      return null;
    };
    vi.useFakeTimers();
    vi.stubGlobal(
      "MediaRecorder",
      class {
        static isTypeSupported = () => true;
        onstop?: () => void;
        start() {}
        stop() {
          this.onstop?.();
        }
      },
    );
    try {
      act(() => root.render(<Probe />));
      await act(async () => {
        await media.copyOutputToInput();
        if (replace) media.newCanvas({ width: 10, height: 10, color: null });
        await vi.advanceTimersByTimeAsync(650);
      });
      expect(actions.loadMediaAsync).toHaveBeenCalledTimes(replace ? 0 : 1);
      if (!replace) expect(actions.setInputPlaybackRate).toHaveBeenCalledWith(1);
      expect(stop).toHaveBeenCalledOnce();
      expect(release).toHaveBeenCalledOnce();
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  },
);

it("can revoke an agent video after metadata arrives but before its first picture", async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(document.createElement("div"));
  const controller = new AbortController();
  const frame = Promise.withResolvers<void>();
  const actions = {
    loadMediaAsync: vi.fn((_file, _volume, _rate, options) =>
      options?.waitForFrame ? frame.promise : Promise.resolve(),
    ),
    cancelLoading: vi.fn(() => frame.reject(controller.signal.reason)),
  };
  const props = {
    state: { inputImage: document.createElement("canvas") },
    latestRef: { current: { state: { inputImage: null } } },
    actions,
    inputCanvasRef: { current: null },
    openingRef: { current: { turn: 0, busy: 0 } },
    setInputFilename: vi.fn(),
    startAnother: vi.fn(),
  } as unknown as Parameters<typeof useSourceMedia>[0];
  let media!: SourceMedia;
  const Probe = () => {
    media = useSourceMedia(props);
    return null;
  };
  try {
    act(() => root.render(<Probe />));
    await act(async () => {
      const pending = media.openForAgent(
        new File(["clip"], "clip.mp4", { type: "video/mp4" }),
        0,
        1,
        controller.signal,
      );
      await Promise.resolve();
      controller.abort();
      await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    });
    expect(actions.cancelLoading).toHaveBeenCalledOnce();
    expect(props.setInputFilename).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
  }
});
