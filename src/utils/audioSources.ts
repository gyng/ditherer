import { isLiveVideo } from "./liveVideo";

export type AudioVizSource = "microphone" | "display" | "video" | "file" | "beat";

export type OpenAudioSource = {
  node: AudioNode;
  label: string;
  deviceId?: string;
  /** The tracks heard, whose end means the source is gone. */
  tracks: MediaStreamTrack[];
  setTempo?: (bpm: number) => void;
  close: () => void;
};

export type AudioSourceConfig = {
  source: AudioVizSource;
  deviceId: string | null;
  autoGainInput: boolean;
  file: File | null;
  video: HTMLVideoElement | null;
  bpm: number;
};

export const STEADY_BEAT_BPM = 120;

type CapturableVideo = HTMLVideoElement & { captureStream?: () => MediaStream };

/** Whether the browser lets a page listen to a video it is playing. */
export const canHearVideo = (video: HTMLVideoElement | null) =>
  isLiveVideo(video) ||
  (typeof HTMLVideoElement !== "undefined" && "captureStream" in HTMLVideoElement.prototype);

const fromStream = (
  context: AudioContext,
  stream: MediaStream,
  fallbackLabel: string,
): OpenAudioSource => {
  const track = stream.getAudioTracks()[0];
  const deviceId = track?.getSettings?.().deviceId;
  const node = context.createMediaStreamSource(stream);
  return {
    node,
    label: track?.label || fallbackLabel,
    ...(typeof deviceId === "string" ? { deviceId } : {}),
    tracks: stream.getTracks(),
    close: () => {
      node.disconnect();
      for (const each of stream.getTracks()) each.stop();
    },
  };
};

const openMicrophone = (deviceId: string | null, autoGainInput: boolean) =>
  navigator.mediaDevices.getUserMedia({
    audio: {
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
      echoCancellation: false,
      noiseSuppression: false,
      // Browser-side AGC. `normalize` handles per-metric software range;
      // this rides the raw input level before any metric is computed.
      autoGainControl: autoGainInput,
      channelCount: { ideal: 2 },
    },
    video: false,
  });

const openSharedAudio = async () => {
  const stream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
  if (stream.getAudioTracks().length === 0) {
    stream.getTracks().forEach((track) => track.stop());
    throw new Error("No audio track was shared. Choose a tab/window with audio enabled.");
  }
  return stream;
};

/** The sound of the open video or shared screen, which plays on as before. */
const openVideoSound = async (video: CapturableVideo | null) => {
  if (!video) throw new Error("Open a video or share a screen first.");
  // Its tracks appear once it has data.
  if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 3000);
      video.addEventListener("loadeddata", () => (clearTimeout(timer), resolve()), { once: true });
    });
  }
  const stream = isLiveVideo(video) ? (video.srcObject as MediaStream) : video.captureStream?.();
  // Copies, so that to stop listening does not stop what is on screen.
  const tracks = stream?.getAudioTracks().map((track) => track.clone()) ?? [];
  // Listening to a file captures its picture as well, for as long as that is on.
  if (!isLiveVideo(video)) stream?.getTracks().forEach((track) => track.stop());
  if (tracks.length === 0) throw new Error("What is open has no sound.");
  return new MediaStream(tracks);
};

const openFile = async (context: AudioContext, file: File | null): Promise<OpenAudioSource> => {
  if (!file) throw new Error("Choose an audio file.");
  const url = URL.createObjectURL(file);
  const element = new Audio(url);
  element.loop = true;
  let node: MediaElementAudioSourceNode | undefined;
  const close = () => {
    node?.disconnect();
    element.pause();
    element.removeAttribute("src");
    URL.revokeObjectURL(url);
  };
  try {
    node = context.createMediaElementSource(element);
    node.connect(context.destination);
    await element.play();
  } catch (error) {
    close();
    throw error instanceof DOMException && error.name === "NotAllowedError"
      ? new Error("Turn on Listen to play the file.")
      : new Error("This file could not be played.");
  }
  return { node, label: file.name, tracks: [], close };
};

/** One bar at 120 BPM: a kick on each beat, hats between, and a slow swell. */
const createBar = (context: AudioContext) => {
  const { sampleRate } = context;
  const beat = sampleRate / 2;
  const buffer = context.createBuffer(1, beat * 4, sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i += 1) {
    const seconds = i / sampleRate;
    const sinceKick = (i % beat) / sampleRate;
    const sinceHat = ((i + beat / 2) % beat) / sampleRate;
    const kick = Math.sin(2 * Math.PI * (50 * sinceKick + 4 * (1 - Math.exp(-sinceKick * 30))));
    const accent = i < beat ? 0.7 : 0.5;
    const swell = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / samples.length);
    samples[i] =
      accent * kick * Math.exp(-sinceKick * 9) +
      0.15 * (Math.random() * 2 - 1) * Math.exp(-sinceHat * 40) +
      0.1 * swell * Math.sin(2 * Math.PI * 440 * seconds);
  }
  return buffer;
};

/** A beat to move settings by when there is nothing to listen to. It is not played aloud. */
const openSteadyBeat = (context: AudioContext, bpm: number): OpenAudioSource => {
  const node = context.createBufferSource();
  node.buffer = createBar(context);
  node.loop = true;
  const setTempo = (next: number) => {
    node.playbackRate.value = next / STEADY_BEAT_BPM;
  };
  setTempo(bpm);
  node.start();
  return {
    node,
    label: "Steady beat",
    tracks: [],
    setTempo,
    close: () => {
      node.stop();
      node.disconnect();
    },
  };
};

/** `createContext` runs once access is granted, so a refusal leaves nothing behind. */
export const openAudioSource = async (
  config: AudioSourceConfig,
  createContext: () => AudioContext,
): Promise<{ context: AudioContext; opened: OpenAudioSource }> => {
  const { source } = config;
  if (source === "file" || source === "beat") {
    const context = createContext();
    try {
      const opened =
        source === "file"
          ? await openFile(context, config.file)
          : openSteadyBeat(context, config.bpm);
      return { context, opened };
    } catch (error) {
      void context.close().catch(() => {});
      throw error;
    }
  }
  const stream = await (source === "display"
    ? openSharedAudio()
    : source === "video"
      ? openVideoSound(config.video)
      : openMicrophone(config.deviceId, config.autoGainInput));
  let context: AudioContext | undefined;
  try {
    context = createContext();
    const label = { display: "Shared audio", video: "Video sound", microphone: "Microphone" };
    const opened = fromStream(context, stream, label[source]);
    // The tracks of a video are named by the browser, not for people.
    return { context, opened: source === "video" ? { ...opened, label: label.video } : opened };
  } catch (error) {
    void context?.close().catch(() => {});
    stream.getTracks().forEach((track) => track.stop());
    throw error;
  }
};
