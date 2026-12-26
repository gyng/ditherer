import type { RecordingFormat, VideoFrameCallbackVideo } from "../helpers";

type RefLike<T> = {
  current: T;
};

interface StartCanvasRecordingOptions {
  sourceCanvas: HTMLCanvasElement;
  sourceVideo: VideoFrameCallbackVideo | null;
  includeVideoAudio: boolean;
  fps: number | undefined;
  recordingFormat: RecordingFormat | null;
  autoBitrate: boolean;
  bitrateMbps: number;
  mediaRecorderRef: RefLike<MediaRecorder | null>;
  streamRef: RefLike<MediaStream | null>;
  chunksRef: RefLike<BlobPart[]>;
  onBlobReady: (blob: Blob) => void;
  onStart?: () => void;
  onStop?: () => void;
}

interface StartRealtimeLoopRecordingOptions extends Omit<
  StartCanvasRecordingOptions,
  "sourceVideo"
> {
  video: HTMLVideoElement;
  /** The part that repeats, in seconds, when it is not all of it. */
  start?: number | undefined;
  end?: number | undefined;
  sourceVideo: VideoFrameCallbackVideo | null;
  timerRef: RefLike<number | null>;
  setCapturing: (value: boolean) => void;
  setRecordingTime: (value: number | ((previous: number) => number)) => void;
  clearRecordedResult: () => void;
}

export const buildRecorderOptions = (
  recordingFormat: RecordingFormat | null,
  autoBitrate: boolean,
  bitrateMbps: number,
): MediaRecorderOptions => {
  const recorderOpts: MediaRecorderOptions = {
    mimeType: recordingFormat?.mimeType || "video/webm",
  };
  if (!autoBitrate) {
    recorderOpts.videoBitsPerSecond = bitrateMbps * 1_000_000;
  }
  return recorderOpts;
};

export const getLoopStopDelayMs = (durationSec: number, playbackRate: number) =>
  (durationSec / (playbackRate || 1)) * 1000 + 200;

const nextAnimationFrame = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

export const startCanvasRecording = ({
  sourceCanvas,
  sourceVideo,
  includeVideoAudio,
  fps,
  recordingFormat,
  autoBitrate,
  bitrateMbps,
  mediaRecorderRef,
  streamRef,
  chunksRef,
  onBlobReady,
  onStart,
  onStop,
}: StartCanvasRecordingOptions) => {
  const stream = fps != null ? sourceCanvas.captureStream(fps) : sourceCanvas.captureStream();
  const release = () => {
    stream.getTracks().forEach((track) => track.stop());
    if (streamRef.current === stream) streamRef.current = null;
  };
  let recorder: MediaRecorder;
  try {
    if (includeVideoAudio && sourceVideo?.captureStream) {
      const videoStream =
        fps != null ? sourceVideo.captureStream(fps) : sourceVideo.captureStream();
      if (videoStream) {
        try {
          videoStream.getAudioTracks().forEach((track) => stream.addTrack(track.clone()));
        } finally {
          videoStream.getTracks().forEach((track) => track.stop());
        }
      }
    }
    recorder = new MediaRecorder(
      stream,
      buildRecorderOptions(recordingFormat, autoBitrate, bitrateMbps),
    );
    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (event) => chunks.push(event.data);
    recorder.onstop = () => {
      release();
      // The last data and stop events may arrive after another recording started.
      if (mediaRecorderRef.current !== recorder) return;
      mediaRecorderRef.current = null;
      onBlobReady(new Blob(chunks, { type: recordingFormat?.mimeType || "video/webm" }));
      onStop?.();
    };
    recorder.start(100);
    mediaRecorderRef.current = recorder;
    streamRef.current = stream;
    chunksRef.current = chunks;
  } catch (error) {
    release();
    throw error;
  }
  onStart?.();
  return recorder;
};

export const startRealtimeLoopRecording = ({
  video,
  start = 0,
  end = video.duration,
  sourceCanvas,
  sourceVideo,
  includeVideoAudio,
  fps,
  recordingFormat,
  autoBitrate,
  bitrateMbps,
  mediaRecorderRef,
  streamRef,
  chunksRef,
  timerRef,
  setCapturing,
  setRecordingTime,
  clearRecordedResult,
  onBlobReady,
}: StartRealtimeLoopRecordingOptions) => {
  const startRecording = () => {
    const recorder = startCanvasRecording({
      sourceCanvas,
      sourceVideo,
      includeVideoAudio,
      fps,
      recordingFormat,
      autoBitrate,
      bitrateMbps,
      mediaRecorderRef,
      streamRef,
      chunksRef,
      onBlobReady,
      onStart: () => {
        setCapturing(true);
        setRecordingTime(0);
        clearRecordedResult();
        timerRef.current = window.setInterval(() => setRecordingTime((time) => time + 1), 1000);
      },
      onStop: () => {
        if (timerRef.current != null) {
          clearInterval(timerRef.current);
        }
        timerRef.current = null;
        setCapturing(false);
      },
    });

    let stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      video.removeEventListener("timeupdate", onTimeUpdate);
      if (recorder.state !== "inactive") {
        recorder.stop();
      }
    };
    let last = start;
    const onTimeUpdate = () => {
      // It is back at the start.
      if (video.currentTime < last - 0.05) stop();
      last = video.currentTime;
    };

    video.addEventListener("timeupdate", onTimeUpdate);
    // In case the start of the next loop is missed. Some files do not state their length.
    if (Number.isFinite(end))
      window.setTimeout(stop, getLoopStopDelayMs(end - start, video.playbackRate || 1));
  };

  const onSeeked = () => {
    video.removeEventListener("seeked", onSeeked);
    nextAnimationFrame()
      .then(nextAnimationFrame)
      .then(() => {
        startRecording();
        video.play().catch(() => {});
      });
  };

  video.pause();
  video.addEventListener("seeked", onSeeked);
  if (video.currentTime === start) {
    onSeeked();
  } else {
    video.currentTime = start;
  }
};
