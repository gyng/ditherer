import { loopBlend, reverseFrames } from "./loop";
import { presentedTime, watchVideoFrames } from "utils/videoTiming";
import { readSourceFrames, type SourceFrame } from "./sourceFrames";
import { buildOfflineTimeline } from "./offlineRender";

export type RenderedFrame = {
  canvas: HTMLCanvasElement;
  /** From the start of the export. */
  timestampUs: number;
  durationUs: number;
};

/** Where rendered frames go: an encoder, or a list. */
export type FrameSink = {
  /** Return `false` if the frame was not taken. */
  addFrame: (frame: RenderedFrame) => Promise<boolean | void> | boolean | void;
  dispose?: () => void;
};

export type SinkInfo = {
  width: number;
  height: number;
  /** Where in the source the first frame is. */
  startSec: number;
  frameRate: number;
  /** `null` when the file could not say. */
  hasSound: boolean | null;
};

export type RenderFrameForExport = (
  sourceCanvas: HTMLCanvasElement,
  frame: { sessionId: string; time: number; mediaTime?: number; video: null },
) => Promise<HTMLCanvasElement | OffscreenCanvas | null>;

export type VideoFrameSource = {
  seam?: string;
  video: HTMLVideoElement;
  /** Found beforehand, as `duration` can be infinite. */
  lengthSec: number;
  sourceUrl: string | null;
  /** The size filters work at, as on the stage. */
  inputScale: number;
  smoothInput: boolean;
  /** From a filtered frame to the exported size. */
  outputScale: number;
  renderFrameForExport: RenderFrameForExport;
  clearExportSession: (sessionId: string) => void;
  createHiddenExportVideo: (video: HTMLVideoElement) => Promise<HTMLVideoElement>;
  waitForVideoSeekSettled: (
    video: HTMLVideoElement,
    targetTime: number,
    expectedFrameMs: number,
  ) => Promise<void>;
};

type RenderVideoFramesOptions<Sink extends FrameSink> = VideoFrameSource & {
  startSec: number;
  endSec: number;
  /** Every frame of the source, this many a second, or this many in all. */
  rate: "source" | { fps: number } | { count: number };
  createSink: (info: SinkInfo) => Promise<Sink> | Sink;
  isAborted: () => boolean;
  onProgress: (frameCount: number, fraction: number) => void;
  /** Gets each finished frame, to show it. */
  showFrame?: ((frame: HTMLCanvasElement) => void) | undefined;
};

export type VideoFramesResult<Sink> = {
  sink: Sink | null;
  frameCount: number;
  aborted: boolean;
  /** Why the file could not be read frame by frame, if it had to be seeked instead. */
  inexact: string | null;
};

const FALLBACK_FPS = 30;
/** WebM rounds times to a millisecond, which must not move a frame to the next slot. */
const SLOT_TOLERANCE_US = 1000;

export const drawSourceFrame = (
  context: CanvasRenderingContext2D,
  frame: CanvasImageSource,
  rotation: number,
) => {
  const { width, height } = context.canvas;
  const turned = ((rotation % 360) + 360) % 360;
  const sideways = turned === 90 || turned === 270;
  context.save();
  context.clearRect(0, 0, width, height);
  context.translate(width / 2, height / 2);
  context.rotate((turned * Math.PI) / 180);
  const across = sideways ? height : width;
  const down = sideways ? width : height;
  context.drawImage(frame, -across / 2, -down / 2, across, down);
  context.restore();
};

/** Longer frames are held on purpose, as in a screen recording, and are cut to the range. */
const HELD_US = 100_000;
const SLIVER_US = 20_000;

/** The part of a frame that is in the range, or `null` when it belongs outside. */
export const framePartInRange = (
  frame: { timestampUs: number; durationUs: number },
  startUs: number,
  endUs: number,
) => {
  const frameEndUs = frame.timestampUs + frame.durationUs;
  const fromUs = Math.max(frame.timestampUs, startUs);
  const partUs = Math.min(frameEndUs, endUs) - fromUs;
  const covers = frame.timestampUs <= startUs && frameEndUs >= endUs;
  if (covers || (frame.durationUs > HELD_US && partUs > SLIVER_US))
    return { timestampUs: fromUs, durationUs: partUs };
  // A short one is whole or not there at all, by where its middle is.
  const middleUs = frame.timestampUs + frame.durationUs / 2;
  return frame.durationUs <= HELD_US && middleUs >= startUs && middleUs < endUs ? frame : null;
};

/** The colors as the player shows them. */
const colorSpaceOf = (video: HTMLVideoElement): VideoColorSpaceInit | undefined => {
  try {
    const frame = new VideoFrame(video);
    const colorSpace = frame.colorSpace.toJSON();
    frame.close();
    // Some browsers describe the converted picture, which says nothing about the file.
    return colorSpace.matrix && colorSpace.matrix !== "rgb" ? colorSpace : undefined;
  } catch {
    return undefined;
  }
};

export const renderVideoFrames = async <Sink extends FrameSink>({
  video,
  lengthSec: videoLengthSec,
  seam = "0",
  sourceUrl,
  inputScale,
  smoothInput,
  outputScale,
  renderFrameForExport,
  clearExportSession,
  createHiddenExportVideo,
  waitForVideoSeekSettled,
  startSec,
  endSec,
  rate,
  createSink,
  isAborted,
  onProgress,
  showFrame,
}: RenderVideoFramesOptions<Sink>): Promise<VideoFramesResult<Sink>> => {
  const lengthSec = endSec - startSec;
  const count = rate !== "source" && "count" in rate ? Math.max(1, rate.count) : null;
  const fps =
    count !== null ? count / lengthSec : rate === "source" ? null : (rate as { fps: number }).fps;
  let sourceFps: number | null = null;
  let hasSound: boolean | null = null;

  /** Filters start afresh in each, so a second try is not affected by the first. */
  const startPass = () => {
    const sessionId = crypto.randomUUID();
    const input = document.createElement("canvas");
    input.width = Math.max(1, Math.floor(video.videoWidth * inputScale));
    input.height = Math.max(1, Math.floor(video.videoHeight * inputScale));
    const inputContext = input.getContext("2d", { willReadFrequently: true });
    const output = document.createElement("canvas");
    const outputContext = output.getContext("2d", { willReadFrequently: true });
    if (!inputContext || !outputContext) throw new Error("The export canvas could not be created.");
    inputContext.imageSmoothingEnabled = smoothInput;
    let sink: Sink | null = null;
    let firstUs = 0;
    let frameCount = 0;
    const saved: RenderedFrame[] = [];
    let end = 0;
    const blend = Number(seam);
    const opening = blend > 0 ? document.createElement("canvas") : null;

    return {
      draw: (frame: CanvasImageSource, rotation = 0) =>
        drawSourceFrame(inputContext, frame, rotation),
      add: async (timeUs: number, durationUs: number, sourceUs = timeUs) => {
        const rendered = await renderFrameForExport(input, {
          sessionId,
          time: timeUs / 1_000_000,
          mediaTime: sourceUs / 1_000_000,
          video: null,
        });
        if (isAborted()) return;
        if (!rendered) throw new Error("A frame could not be rendered.");
        const width = Math.max(1, Math.round(rendered.width * outputScale));
        const height = Math.max(1, Math.round(rendered.height * outputScale));
        if (!sink) {
          output.width = width;
          output.height = height;
          firstUs = timeUs;
          sink = await createSink({
            width,
            height,
            startSec: timeUs / 1_000_000,
            frameRate: fps ?? sourceFps ?? FALLBACK_FPS,
            hasSound,
          });
        }
        outputContext.imageSmoothingEnabled = false;
        outputContext.clearRect(0, 0, output.width, output.height);
        outputContext.drawImage(rendered, 0, 0, output.width, output.height);
        const timestampUs = Math.round(timeUs - firstUs);
        const duration = Math.round(durationUs);
        if (opening) {
          if (!frameCount) {
            opening.width = output.width;
            opening.height = output.height;
            opening.getContext("2d")!.drawImage(output, 0, 0);
          } else {
            const amount = loopBlend(timestampUs, duration, endUs - firstUs, blend);
            if (amount > 0) {
              outputContext.save();
              outputContext.globalAlpha = amount;
              // Crossfade premultiplied colors and alpha, including empty opening pixels.
              outputContext.globalCompositeOperation = "destination-out";
              outputContext.fillStyle = "#000";
              outputContext.fillRect(0, 0, output.width, output.height);
              outputContext.globalCompositeOperation = "lighter";
              outputContext.drawImage(opening, 0, 0);
              outputContext.restore();
            }
          }
        }
        if (seam === "reverse") {
          if (
            (saved.length + 1) * output.width * output.height * 4 > 96 * 1024 * 1024 ||
            saved.length >= 1200
          )
            throw new Error("Ping-pong needs a shorter range, smaller size or lower frame rate.");
          const canvas = document.createElement("canvas");
          canvas.width = output.width;
          canvas.height = output.height;
          canvas.getContext("2d")!.drawImage(output, 0, 0);
          saved.push({ canvas, timestampUs, durationUs: duration });
          end = timestampUs + duration;
        }
        const taken = await sink.addFrame({
          canvas: output,
          timestampUs,
          durationUs: duration,
        });
        if (taken !== false) frameCount += 1;
        showFrame?.(output);
        onProgress(
          frameCount,
          Math.min(1, (timeUs + durationUs - startSec * 1_000_000) / (lengthSec * 1_000_000)) *
            (seam === "reverse" ? 0.5 : 1),
        );
      },
      finish: async (inexact: string | null): Promise<VideoFramesResult<Sink>> => {
        if (sink)
          for (const frame of reverseFrames(saved, end)) {
            if (isAborted() || (await sink.addFrame(frame)) === false) break;
            frameCount++;
            showFrame?.(frame.canvas);
            onProgress(frameCount, frameCount / (saved.length * 2 - 2));
          }
        return { sink, frameCount, aborted: isAborted(), inexact };
      },
      end: () => clearExportSession(sessionId),
      dispose: () => sink?.dispose?.(),
    };
  };

  const timeline = (framesPerSecond: number) =>
    buildOfflineTimeline(videoLengthSec, framesPerSecond, startSec, endSec);
  const startUs = startSec * 1_000_000;
  const endUs = endSec * 1_000_000;
  let renderFailure: { error: unknown } | null = null;

  let inexact: string;
  const exact = startPass();
  try {
    if (!sourceUrl) throw new Error("The video has no address to read.");
    const whole = startSec <= 0 && endSec >= videoLengthSec - 0.001;
    const slotUs = (index: number) => Math.round((index * 1_000_000) / (fps ?? 1));
    let slot = 0;
    /** Shows a frame at each step of a fixed rate that falls within it. */
    const addSlots = async ({ timestampUs, durationUs, last }: SourceFrame) => {
      while (!isAborted()) {
        if (count !== null && slot >= count) return false;
        const timeUs = startUs + slotUs(slot);
        if (count === null && !whole && timeUs >= endSec * 1_000_000 - 1) return false;
        if (timeUs + SLOT_TOLERANCE_US >= timestampUs + durationUs) {
          // The stated length can leave out the last frame, so the end is where that ends.
          if (!last) return true;
          if (count === null) return false;
        }
        await exact.add(timeUs, slotUs(slot + 1) - slotUs(slot), timestampUs);
        slot += 1;
      }
      return false;
    };
    await readSourceFrames({
      source: sourceUrl,
      startSec,
      endSec: whole ? Infinity : endSec,
      lengthSec: videoLengthSec,
      colorSpace: colorSpaceOf(video),
      isAborted,
      onInfo: (info) => {
        sourceFps = info.frameRate;
        hasSound = info.hasSound;
      },
      onFrame: async (sourceFrame) => {
        try {
          const { frame, rotation } = sourceFrame;
          if (fps !== null) {
            exact.draw(frame, rotation);
            return await addSlots(sourceFrame);
          }
          const part = whole ? sourceFrame : framePartInRange(sourceFrame, startUs, endUs);
          if (part) {
            exact.draw(frame, rotation);
            await exact.add(part.timestampUs, part.durationUs, sourceFrame.timestampUs);
          }
          return whole || sourceFrame.timestampUs < endUs;
        } catch (error) {
          renderFailure = { error };
          throw error;
        }
      },
    });
    const result = await exact.finish(null).catch((error) => {
      renderFailure = { error };
      throw error;
    });
    if (result.frameCount === 0 && !result.aborted) {
      throw new Error("No frame was found in that range.");
    }
    return result;
  } catch (error) {
    exact.dispose();
    // Seeking helps with a file that cannot be read, not with a filter or encoder that fails.
    if (renderFailure) throw error;
    if (isAborted()) return { sink: null, frameCount: 0, aborted: true, inexact: null };
    inexact = error instanceof Error ? error.message : String(error);
    console.warn("[export] The file could not be read frame by frame, so it is seeked:", error);
  } finally {
    exact.end();
  }

  const seeked = startPass();
  const seekVideo = await createHiddenExportVideo(video);
  const stop = watchVideoFrames(seekVideo);
  try {
    const seekFps = fps ?? sourceFps ?? FALLBACK_FPS;
    for (const slot of timeline(seekFps)) {
      if (isAborted()) break;
      const slotUs = startUs + slot.timestampUs;
      // To the middle of a frame: at its very start, browsers may show the one before.
      const middleSec = Math.min(
        slotUs / 1_000_000 + 0.5 / seekFps,
        Math.max(startSec, videoLengthSec - 0.0005),
      );
      await waitForVideoSeekSettled(seekVideo, middleSec, 1000 / seekFps);
      seeked.draw(seekVideo);
      const timestamp = presentedTime(seekVideo);
      await seeked.add(
        slotUs,
        slot.durationUs,
        timestamp === undefined ? slotUs : timestamp * 1_000_000,
      );
    }
    return await seeked.finish(inexact);
  } catch (error) {
    seeked.dispose();
    throw error;
  } finally {
    stop();
    seeked.end();
    seekVideo.pause();
    seekVideo.removeAttribute("src");
    seekVideo.load();
  }
};
