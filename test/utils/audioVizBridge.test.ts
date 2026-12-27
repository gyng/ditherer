import { afterEach, describe, it, expect, vi } from "vitest";
import {
  getAudioVizMetricValue,
  getAudioVizMetricValueForMode,
  getAudioVizSnapshot,
  getActiveAudioVizChannel,
  getActiveAudioVizSnapshot,
  setActiveAudioVizChannel,
  getGlobalAudioVizModulation,
  setGlobalAudioVizModulation,
  subscribeGlobalAudioVizModulation,
  subscribeAudioViz,
  listAudioInputDevices,
  requestMicPermissionAndList,
  updateAudioVizChannel,
  type AudioVizSnapshot,
  type GlobalAudioVizModulation,
} from "utils/audioVizBridge";

const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
const originalAudioContext = Object.getOwnPropertyDescriptor(window, "AudioContext");
const originalWebkitAudioContext = Object.getOwnPropertyDescriptor(window, "webkitAudioContext");
const originalRequestAnimationFrame = Object.getOwnPropertyDescriptor(
  window,
  "requestAnimationFrame",
);
const originalCancelAnimationFrame = Object.getOwnPropertyDescriptor(
  window,
  "cancelAnimationFrame",
);

const setMediaDevices = (value: Partial<MediaDevices> | undefined) => {
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value,
  });
};

afterEach(async () => {
  await updateAudioVizChannel("chain", { enabled: false, normalize: false, bpmOverride: null });
  if (originalMediaDevices) {
    Object.defineProperty(navigator, "mediaDevices", originalMediaDevices);
  } else {
    delete (navigator as Navigator & { mediaDevices?: MediaDevices }).mediaDevices;
  }
  for (const [name, descriptor] of [
    ["AudioContext", originalAudioContext],
    ["webkitAudioContext", originalWebkitAudioContext],
    ["requestAnimationFrame", originalRequestAnimationFrame],
    ["cancelAnimationFrame", originalCancelAnimationFrame],
  ] as const) {
    if (descriptor) Object.defineProperty(window, name, descriptor);
    else delete (window as unknown as Record<string, unknown>)[name];
  }
  vi.restoreAllMocks();
});

const makeSnapshot = (overrides: Partial<AudioVizSnapshot> = {}): AudioVizSnapshot => ({
  enabled: false,
  source: "microphone",
  normalize: false,
  deviceId: null,
  bpmOverride: null,
  status: "idle",
  error: null,
  deviceLabel: null,
  detectedBpm: null,
  tempoStatus: "idle",
  tempoWarmupProgress: 0,
  rawMetrics: {
    level: 0,
    bass: 0,
    mid: 0,
    treble: 0,
    pulse: 0,
    beat: 0,
    bpm: 0,
    beatHold: 0,
    onset: 0,
    spectralCentroid: 0,
    spectralFlux: 0,
    bandRatio: 0,
    stereoWidth: 0,
    stereoBalance: 0.5,
    zeroCrossing: 0,
    subKick: 0,
    bassEnvelope: 0,
    midEnvelope: 0,
    trebleEnvelope: 0,
    peakDecay: 0,
    roughness: 0,
    harmonic: 0,
    percussive: 0,
    tempoPhase: 0,
    barPhase: 0,
    barBeat: 0,
    beatConfidence: 0,
  },
  normalizedMetrics: {
    level: 0,
    bass: 0,
    mid: 0,
    treble: 0,
    pulse: 0,
    beat: 0,
    bpm: 0,
    beatHold: 0,
    onset: 0,
    spectralCentroid: 0,
    spectralFlux: 0,
    bandRatio: 0,
    stereoWidth: 0,
    stereoBalance: 0.5,
    zeroCrossing: 0,
    subKick: 0,
    bassEnvelope: 0,
    midEnvelope: 0,
    trebleEnvelope: 0,
    peakDecay: 0,
    roughness: 0,
    harmonic: 0,
    percussive: 0,
    tempoPhase: 0,
    barPhase: 0,
    barBeat: 0,
    beatConfidence: 0,
  },
  metrics: {
    level: 0,
    bass: 0,
    mid: 0,
    treble: 0,
    pulse: 0,
    beat: 0,
    bpm: 0,
    beatHold: 0,
    onset: 0,
    spectralCentroid: 0,
    spectralFlux: 0,
    bandRatio: 0,
    stereoWidth: 0,
    stereoBalance: 0.5,
    zeroCrossing: 0,
    subKick: 0,
    bassEnvelope: 0,
    midEnvelope: 0,
    trebleEnvelope: 0,
    peakDecay: 0,
    roughness: 0,
    harmonic: 0,
    percussive: 0,
    tempoPhase: 0,
    barPhase: 0,
    barBeat: 0,
    beatConfidence: 0,
  },
  ...overrides,
});

describe("getAudioVizMetricValue", () => {
  it("returns the metric from snapshot.metrics", () => {
    const snapshot = makeSnapshot({
      metrics: { ...makeSnapshot().metrics, level: 0.42 },
    });
    expect(getAudioVizMetricValue(snapshot, "level")).toBe(0.42);
  });

  it("returns 0 when the metric is missing", () => {
    const snapshot = makeSnapshot();
    // @ts-expect-error — intentionally probing an invalid key
    expect(getAudioVizMetricValue(snapshot, "nope")).toBe(0);
  });
});

describe("getAudioVizMetricValueForMode", () => {
  it("reads from normalizedMetrics when normalized is true", () => {
    const snapshot = makeSnapshot({
      rawMetrics: { ...makeSnapshot().rawMetrics, bass: 0.1 },
      normalizedMetrics: { ...makeSnapshot().normalizedMetrics, bass: 0.9 },
    });
    expect(getAudioVizMetricValueForMode(snapshot, "bass", true)).toBe(0.9);
    expect(getAudioVizMetricValueForMode(snapshot, "bass", false)).toBe(0.1);
  });

  it("returns zero for a missing metric in either mode", () => {
    const snapshot = makeSnapshot();
    expect(getAudioVizMetricValueForMode(snapshot, "missing" as never, true)).toBe(0);
    expect(getAudioVizMetricValueForMode(snapshot, "missing" as never, false)).toBe(0);
  });
});

describe("active channel selection", () => {
  it("round-trips the active channel", () => {
    setActiveAudioVizChannel("screensaver");
    expect(getActiveAudioVizChannel()).toBe("screensaver");
    expect(getActiveAudioVizSnapshot()).toBe(getAudioVizSnapshot("screensaver"));
    setActiveAudioVizChannel("chain");
    expect(getActiveAudioVizChannel()).toBe("chain");
  });
});

describe("snapshot defaults", () => {
  it("returns an idle default snapshot for each channel", () => {
    const snap = getAudioVizSnapshot("chain");
    expect(snap.enabled).toBe(false);
    expect(snap.detectedBpm).toBeNull();
    expect(snap.status).not.toBe("live");
    expect(Object.keys(snap.rawMetrics).length).toBeGreaterThan(20);
  });
});

describe("audio input discovery", () => {
  const microphone = {
    deviceId: "mic-1",
    groupId: "group-1",
    kind: "audioinput",
    label: "Studio microphone",
    toJSON: () => ({}),
  } as MediaDeviceInfo;
  const unlabeledMicrophone = {
    ...microphone,
    deviceId: "",
    label: "",
  } as MediaDeviceInfo;
  const speaker = {
    ...microphone,
    deviceId: "speaker-1",
    kind: "audiooutput",
    label: "Speakers",
  } as MediaDeviceInfo;

  it("returns no devices when enumeration is unavailable", async () => {
    setMediaDevices(undefined);
    await expect(listAudioInputDevices()).resolves.toEqual([]);
    await expect(requestMicPermissionAndList()).resolves.toEqual([]);
  });

  it("lists only audio inputs without requesting permission", async () => {
    const enumerateDevices = vi.fn().mockResolvedValue([microphone, speaker]);
    setMediaDevices({ enumerateDevices } as Partial<MediaDevices>);

    await expect(listAudioInputDevices()).resolves.toEqual([microphone]);
    expect(enumerateDevices).toHaveBeenCalledOnce();
  });

  it("stops the permission stream and returns labeled input devices", async () => {
    const stop = vi.fn();
    const getUserMedia = vi.fn().mockResolvedValue({
      getTracks: () => [{ stop }],
    });
    const enumerateDevices = vi.fn().mockResolvedValue([microphone, unlabeledMicrophone, speaker]);
    setMediaDevices({ getUserMedia, enumerateDevices } as Partial<MediaDevices>);

    await expect(requestMicPermissionAndList()).resolves.toEqual([microphone]);
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true, video: false });
    expect(stop).toHaveBeenCalledOnce();
  });

  it("still enumerates devices after permission is denied", async () => {
    const getUserMedia = vi.fn().mockRejectedValue(new DOMException("Denied", "NotAllowedError"));
    const enumerateDevices = vi.fn().mockResolvedValue([microphone, speaker]);
    setMediaDevices({ getUserMedia, enumerateDevices } as Partial<MediaDevices>);

    await expect(requestMicPermissionAndList()).resolves.toEqual([microphone]);
    expect(enumerateDevices).toHaveBeenCalledOnce();
  });
});

describe("audio channel configuration", () => {
  it("applies non-capture settings without starting a media request", async () => {
    const getUserMedia = vi.fn();
    setMediaDevices({ getUserMedia } as Partial<MediaDevices>);

    await updateAudioVizChannel("chain", { normalize: true, bpmOverride: 128 });

    expect(getAudioVizSnapshot("chain")).toMatchObject({
      normalize: true,
      bpmOverride: 128,
    });
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it("returns a disabled channel to a clean idle state", async () => {
    await updateAudioVizChannel("chain", { enabled: false });

    expect(getAudioVizSnapshot("chain")).toMatchObject({
      enabled: false,
      status: "idle",
      error: null,
      detectedBpm: null,
      tempoStatus: "idle",
    });
  });

  const installRuntime = (
    options: {
      audioTracks?: number;
      mediaError?: unknown;
      frequencyPattern?: (buffer: Uint8Array, frame: number, analyserIndex: number) => void;
    } = {},
  ) => {
    const callbacks: FrameRequestCallback[] = [];
    const stop = vi.fn();
    const endedListeners: Array<() => void> = [];
    const track = {
      label: "USB microphone",
      enabled: true,
      muted: false,
      readyState: "live",
      stop,
      addEventListener: (_name: string, listener: () => void) => endedListeners.push(listener),
      getSettings: () => ({ deviceId: "usb-1", channelCount: 2, sampleRate: 48_000 }),
    } as unknown as MediaStreamTrack;
    const stream = {
      getTracks: () => [track],
      getAudioTracks: () => (options.audioTracks === 0 ? [] : [track]),
    } as unknown as MediaStream;
    const disconnect = vi.fn();
    const connect = vi.fn();
    const analysers: Array<AnalyserNode> = [];
    const makeAnalyser = () => {
      const analyserIndex = analysers.length;
      let frequencyFrame = 0;
      const analyser = {
        fftSize: 32,
        smoothingTimeConstant: 0,
        frequencyBinCount: 16,
        connect,
        disconnect,
        getByteFrequencyData: (buffer: Uint8Array) => {
          if (options.frequencyPattern) {
            options.frequencyPattern(buffer, frequencyFrame, analyserIndex);
            frequencyFrame += 1;
          } else {
            for (let i = 0; i < buffer.length; i++) buffer[i] = i < 4 ? 220 : 48;
          }
        },
        getByteTimeDomainData: (buffer: Uint8Array) => {
          for (let i = 0; i < buffer.length; i++) buffer[i] = i % 2 === 0 ? 64 : 192;
        },
      } as unknown as AnalyserNode;
      analysers.push(analyser);
      return analyser;
    };
    const close = vi.fn().mockResolvedValue(undefined);
    class FakeAudioContext {
      state = "running";
      sampleRate = 48_000;
      createGain = () => ({ connect, disconnect });
      createAnalyser = makeAnalyser;
      createMediaStreamSource = () => ({ connect, disconnect });
      createChannelSplitter = () => ({ connect, disconnect });
      close = close;
    }
    Object.defineProperty(window, "AudioContext", { configurable: true, value: FakeAudioContext });
    Object.defineProperty(window, "requestAnimationFrame", {
      configurable: true,
      value: vi.fn((callback: FrameRequestCallback) => {
        callbacks.push(callback);
        return callbacks.length;
      }),
    });
    Object.defineProperty(window, "cancelAnimationFrame", { configurable: true, value: vi.fn() });
    const getUserMedia =
      options.mediaError === undefined
        ? vi.fn().mockResolvedValue(stream)
        : vi.fn().mockRejectedValue(options.mediaError);
    const getDisplayMedia = vi.fn().mockResolvedValue(stream);
    setMediaDevices({ getUserMedia, getDisplayMedia } as Partial<MediaDevices>);
    return {
      AudioContextCtor: FakeAudioContext,
      callbacks,
      close,
      connect,
      disconnect,
      endedListeners,
      getDisplayMedia,
      getUserMedia,
      stop,
      stream,
    };
  };

  type AudioVizDebug = {
    getRuntime: (channel?: "chain" | "screensaver") => { analyser: AnalyserNode | null };
    getSnapshot: (channel?: "chain" | "screensaver") => AudioVizSnapshot;
    sampleTime: (channel?: "chain" | "screensaver") => Record<string, unknown>;
    trackSettings: (channel?: "chain" | "screensaver") => Array<Record<string, unknown>>;
    contextState: (channel?: "chain" | "screensaver") => string | null;
    report: (channel?: "chain" | "screensaver") => Record<string, unknown>;
  };

  const getDebugApi = () =>
    (window as unknown as { __audioVizDebug: AudioVizDebug }).__audioVizDebug;

  it("reports an idle runtime through the browser diagnostics API", () => {
    const debug = getDebugApi();

    expect(debug.getRuntime().analyser).toBeNull();
    expect(debug.getSnapshot()).toBe(getAudioVizSnapshot("chain"));
    expect(debug.sampleTime()).toEqual({ hasAnalyser: false });
    expect(debug.trackSettings()).toEqual([]);
    expect(debug.contextState()).toBeNull();
    expect(debug.report()).toMatchObject({
      channel: "chain",
      contextState: null,
      analyser: { hasAnalyser: false },
      stereo: { hasSplit: false },
      tracks: [],
    });
  });

  it("shares signals between sound editing and a show and holds them when a microphone ends", async () => {
    const { LiveSession } = await import("@src/live/session");
    const runtime = installRuntime();
    const live = new LiveSession(() => ({ canvas: null, source: null, steps: null }));
    const off = live.connect();
    try {
      expect(runtime.callbacks).toHaveLength(0);
      await updateAudioVizChannel("chain", { enabled: true, source: "microphone" });
      runtime.callbacks.shift()?.(100);
      const raw = getAudioVizSnapshot("chain").rawMetrics.level;
      expect(raw).toBeGreaterThan(0);
      expect(getActiveAudioVizSnapshot().rawMetrics.level).toBe(raw);
      live.cue({ action: "hold", signal: "level", value: 0.12 });
      live.cue({ action: "tempo", bpm: 132 }, "midi");
      runtime.callbacks.shift()?.(200);
      expect(live.active()).toBe(false);
      expect(getActiveAudioVizSnapshot()).toMatchObject({
        detectedBpm: 132,
        rawMetrics: { level: 0.12 },
      });
      expect(getAudioVizSnapshot("chain").rawMetrics.level).not.toBe(0.12);
      expect(getAudioVizSnapshot("chain").bpmOverride).toBe(132);
      live.enable();
      runtime.endedListeners[0]?.();
      await vi.waitFor(() => expect(getAudioVizSnapshot("chain").enabled).toBe(false));
      expect(live.read()).toMatchObject({
        clock: { bpm: 132, tempoFrom: "midi" },
        signals: { level: { driver: "person", value: 0.12 } },
      });
      live.cue({ action: "release", signal: "level" });
      expect(getActiveAudioVizSnapshot().rawMetrics.level).toBe(0);
    } finally {
      off();
    }
    expect(getActiveAudioVizSnapshot().enabled).toBe(false);
  });

  it("starts a microphone analyser, publishes live metrics, and releases every resource", async () => {
    const runtime = installRuntime();
    await updateAudioVizChannel("chain", {
      enabled: true,
      source: "microphone",
      deviceId: "usb-1",
      autoGainInput: true,
      bpmOverride: 120,
    });

    expect(runtime.getUserMedia).toHaveBeenCalledWith({
      audio: expect.objectContaining({
        deviceId: { exact: "usb-1" },
        autoGainControl: true,
        channelCount: { ideal: 2 },
      }),
      video: false,
    });
    expect(getAudioVizSnapshot("chain")).toMatchObject({
      enabled: true,
      status: "live",
      deviceId: "usb-1",
      deviceLabel: "USB microphone",
    });

    runtime.callbacks.shift()?.(100);
    runtime.callbacks.shift()?.(200);
    const snapshot = getAudioVizSnapshot("chain");
    expect(snapshot.metrics.level).toBeGreaterThan(0);
    expect(snapshot.detectedBpm).toBe(120);
    expect(snapshot.tempoStatus).toBe("locked");

    const debug = getDebugApi();
    expect(debug.sampleTime()).toMatchObject({ min: 64, max: 192, meanAbs: 64 });
    expect(debug.trackSettings()).toEqual([
      expect.objectContaining({ label: "USB microphone", readyState: "live" }),
    ]);
    expect(debug.contextState()).toBe("running");
    expect(debug.report()).toMatchObject({
      channel: "chain",
      contextState: "running",
      analyser: { hasAnalyser: true, min: 64, max: 192 },
      stereo: { hasSplit: true },
      tracks: [expect.objectContaining({ channelCount: 2, sampleRate: 48_000 })],
      snapshot: { enabled: true, status: "live", detectedBpm: 120 },
    });

    runtime.endedListeners[0]?.();
    await vi.waitFor(() => expect(getAudioVizSnapshot("chain").enabled).toBe(false));
    expect(runtime.stop).toHaveBeenCalled();
    expect(runtime.close).toHaveBeenCalled();
    expect(runtime.disconnect).toHaveBeenCalled();
  });

  it("releases the microphone when setting up the analyser fails", async () => {
    const runtime = installRuntime();
    runtime.connect.mockImplementationOnce(() => {
      throw new Error("bad connection");
    });
    await updateAudioVizChannel("chain", { enabled: true, source: "microphone" });
    expect(getAudioVizSnapshot("chain").status).toBe("error");
    expect(runtime.stop).toHaveBeenCalledOnce();
    expect(runtime.close).toHaveBeenCalledOnce();
  });

  it("keeps a new input live when the old context closes late", async () => {
    const runtime = installRuntime();
    await updateAudioVizChannel("chain", { enabled: true, source: "microphone" });
    const closing = Promise.withResolvers<void>();
    runtime.close.mockReturnValueOnce(closing.promise);
    const stopping = updateAudioVizChannel("chain", { enabled: false });
    await updateAudioVizChannel("chain", { enabled: true, source: "display" });
    closing.resolve();
    await stopping;
    runtime.endedListeners[0]?.();
    expect(getAudioVizSnapshot("chain")).toMatchObject({
      status: "live",
      enabled: true,
      source: "display",
    });
    expect(runtime.stop).toHaveBeenCalledOnce();
  });

  it("wakes a context that starts suspended", async () => {
    const { AudioContextCtor } = installRuntime();
    const resume = vi.fn().mockResolvedValue(undefined);
    class Suspended extends AudioContextCtor {
      state = "suspended";
      resume = resume;
    }
    Object.defineProperty(window, "AudioContext", { configurable: true, value: Suspended });
    await updateAudioVizChannel("chain", { enabled: true, source: "microphone" });
    expect(resume).toHaveBeenCalledOnce();
    await updateAudioVizChannel("chain", { enabled: false });
  });

  it("reports display capture without audio as an actionable error", async () => {
    const runtime = installRuntime({ audioTracks: 0 });
    await updateAudioVizChannel("screensaver", { enabled: true, source: "display" });

    expect(runtime.getDisplayMedia).toHaveBeenCalledWith({ audio: true, video: true });
    expect(runtime.stop).toHaveBeenCalled();
    expect(getAudioVizSnapshot("screensaver")).toMatchObject({
      enabled: false,
      status: "error",
      error: expect.stringContaining("No audio track"),
    });
  });

  it("normalizes capture failures, including non-Error browser rejections", async () => {
    installRuntime({ mediaError: "denied" });
    await updateAudioVizChannel("chain", { enabled: true, source: "microphone", deviceId: null });
    expect(getAudioVizSnapshot("chain")).toMatchObject({
      enabled: false,
      status: "error",
      error: "Failed to start audio capture.",
    });
  });

  it("uses the prefixed AudioContext constructor when that is all the browser exposes", async () => {
    const runtime = installRuntime();
    delete (window as unknown as { AudioContext?: typeof AudioContext }).AudioContext;
    Object.defineProperty(window, "webkitAudioContext", {
      configurable: true,
      value: runtime.AudioContextCtor,
    });

    await updateAudioVizChannel("chain", { enabled: true, source: "microphone" });

    expect(getAudioVizSnapshot("chain")).toMatchObject({ enabled: true, status: "live" });
    expect(runtime.getUserMedia).toHaveBeenCalledOnce();
  });

  it("stops the granted stream and reports when AudioContext is unavailable", async () => {
    const runtime = installRuntime();
    delete (window as unknown as { AudioContext?: typeof AudioContext }).AudioContext;
    delete (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

    await updateAudioVizChannel("chain", { enabled: true, source: "microphone" });

    expect(runtime.stop).toHaveBeenCalledOnce();
    expect(getAudioVizSnapshot("chain")).toMatchObject({
      enabled: false,
      status: "error",
      error: "AudioContext is not available in this browser.",
    });
  });
});

describe("global modulation pub/sub", () => {
  it("stores and retrieves the global modulation per channel", () => {
    const modulation: GlobalAudioVizModulation = {
      connections: [{ metric: "beat", target: "amount", weight: 0.5 }],
      normalizedMetrics: [],
    };
    setGlobalAudioVizModulation("chain", modulation);
    expect(getGlobalAudioVizModulation("chain")).toEqual(modulation);
    setGlobalAudioVizModulation("chain", null);
    expect(getGlobalAudioVizModulation("chain")).toBeNull();
  });

  it("notifies subscribers when the modulation changes", () => {
    const seen: string[] = [];
    const unsubscribe = subscribeGlobalAudioVizModulation((channel) => seen.push(channel));
    setGlobalAudioVizModulation("screensaver", { connections: [], normalizedMetrics: [] });
    setGlobalAudioVizModulation("screensaver", null);
    unsubscribe();
    setGlobalAudioVizModulation("screensaver", { connections: [], normalizedMetrics: [] });
    expect(seen).toEqual(["screensaver", "screensaver"]);
    // Reset
    setGlobalAudioVizModulation("chain", null);
    setGlobalAudioVizModulation("screensaver", null);
  });

  it("forwards frame change events through subscribeAudioViz", () => {
    const seen: string[] = [];
    const unsubscribe = subscribeAudioViz((channel) => seen.push(channel));
    // setGlobalAudioVizModulation emits on the frame channel too
    setGlobalAudioVizModulation("chain", { connections: [], normalizedMetrics: [] });
    unsubscribe();
    expect(seen).toContain("chain");
    setGlobalAudioVizModulation("chain", null);
  });
});

import { resetAudioVizTempo, tapDownbeat } from "utils/audioVizBridge";

describe("resetAudioVizTempo", () => {
  it("resolves without error when the channel has no active runtime", async () => {
    await expect(resetAudioVizTempo("chain")).resolves.toBeUndefined();
  });

  it("clears detectedBpm in the snapshot", async () => {
    await resetAudioVizTempo("chain");
    const snapshot = getAudioVizSnapshot("chain");
    expect(snapshot.detectedBpm).toBeNull();
    expect(snapshot.rawMetrics.beat).toBe(0);
    expect(snapshot.rawMetrics.tempoPhase).toBe(0);
  });

  it("optionally clears bpmOverride when requested", async () => {
    await resetAudioVizTempo("chain", { clearOverride: true });
    expect(getAudioVizSnapshot("chain").bpmOverride).toBeNull();
  });

  it("preserves and republishes a positive override by default", async () => {
    await updateAudioVizChannel("chain", { bpmOverride: 120 });
    await resetAudioVizTempo("chain");

    const snapshot = getAudioVizSnapshot("chain");
    expect(snapshot.bpmOverride).toBe(120);
    expect(snapshot.detectedBpm).toBe(120);
    expect(snapshot.metrics.bpm).toBe(0.5);
  });
});

describe("tapDownbeat", () => {
  it("emits a change notification on the audio-viz channel", () => {
    const seen: string[] = [];
    const unsubscribe = subscribeAudioViz((channel) => seen.push(channel));
    tapDownbeat("chain");
    unsubscribe();
    expect(seen).toContain("chain");
  });
});
