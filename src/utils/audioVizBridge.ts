import { pictureFrame, cancelPictureFrame } from "utils/pictureFrames";
import {
  SPECTRUM_MAX_DB,
  SPECTRUM_MIN_DB,
  computeAdaptiveRange,
  createAudioAnalysis,
} from "./audioAnalysis";
import {
  openAudioSource,
  STEADY_BEAT_BPM,
  type AudioVizSource,
  type OpenAudioSource,
} from "./audioSources";

export type AudioVizChannel = "chain" | "screensaver";
export type { AudioVizSource };
export const MACROS = ["macro1", "macro2", "macro3", "macro4"] as const;
export type Macro = (typeof MACROS)[number];
export type AudioVizMetric =
  | Macro
  | "level"
  | "bass"
  | "mid"
  | "treble"
  | "pulse"
  | "beat"
  | "bpm"
  | "beatHold"
  | "onset"
  | "spectralCentroid"
  | "spectralFlux"
  | "bandRatio"
  | "stereoWidth"
  | "stereoBalance"
  | "zeroCrossing"
  | "subKick"
  | "bassEnvelope"
  | "midEnvelope"
  | "trebleEnvelope"
  | "peakDecay"
  | "roughness"
  | "harmonic"
  | "percussive"
  | "tempoPhase"
  | "barPhase"
  | "barBeat"
  | "beatConfidence";

export type AudioVizConnection = {
  metric: AudioVizMetric;
  target: string;
  weight: number;
  /** Switched off, but kept with its weight. */
  muted?: boolean;
};

export type EntryAudioModulation = {
  connections: AudioVizConnection[];
  normalizedMetrics?: AudioVizMetric[];
};

export type GlobalAudioVizModulation = EntryAudioModulation;

export type AudioVizChannelConfig = {
  enabled: boolean;
  source: AudioVizSource;
  normalize: boolean;
  // When true, ask the browser to run automatic gain control on the input
  // stream (via the `autoGainControl` MediaTrackConstraint). This is a
  // hardware-level AGC riding the raw signal before any metric is
  // computed — different from `normalize`, which scales per-metric
  // adaptive ranges. Off by default so loud inputs stay loud.
  autoGainInput: boolean;
  deviceId: string | null;
  /** What the "file" source plays. */
  file?: File | null;
  bpmOverride: number | null;
};

export type AudioVizMetricValues = Record<AudioVizMetric, number>;

export type TempoStatus = "idle" | "warmup" | "silent" | "searching" | "locked";

export type AudioVizSnapshot = AudioVizChannelConfig & {
  showClock?: { bpm: number; limit: number; seconds: number; beats: number; bar: number };
  status: "idle" | "connecting" | "live" | "error";
  error: string | null;
  deviceLabel: string | null;
  detectedBpm: number | null;
  tempoStatus: TempoStatus;
  tempoWarmupProgress: number;
  rawMetrics: AudioVizMetricValues;
  normalizedMetrics: AudioVizMetricValues;
  metrics: AudioVizMetricValues;
};

type ChannelRuntime = {
  snapshot: AudioVizSnapshot;
  opened: OpenAudioSource | null;
  audioContext: AudioContext | null;
  analyser: AnalyserNode | null;
  leftAnalyser: AnalyserNode | null;
  rightAnalyser: AnalyserNode | null;
  splitter: ChannelSplitterNode | null;
  frameHandle: number | null;
  analysis: ReturnType<typeof createAudioAnalysis>;
  normalizerLow: Partial<Record<AudioVizMetric, number>>;
  normalizerHigh: Partial<Record<AudioVizMetric, number>>;
  requestToken: number;
};

export const METRIC_KEYS: AudioVizMetric[] = [
  "level",
  "bass",
  "mid",
  "treble",
  "pulse",
  "beat",
  "bpm",
  "beatHold",
  "onset",
  "spectralCentroid",
  "spectralFlux",
  "bandRatio",
  "stereoWidth",
  "stereoBalance",
  "zeroCrossing",
  "subKick",
  "bassEnvelope",
  "midEnvelope",
  "trebleEnvelope",
  "peakDecay",
  "roughness",
  "harmonic",
  "percussive",
  "tempoPhase",
  "barPhase",
  "barBeat",
  "beatConfidence",
  ...MACROS,
];

const emptyMetrics = (): AudioVizMetricValues =>
  Object.fromEntries(METRIC_KEYS.map((metric) => [metric, 0])) as AudioVizMetricValues;

const defaultSnapshot = (): AudioVizSnapshot => ({
  enabled: false,
  source: "microphone",
  normalize: false,
  autoGainInput: false,
  deviceId: null,
  bpmOverride: null,
  status: "idle",
  error: null,
  deviceLabel: null,
  detectedBpm: null,
  tempoStatus: "idle",
  tempoWarmupProgress: 0,
  rawMetrics: emptyMetrics(),
  normalizedMetrics: emptyMetrics(),
  metrics: emptyMetrics(),
});

const makeRuntime = (): ChannelRuntime => ({
  snapshot: defaultSnapshot(),
  opened: null,
  audioContext: null,
  analyser: null,
  leftAnalyser: null,
  rightAnalyser: null,
  splitter: null,
  frameHandle: null,
  analysis: createAudioAnalysis(),
  normalizerLow: {},
  normalizerHigh: {},
  requestToken: 0,
});

const eventTarget = new EventTarget();
let activeChannel: AudioVizChannel = "chain";
let openVideo: HTMLVideoElement | null = null;
const runtimes: Record<AudioVizChannel, ChannelRuntime> = {
  chain: makeRuntime(),
  screensaver: makeRuntime(),
};
const globalModulations: Record<AudioVizChannel, GlobalAudioVizModulation | null> = {
  chain: null,
  screensaver: null,
};

const emitChange = (channel: AudioVizChannel) => {
  eventTarget.dispatchEvent(new CustomEvent<AudioVizChannel>("change", { detail: channel }));
};

// Run the signal layer before notifying mapping consumers. A synthetic clock
// frame must never feed itself back into the analyser.
let onInput: (() => void) | undefined;
export function connectSignals(read: () => void) {
  onInput = read;
  read();
  return () => {
    if (onInput === read) onInput = undefined;
  };
}
const updateSnapshot = (channel: AudioVizChannel, partial: Partial<AudioVizSnapshot>) => {
  runtimes[channel].snapshot = { ...runtimes[channel].snapshot, ...partial };
  if (channel === activeChannel) onInput?.();
  emitChange(channel);
};

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));
const BPM_NORMALIZATION_MAX = 240;
const normalizeMetric = (
  runtime: ChannelRuntime,
  metric: AudioVizMetric,
  value: number,
  elapsed: number,
) => {
  const { normalized, low, high } = computeAdaptiveRange(
    value,
    runtime.normalizerLow[metric],
    runtime.normalizerHigh[metric],
    elapsed,
  );
  runtime.normalizerLow[metric] = low;
  runtime.normalizerHigh[metric] = high;
  return normalized;
};

const stopRuntime = async (channel: AudioVizChannel) => {
  const runtime = runtimes[channel];
  if (runtime.frameHandle != null) {
    cancelPictureFrame(runtime.frameHandle);
    runtime.frameHandle = null;
  }
  runtime.analyser?.disconnect();
  runtime.leftAnalyser?.disconnect();
  runtime.rightAnalyser?.disconnect();
  runtime.splitter?.disconnect();
  runtime.opened?.close();
  // Detach before waiting. A second request can already be starting the next input.
  const source = runtime.snapshot.source;
  const normalize = runtime.snapshot.normalize;
  const autoGainInput = runtime.snapshot.autoGainInput;
  const { deviceId, file } = runtime.snapshot;
  const bpmOverride = runtime.snapshot.bpmOverride;
  const requestToken = runtime.requestToken;
  runtimes[channel] = {
    ...makeRuntime(),
    requestToken,
    snapshot: {
      ...defaultSnapshot(),
      source,
      normalize,
      autoGainInput,
      deviceId,
      file: file ?? null,
      bpmOverride,
      enabled: false,
      status: "idle",
    },
  };
  if (runtime.audioContext) await runtime.audioContext.close().catch(() => {});
};

export const tapDownbeat = (channel: AudioVizChannel) => {
  runtimes[channel].analysis.tap(performance.now());
  emitChange(channel);
};

/** The steady beat always has a tempo; the others only when it is set by hand. */
const tempoOverride = ({ source, bpmOverride }: AudioVizChannelConfig) =>
  bpmOverride ?? (source === "beat" ? STEADY_BEAT_BPM : null);

const createContext = () => {
  const AudioContextCtor =
    window.AudioContext ||
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextCtor) throw new Error("AudioContext is not available in this browser.");
  return new AudioContextCtor();
};

const startMeterLoop = (channel: AudioVizChannel) => {
  const { analyser, leftAnalyser, rightAnalyser, audioContext } = runtimes[channel];
  if (!analyser || !leftAnalyser || !rightAnalyser || !audioContext) return;

  const spectrum = new Uint8Array(analyser.frequencyBinCount);
  const time = new Uint8Array(analyser.fftSize);
  const left = new Uint8Array(leftAnalyser.fftSize);
  const right = new Uint8Array(rightAnalyser.fftSize);
  let lastAt = performance.now();

  const frame = () => {
    const current = runtimes[channel];
    if (!current.analyser) return;
    const now = performance.now();
    analyser.getByteFrequencyData(spectrum);
    analyser.getByteTimeDomainData(time);
    leftAnalyser.getByteTimeDomainData(left);
    rightAnalyser.getByteTimeDomainData(right);

    const bpmOverride = tempoOverride(current.snapshot);
    const result = current.analysis.process({
      now,
      spectrum,
      time,
      left,
      right,
      sampleRate: audioContext.sampleRate,
      bpmOverride,
    });
    const rawMetrics: AudioVizMetricValues = {
      ...result.metrics,
      macro1: 0,
      macro2: 0,
      macro3: 0,
      macro4: 0,
    };
    const normalizedMetrics = Object.fromEntries(
      METRIC_KEYS.map((metric) => [
        metric,
        normalizeMetric(current, metric, rawMetrics[metric], now - lastAt),
      ]),
    ) as AudioVizMetricValues;
    lastAt = now;

    let tempoStatus: TempoStatus;
    if (bpmOverride != null && bpmOverride > 0) tempoStatus = "locked";
    else if (!result.isAudible) tempoStatus = "silent";
    else if (result.detectedBpm !== null) tempoStatus = "locked";
    else tempoStatus = result.warmupProgress < 1 ? "warmup" : "searching";

    updateSnapshot(channel, {
      status: "live",
      error: null,
      detectedBpm: result.detectedBpm,
      tempoStatus,
      tempoWarmupProgress: result.warmupProgress,
      rawMetrics,
      normalizedMetrics,
      metrics: current.snapshot.normalize ? normalizedMetrics : rawMetrics,
    });

    current.frameHandle = pictureFrame(frame);
  };

  runtimes[channel].frameHandle = pictureFrame(frame);
};

const startRuntime = async (channel: AudioVizChannel) => {
  const requestToken = runtimes[channel].requestToken + 1;
  runtimes[channel].requestToken = requestToken;
  const initialSnapshot = runtimes[channel].snapshot;
  const { enabled, source, normalize, autoGainInput, deviceId, file } = initialSnapshot;
  await stopRuntime(channel);

  if (runtimes[channel].requestToken !== requestToken) return;

  if (!enabled) {
    updateSnapshot(channel, {
      enabled: false,
      status: "idle",
      error: null,
      detectedBpm: null,
      tempoStatus: "idle",
      tempoWarmupProgress: 0,
      rawMetrics: emptyMetrics(),
      normalizedMetrics: emptyMetrics(),
      metrics: emptyMetrics(),
      normalize,
    });
    return;
  }

  updateSnapshot(channel, { enabled: true, status: "connecting", error: null, normalize });

  try {
    if (source === "file") {
      // One file heard twice, out of step, would be noise.
      const other = channel === "chain" ? "screensaver" : "chain";
      if (runtimes[other].snapshot.enabled && runtimes[other].snapshot.source === "file") {
        await updateAudioVizChannel(other, { enabled: false });
      }
    }
    const { context: audioContext, opened } = await openAudioSource(
      {
        source,
        deviceId,
        autoGainInput,
        file: file ?? null,
        video: openVideo,
        bpm: tempoOverride(initialSnapshot) ?? STEADY_BEAT_BPM,
      },
      createContext,
    );
    if (runtimes[channel].requestToken !== requestToken) {
      opened.close();
      void audioContext.close().catch(() => {});
      return;
    }
    // stopRuntime also owns cleanup if any of the connections below fail.
    const runtime = runtimes[channel];
    runtime.opened = opened;
    runtime.audioContext = audioContext;
    const analyser = audioContext.createAnalyser();
    analyser.fftSize = 2048;
    analyser.minDecibels = SPECTRUM_MIN_DB;
    analyser.maxDecibels = SPECTRUM_MAX_DB;
    // The browser smooths per read, which depends on the frame rate. The analysis does its own.
    analyser.smoothingTimeConstant = 0;

    const leftAnalyser = audioContext.createAnalyser();
    leftAnalyser.fftSize = 1024;
    const rightAnalyser = audioContext.createAnalyser();
    rightAnalyser.fftSize = 1024;

    const sourceNode = opened.node;
    const splitter = audioContext.createChannelSplitter(2);
    sourceNode.connect(analyser);
    // Copies a mono input to both sides. The splitter alone would leave the right one silent.
    const stereo = audioContext.createGain();
    stereo.channelCount = 2;
    stereo.channelCountMode = "explicit";
    sourceNode.connect(stereo);
    stereo.connect(splitter);
    splitter.connect(leftAnalyser, 0);
    splitter.connect(rightAnalyser, 1);

    runtime.analyser = analyser;
    runtime.leftAnalyser = leftAnalyser;
    runtime.rightAnalyser = rightAnalyser;
    runtime.splitter = splitter;

    updateSnapshot(channel, {
      enabled: true,
      source,
      normalize,
      deviceId: (source === "microphone" && opened.deviceId) || runtime.snapshot.deviceId,
      deviceLabel: opened.label,
      status: "live",
      error: null,
    });

    // A video that is replaced ends its tracks, and the next one is picked up.
    for (const track of source === "video" ? [] : opened.tracks) {
      track.addEventListener(
        "ended",
        () => {
          if (runtimes[channel] !== runtime || !runtime.snapshot.enabled) return;
          void updateAudioVizChannel(channel, { enabled: false });
        },
        { once: true },
      );
    }

    // Contexts made without a click, as when a slideshow starts by itself, begin suspended.
    if (audioContext.state === "suspended") void audioContext.resume().catch(() => {});
    startMeterLoop(channel);
  } catch (error) {
    if (runtimes[channel].requestToken !== requestToken) return;
    const message = error instanceof Error ? error.message : "Failed to start audio capture.";
    await stopRuntime(channel);
    if (runtimes[channel].requestToken !== requestToken) return;
    updateSnapshot(channel, {
      enabled: false,
      source,
      normalize,
      deviceId,
      status: "error",
      error: message,
      deviceLabel: null,
      detectedBpm: null,
      tempoStatus: "idle",
      tempoWarmupProgress: 0,
      rawMetrics: emptyMetrics(),
      normalizedMetrics: emptyMetrics(),
      metrics: emptyMetrics(),
    });
  }
};

export const listAudioInputDevices = async () => {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((device) => device.kind === "audioinput");
};

if (typeof window !== "undefined") {
  (window as unknown as { __audioVizDebug: unknown }).__audioVizDebug = {
    getRuntime: (channel: AudioVizChannel = "chain") => runtimes[channel],
    getSnapshot: (channel: AudioVizChannel = "chain") => runtimes[channel].snapshot,
    sampleTime: (channel: AudioVizChannel = "chain") => {
      const analyser = runtimes[channel].analyser;
      if (!analyser) return { hasAnalyser: false };
      const buf = new Uint8Array(analyser.fftSize);
      analyser.getByteTimeDomainData(buf);
      let min = 255,
        max = 0,
        sumAbs = 0;
      for (let i = 0; i < buf.length; i++) {
        if (buf[i] < min) min = buf[i];
        if (buf[i] > max) max = buf[i];
        sumAbs += Math.abs(buf[i] - 128);
      }
      return { min, max, meanAbs: sumAbs / buf.length, sample: Array.from(buf.slice(0, 16)) };
    },
    trackSettings: (channel: AudioVizChannel = "chain") => {
      const tracks = runtimes[channel].opened?.tracks ?? [];
      return tracks.map((track) => ({
        label: track.label,
        enabled: track.enabled,
        muted: track.muted,
        readyState: track.readyState,
        settings: track.getSettings(),
      }));
    },
    contextState: (channel: AudioVizChannel = "chain") =>
      runtimes[channel].audioContext?.state ?? null,
    report: (channel: AudioVizChannel = "chain") => {
      const runtime = runtimes[channel];
      const analyser = runtime.analyser;
      const leftAnalyser = runtime.leftAnalyser;
      const rightAnalyser = runtime.rightAnalyser;
      let timeStats: Record<string, unknown> = { hasAnalyser: false };
      if (analyser) {
        const buf = new Uint8Array(analyser.fftSize);
        analyser.getByteTimeDomainData(buf);
        let min = 255,
          max = 0,
          sumAbs = 0;
        for (let i = 0; i < buf.length; i++) {
          if (buf[i] < min) min = buf[i];
          if (buf[i] > max) max = buf[i];
          sumAbs += Math.abs(buf[i] - 128);
        }
        timeStats = {
          hasAnalyser: true,
          min,
          max,
          meanAbs: +(sumAbs / buf.length).toFixed(2),
          firstBytes: Array.from(buf.slice(0, 8)),
        };
      }
      let stereoStats: Record<string, unknown> = { hasSplit: false };
      if (leftAnalyser && rightAnalyser) {
        const lt = new Uint8Array(leftAnalyser.fftSize);
        const rt = new Uint8Array(rightAnalyser.fftSize);
        leftAnalyser.getByteTimeDomainData(lt);
        rightAnalyser.getByteTimeDomainData(rt);
        let midSq = 0,
          sideSq = 0,
          lSq = 0,
          rSq = 0;
        for (let i = 0; i < lt.length; i++) {
          const l = (lt[i] - 128) / 128;
          const r = (rt[i] - 128) / 128;
          midSq += ((l + r) * 0.5) ** 2;
          sideSq += ((l - r) * 0.5) ** 2;
          lSq += l * l;
          rSq += r * r;
        }
        stereoStats = {
          hasSplit: true,
          leftRms: +Math.sqrt(lSq / lt.length).toFixed(4),
          rightRms: +Math.sqrt(rSq / rt.length).toFixed(4),
          midRms: +Math.sqrt(midSq / lt.length).toFixed(4),
          sideRms: +Math.sqrt(sideSq / lt.length).toFixed(4),
        };
      }
      const tracks = runtime.opened?.tracks ?? [];
      const snapshot = runtime.snapshot;
      return {
        channel,
        contextState: runtime.audioContext?.state ?? null,
        snapshot: {
          enabled: snapshot.enabled,
          source: snapshot.source,
          status: snapshot.status,
          error: snapshot.error,
          deviceLabel: snapshot.deviceLabel,
          detectedBpm: snapshot.detectedBpm,
          normalize: snapshot.normalize,
          rawLevel: +snapshot.rawMetrics.level.toFixed(4),
          rawBass: +snapshot.rawMetrics.bass.toFixed(4),
          rawStereoWidth: +snapshot.rawMetrics.stereoWidth.toFixed(4),
        },
        tracks: tracks.map((track) => ({
          label: track.label,
          enabled: track.enabled,
          muted: track.muted,
          readyState: track.readyState,
          channelCount: track.getSettings().channelCount,
          sampleRate: track.getSettings().sampleRate,
        })),
        analyser: timeStats,
        stereo: stereoStats,
        tempo: runtime.analysis.inspect(),
      };
    },
  };
}

export const requestMicPermissionAndList = async () => {
  if (!navigator.mediaDevices?.getUserMedia || !navigator.mediaDevices?.enumerateDevices) return [];
  let stream: MediaStream | null = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
  } catch {
    // Fall through to enumerateDevices which may still return something
  } finally {
    stream?.getTracks().forEach((track) => track.stop());
  }
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((device) => device.kind === "audioinput" && device.deviceId);
};

export const getAudioVizSnapshot = (channel: AudioVizChannel) => runtimes[channel].snapshot;

export const subscribeAudioViz = (listener: (channel: AudioVizChannel) => void) => {
  const handleChange = (event: Event) => {
    listener((event as CustomEvent<AudioVizChannel>).detail);
  };
  eventTarget.addEventListener("change", handleChange);
  return () => eventTarget.removeEventListener("change", handleChange);
};

export const updateAudioVizChannel = async (
  channel: AudioVizChannel,
  partial: Partial<AudioVizChannelConfig>,
) => {
  const shouldRestart =
    "enabled" in partial ||
    "source" in partial ||
    "deviceId" in partial ||
    "file" in partial ||
    "autoGainInput" in partial;
  updateSnapshot(channel, partial);
  if (shouldRestart) {
    await startRuntime(channel);
  } else if ("bpmOverride" in partial) {
    const { opened, snapshot } = runtimes[channel];
    opened?.setTempo?.(tempoOverride(snapshot) ?? STEADY_BEAT_BPM);
  }
};

/** Tells the "video" source what is open, now and whenever that changes. */
export const setAudioVizVideo = (video: HTMLVideoElement | null) => {
  if (video === openVideo) return;
  openVideo = video;
  for (const channel of ["chain", "screensaver"] as const) {
    const { source, enabled, status } = runtimes[channel].snapshot;
    // Tries again after a silent video too.
    if (source === "video" && (enabled || status === "error")) {
      void updateAudioVizChannel(channel, { enabled: true });
    }
  }
};

export const getAudioVizVideo = () => openVideo;

export const resetAudioVizTempo = async (
  channel: AudioVizChannel,
  options?: { clearOverride?: boolean },
) => {
  const runtime = runtimes[channel];
  runtime.analysis.resetTempo();
  runtime.normalizerLow = {};
  runtime.normalizerHigh = {};
  const clearOverride = options?.clearOverride ?? false;
  if (clearOverride) runtime.opened?.setTempo?.(STEADY_BEAT_BPM);
  const bpmOverride = clearOverride ? null : runtime.snapshot.bpmOverride;
  const bpmValue =
    bpmOverride != null && bpmOverride > 0 ? clamp01(bpmOverride / BPM_NORMALIZATION_MAX) : 0;
  updateSnapshot(channel, {
    ...(clearOverride ? { bpmOverride: null } : {}),
    detectedBpm: bpmOverride,
    rawMetrics: {
      ...runtime.snapshot.rawMetrics,
      beat: 0,
      bpm: bpmValue,
      beatHold: 0,
      tempoPhase: 0,
      beatConfidence: 0,
    },
    normalizedMetrics: {
      ...runtime.snapshot.normalizedMetrics,
      beat: 0,
      bpm: bpmValue,
      beatHold: 0,
      tempoPhase: 0,
      beatConfidence: 0,
    },
    metrics: {
      ...runtime.snapshot.metrics,
      beat: 0,
      bpm: bpmValue,
      beatHold: 0,
      tempoPhase: 0,
      beatConfidence: 0,
    },
  });
};

export const setActiveAudioVizChannel = (channel: AudioVizChannel) => {
  if (activeChannel === channel) return;
  activeChannel = channel;
  onInput?.();
  emitChange(channel);
};

export const getActiveAudioVizChannel = () => activeChannel;

// Only signal consumers see overrides. Input configuration, analysis and serialization
// keep reading the unmodified channel, even while the show overrides a signal.
let showSnapshot: AudioVizSnapshot | null = null;
export const setShowSnapshot = (next: AudioVizSnapshot | null, notify = false) => {
  const changed = Boolean(showSnapshot) !== Boolean(next);
  showSnapshot = next;
  if (changed || notify) emitChange(activeChannel);
};
const macroValues = { macro1: 0, macro2: 0, macro3: 0, macro4: 0 };
let mixed: AudioVizSnapshot | undefined, lastSource: AudioVizSnapshot | undefined;
export const setMacro = (key: Macro, value: number) => {
  if (!Number.isFinite(value)) return;
  macroValues[key] = Math.max(0, Math.min(1, value));
  mixed = undefined;
  emitChange("chain");
};
export const getSignalSnapshot = (channel: AudioVizChannel) => {
  if (channel === activeChannel && showSnapshot) return showSnapshot;
  const input = getAudioVizSnapshot(channel);
  if (channel !== "chain" || !MACROS.some((k) => macroValues[k])) return input;
  if (mixed && input === lastSource) return mixed;
  lastSource = input;
  const rawMetrics = { ...input.rawMetrics, ...macroValues },
    normalizedMetrics = { ...input.normalizedMetrics, ...macroValues };
  mixed = {
    ...input,
    rawMetrics,
    normalizedMetrics,
    metrics: input.normalize ? normalizedMetrics : rawMetrics,
  };
  return mixed;
};
export const getActiveAudioVizSnapshot = () => getSignalSnapshot(activeChannel);

export const getAudioVizMetricValue = (snapshot: AudioVizSnapshot, metric: AudioVizMetric) =>
  snapshot.metrics[metric] ?? 0;

export const getAudioVizMetricValueForMode = (
  snapshot: AudioVizSnapshot,
  metric: AudioVizMetric,
  normalized: boolean,
) => (normalized ? snapshot.normalizedMetrics[metric] : snapshot.rawMetrics[metric]) ?? 0;

export const getGlobalAudioVizModulation = (channel: AudioVizChannel) => globalModulations[channel];

const globalModulationTarget = new EventTarget();

export const subscribeGlobalAudioVizModulation = (listener: (channel: AudioVizChannel) => void) => {
  const handleChange = (event: Event) => {
    listener((event as CustomEvent<AudioVizChannel>).detail);
  };
  globalModulationTarget.addEventListener("change", handleChange);
  return () => globalModulationTarget.removeEventListener("change", handleChange);
};

/** False once the filter of an "entryId:option" target has left the chain. */
export const hasTarget = (chain: { id: string }[], target: string) =>
  !target.includes(":") || chain.some((entry) => target.startsWith(`${entry.id}:`));

export const setGlobalAudioVizModulation = (
  channel: AudioVizChannel,
  modulation: GlobalAudioVizModulation | null,
) => {
  globalModulations[channel] = modulation;
  emitChange(channel);
  globalModulationTarget.dispatchEvent(
    new CustomEvent<AudioVizChannel>("change", { detail: channel }),
  );
};

/** Whether live sound moves any setting of a filter now. */
export const followsSound = (entry: {
  id: string;
  enabled: boolean;
  audioMod?: EntryAudioModulation | null;
}) => {
  const { enabled, status } = getActiveAudioVizSnapshot();
  if (!entry.enabled || !enabled || status !== "live") return false;
  return [
    ...(entry.audioMod?.connections ?? []),
    ...(globalModulations[activeChannel]?.connections ?? []),
  ].some(({ target, weight, muted }) => !muted && weight !== 0 && hasTarget([entry], target));
};

/** Resolves on the next beat a channel hears, or at once when there is none to wait for. */
export const nextBeat = (channel: AudioVizChannel) =>
  new Promise<void>((resolve) => {
    const { detectedBpm, status } = getSignalSnapshot(channel);
    if (status !== "live" || !detectedBpm) {
      resolve();
      return;
    }
    const finish = () => {
      clearTimeout(timer);
      unsubscribe();
      resolve();
    };
    const timer = setTimeout(finish, 1500);
    const unsubscribe = subscribeAudioViz((changed) => {
      if (changed === channel && getSignalSnapshot(channel).rawMetrics.beat === 1) finish();
    });
  });
