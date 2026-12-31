import { t } from "@src/i18n";
import { createAnimatedPng } from "./animatedPng";
import { composeContactSheetBlob } from "./contactSheetExport";
import { canvasToBlob, encodeGifBlob, zipFrames } from "./exportArtifacts";
import { createFrameProgress } from "./exportProgress";
import { createGifFrames } from "./gifFrames";
import { captureLiveFrames } from "./liveFrameExport";
import {
  renderVideoFrames,
  type FrameSink,
  type RenderFrameForExport,
  type VideoFrameSource,
} from "./renderVideoFrames";
import { countFrames, stoppedAfter, type GifFrame } from "../helpers";

export type FrameFormat = "gif" | "apng" | "sequence" | "contact";
export type FrameResult = { format: FrameFormat; blob: Blob; note: string | null };

const NAMES: Record<FrameFormat, string> = {
  gif: "GIF",
  apng: "Animated PNG",
  sequence: "Image sequence",
  contact: "Contact sheet",
};

type EncodedFrames = { blob: Blob; note?: string; leftOut?: number };
type FrameEncoder = FrameSink & { finish: () => Promise<EncodedFrames> | EncodedFrames };

const createEncoder = (format: FrameFormat, columns: number): FrameEncoder => {
  if (format === "gif") {
    const gif = createGifFrames();
    return {
      addFrame: gif.addFrame,
      finish: async () => {
        const { frames, leftOut } = gif.finish();
        const blob = await encodeGifBlob(frames);
        return leftOut > 0
          ? {
              blob,
              leftOut,
              note: t(
                "GIF cannot play this fast, so it leaves out {leftOut} more. Animated PNG keeps them all.",
                { leftOut },
              ),
            }
          : { blob };
      },
    };
  }
  if (format === "apng") {
    let encoder: ReturnType<typeof createAnimatedPng> | null = null;
    return {
      addFrame: (frame) => {
        encoder ??= createAnimatedPng(frame.canvas.width, frame.canvas.height);
        encoder.addFrame(frame);
      },
      finish: () => ({ blob: encoder!.finish() }),
    };
  }
  if (format === "sequence") {
    // Packed as they come, as a long video would not fit in memory unpacked.
    const images: Blob[] = [];
    return {
      addFrame: async ({ canvas }) => {
        const blob = await canvasToBlob(canvas, "image/png");
        if (!blob) throw new Error("A frame could not be saved as PNG.");
        images.push(blob);
      },
      finish: async () => ({ blob: await zipFrames(images) }),
    };
  }
  const frames: GifFrame[] = [];
  return {
    addFrame: ({ canvas }) => {
      const { width, height } = canvas;
      const { data } = canvas.getContext("2d")!.getImageData(0, 0, width, height);
      frames.push({ data, width, height, delay: 0 });
    },
    finish: async () => ({ blob: await composeContactSheetBlob(frames, columns) }),
  };
};

type ExportFramesOptions = {
  format: FrameFormat;
  /** A video file, a still that filters animate, or whatever is playing. */
  source:
    | { kind: "video"; source: VideoFrameSource; startSec: number; endSec: number }
    | {
        kind: "still";
        input: HTMLCanvasElement;
        outputScale: number;
        renderFrameForExport: RenderFrameForExport;
        clearExportSession: (sessionId: string) => void;
      }
    | { kind: "live"; getScaledCanvas: () => HTMLCanvasElement | null };
  /** `null` keeps the frames of the source. */
  fps: number | null;
  /** For a contact sheet, or a source without an end. */
  frameCount: number;
  columns: number;
  isAborted: () => boolean;
  updateProgress: (message: string, value?: number | null) => void;
  showFrame?: (frame: HTMLCanvasElement) => void;
};

const DEFAULT_FPS = 30;

export const exportFrames = async ({
  format,
  source,
  fps,
  frameCount,
  columns,
  isAborted,
  updateProgress,
  showFrame,
}: ExportFramesOptions): Promise<FrameResult | null> => {
  const createSink = () => createEncoder(format, columns);
  const onProgress = createFrameProgress(updateProgress);
  updateProgress(t("Reading the source"), 0.02);

  let encoder: FrameEncoder | null = null;
  let taken = 0;
  let inexact: string | null = null;

  if (source.kind === "video") {
    const result = await renderVideoFrames({
      ...source.source,
      startSec: source.startSec,
      endSec: source.endSec,
      rate: format === "contact" ? { count: frameCount } : fps === null ? "source" : { fps },
      createSink,
      isAborted,
      onProgress,
      showFrame,
    });
    encoder = result.sink;
    taken = result.frameCount;
    inexact = result.inexact;
  } else if (source.kind === "live") {
    const live = createSink();
    encoder = live;
    await captureLiveFrames({
      frameCount,
      fps: fps ?? DEFAULT_FPS,
      getScaledCanvas: source.getScaledCanvas,
      sink: {
        addFrame: async (frame) => {
          await live.addFrame(frame);
          showFrame?.(frame.canvas);
        },
      },
      isAborted,
      onProgress: (count, fraction) => {
        taken = count;
        onProgress(count, fraction);
      },
    });
  } else {
    encoder = createSink();
    const rate = fps ?? DEFAULT_FPS;
    const sessionId = crypto.randomUUID();
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("The export canvas could not be created.");
    try {
      for (let index = 0; index < frameCount && !isAborted(); index += 1) {
        const rendered = await source.renderFrameForExport(source.input, {
          sessionId,
          time: index / rate,
          video: null,
        });
        if (!rendered) throw new Error("A frame could not be rendered.");
        canvas.width = Math.max(1, Math.round(rendered.width * source.outputScale));
        canvas.height = Math.max(1, Math.round(rendered.height * source.outputScale));
        context.imageSmoothingEnabled = false;
        context.drawImage(rendered, 0, 0, canvas.width, canvas.height);
        const timestampUs = Math.round((index * 1_000_000) / rate);
        await encoder.addFrame({
          canvas,
          timestampUs,
          durationUs: Math.round(((index + 1) * 1_000_000) / rate) - timestampUs,
        });
        taken = index + 1;
        showFrame?.(canvas);
        onProgress(taken, taken / frameCount);
        // Filtering a small still never waits, which would freeze the page and the Stop button.
        await new Promise((resolve) => setTimeout(resolve));
      }
    } finally {
      source.clearExportSession(sessionId);
    }
  }

  const aborted = isAborted();
  // Half an animation can still be of use, half a sheet or archive hardly.
  if (!encoder || taken === 0 || (aborted && (format === "sequence" || format === "contact")))
    return null;

  updateProgress(t("Saving {countFrames}", { countFrames: countFrames(taken) }), 0.95);
  const { blob, note, leftOut = 0 } = await encoder.finish();
  const name = NAMES[format];
  const notes = [
    aborted
      ? stoppedAfter(taken)
      : t("{name} ready, {countFrames}.", { name, countFrames: countFrames(taken - leftOut) }),
    note,
    inexact
      ? t("This file could not be read frame by frame, so some may repeat or be missing.")
      : "",
  ];
  return { format, blob, note: notes.filter(Boolean).join(" ") };
};
