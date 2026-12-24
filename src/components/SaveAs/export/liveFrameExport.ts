import type { FrameSink } from "./renderVideoFrames";

interface CaptureLiveFramesOptions {
  frameCount: number;
  fps: number;
  getScaledCanvas: () => HTMLCanvasElement | null;
  sink: FrameSink;
  isAborted: () => boolean;
  onProgress: (frameCount: number, fraction: number) => void;
}

const nextAnimationFrame = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/** Copies the result as it plays, for a shared screen, which has no file to render from. */
export const captureLiveFrames = async ({
  frameCount,
  fps,
  getScaledCanvas,
  sink,
  isAborted,
  onProgress,
}: CaptureLiveFramesOptions) => {
  const copy = document.createElement("canvas");
  let startedAt = 0;
  let pendingUs: number | null = null;

  // Each frame is held until the next, which tells how long it was really shown.
  for (let index = 0; index <= frameCount; index += 1) {
    do await nextAnimationFrame();
    while (index > 0 && !isAborted() && performance.now() - startedAt < (index * 1000) / fps - 4);
    const nowUs = index === 0 ? 0 : Math.round((performance.now() - startedAt) * 1000);
    if (index === 0) startedAt = performance.now();
    if (pendingUs !== null) {
      await sink.addFrame({
        canvas: copy,
        timestampUs: pendingUs,
        durationUs: Math.max(1, nowUs - pendingUs),
      });
      onProgress(index, index / frameCount);
    }
    if (isAborted() || index === frameCount) return;
    const scaled = getScaledCanvas();
    const context = copy.getContext("2d", { willReadFrequently: true });
    if (!scaled || !context) throw new Error("There is no result to export yet.");
    if (index === 0) {
      copy.width = scaled.width;
      copy.height = scaled.height;
    }
    // A shared window can change size, and the export cannot, so it is fitted in.
    const fit = Math.min(copy.width / scaled.width, copy.height / scaled.height);
    const width = Math.round(scaled.width * fit);
    const height = Math.round(scaled.height * fit);
    context.imageSmoothingEnabled = fit !== 1;
    context.clearRect(0, 0, copy.width, copy.height);
    context.drawImage(
      scaled,
      Math.round((copy.width - width) / 2),
      Math.round((copy.height - height) / 2),
      width,
      height,
    );
    pendingUs = nowUs;
  }
};
