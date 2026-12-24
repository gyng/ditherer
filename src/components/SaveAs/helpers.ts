export type RecordingFormat = {
  label: string;
  container: string;
  mimeType: string;
  ext: string;
};

export type ManagedVideoElement = HTMLVideoElement & { __manualPause?: boolean };
export type SourceVideoWithObjectUrl = HTMLVideoElement & { __objectUrl?: string };
export type VideoFrameMetadata = { mediaTime?: number };
export type VideoFrameCallbackVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (
    callback: (now: number, metadata: VideoFrameMetadata) => void,
  ) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
  captureStream?: (fps?: number) => MediaStream;
};

export type GifFrame = {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  delay: number;
};

export const makeFilename = (ext: string) => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return `ditherer-${stamp}.${ext}`;
};

export const canWriteClipboard = () =>
  typeof navigator !== "undefined" && navigator.clipboard != null;

export const quantizeGifDelay = (delayMs: number) =>
  Math.max(10, Math.round(Math.max(10, delayMs) / 10) * 10);

export const areFrameBuffersEqual = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
};

export const toGifBuffer = (data: Uint8ClampedArray) => new Uint8Array(data);

export const detectRecordingFormats = (): RecordingFormat[] => {
  const codecCandidates: { container: string; codec: string; mime: string; ext: string }[] = [
    { container: "webm", codec: "vp9", mime: "video/webm; codecs=vp9", ext: "webm" },
    { container: "webm", codec: "vp8", mime: "video/webm; codecs=vp8", ext: "webm" },
    { container: "webm", codec: "av1", mime: "video/webm; codecs=av01", ext: "webm" },
    { container: "mp4", codec: "h264", mime: "video/mp4; codecs=avc1", ext: "mp4" },
    { container: "mp4", codec: "h265", mime: "video/mp4; codecs=hvc1", ext: "mp4" },
  ];
  const fallbacks: { container: string; mime: string; ext: string }[] = [
    { container: "webm", mime: "video/webm", ext: "webm" },
    { container: "mp4", mime: "video/mp4", ext: "mp4" },
  ];

  const formats: RecordingFormat[] = [];
  const containersWithCodec = new Set<string>();

  for (const candidate of codecCandidates) {
    if (MediaRecorder.isTypeSupported(candidate.mime)) {
      formats.push({
        label: `${candidate.container} (${candidate.codec})`,
        container: candidate.container,
        mimeType: candidate.mime,
        ext: candidate.ext,
      });
      containersWithCodec.add(candidate.container);
    }
  }

  for (const fallback of fallbacks) {
    if (
      !containersWithCodec.has(fallback.container) &&
      MediaRecorder.isTypeSupported(fallback.mime)
    ) {
      formats.push({
        label: fallback.container,
        container: fallback.container,
        mimeType: fallback.mime,
        ext: fallback.ext,
      });
    }
  }

  return formats;
};

export const normalizeGifFrames = (framesToNormalize: GifFrame[]) => {
  const normalized: GifFrame[] = [];

  for (const frame of framesToNormalize) {
    const normalizedDelay = quantizeGifDelay(frame.delay);
    const previous = normalized[normalized.length - 1];
    if (
      previous &&
      previous.width === frame.width &&
      previous.height === frame.height &&
      areFrameBuffersEqual(previous.data, frame.data)
    ) {
      previous.delay = quantizeGifDelay(previous.delay + normalizedDelay);
      continue;
    }
    normalized.push({ ...frame, delay: normalizedDelay });
  }

  return normalized;
};

export const downloadBlob = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
};

export const copyBlobToClipboard = async (blob: Blob) => {
  await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
};

export const formatTime = (secs: number) => {
  const m = Math.floor(secs / 60);
  const ss = secs % 60;
  return `${String(m).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
};

export const formatEta = (ms: number) => {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return mins > 0 ? `${mins}m ${String(secs).padStart(2, "0")}s` : `${secs}s`;
};

/** For an export that was stopped with something to show for it. */
export const stoppedAfter = (frames: number) =>
  `Stopped after ${countFrames(frames)}. Save keeps that part.`;

export const formatSize = (bytes: number) =>
  bytes < 1_000_000
    ? `${Math.max(1, Math.round(bytes / 1000))} KB`
    : `${(bytes / 1_000_000).toFixed(1)} MB`;

export const countFrames = (count: number) => `${count} ${count === 1 ? "frame" : "frames"}`;
