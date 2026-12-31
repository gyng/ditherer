import { t } from "@src/i18n";
import { createOfflineVideoEncoder } from "./offlineVideoEncode";
import { createFrameProgress } from "./exportProgress";
import { renderVideoFrames, type FrameSink, type VideoFrameSource } from "./renderVideoFrames";

type ReliableVideoExportOptions = {
  source: VideoFrameSource;
  /** `null` keeps the frames of the source. */
  fps: number | null;
  bitrate: number | undefined;
  startSec: number;
  endSec: number;
  includeAudio: boolean;
  isAborted: () => boolean;
  updateProgress: (message: string, value?: number | null) => void;
  showFrame?: (frame: HTMLCanvasElement) => void;
};

export type ReliableVideoResult = {
  blob: Blob;
  frameCount: number;
  aborted: boolean;
  audioUnavailable: boolean;
  inexact: string | null;
};

/** Renders a video file to WebM without playing it, so a slow filter cannot drop frames. */
export const runReliableVideoExport = async ({
  source,
  fps,
  bitrate,
  startSec,
  endSec,
  includeAudio,
  isAborted,
  updateProgress,
  showFrame,
}: ReliableVideoExportOptions): Promise<ReliableVideoResult | null> => {
  updateProgress(t("Reading the source"), 0.02);
  const { sink, frameCount, aborted, inexact } = await renderVideoFrames({
    ...source,
    startSec,
    endSec,
    rate: fps === null ? "source" : { fps },
    isAborted,
    onProgress: createFrameProgress(updateProgress),
    showFrame,
    createSink: async ({ width, height, startSec: firstSec, frameRate, hasSound }) => {
      const encoder = await createOfflineVideoEncoder({
        width,
        height,
        fps: frameRate,
        bitrate,
        durationUs: Math.round((endSec - firstSec) * 1_000_000),
        startTimeSec: firstSec,
        sourceVideo: source.video,
        includeAudio: includeAudio && hasSound !== false,
        isAborted,
        onProgress: (message: string) => updateProgress(message, 0.94),
      });
      return {
        encoder,
        addFrame: ({ canvas, timestampUs, durationUs }) =>
          encoder.addFrame({
            pixels: canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data,
            width: canvas.width,
            height: canvas.height,
            timestampUs,
            durationUs,
          }),
        dispose: encoder.dispose,
      } satisfies FrameSink & Record<string, unknown>;
    },
  });
  if (!sink) return null;
  if (frameCount === 0) {
    sink.dispose();
    return null;
  }
  updateProgress(t("Encoding video"), 0.92);
  const { blob } = await sink.encoder.finalize();
  return {
    blob,
    frameCount,
    aborted,
    audioUnavailable: sink.encoder.audioUnavailableReason !== null,
    inexact,
  };
};
