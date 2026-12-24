import type { GifFrame } from "../helpers";
import type { RenderedFrame } from "./renderVideoFrames";

/** GIF times are hundredths of a second, and browsers slow down frames shorter than two. */
const TICK_US = 10_000;
const SHORTEST_TICKS = 2;

/**
 * Collects frames for a GIF. Each delay is the difference of two rounded times, so
 * that rounding never adds up: 30 fps becomes 30, 40 and 30 ms, not 30 throughout.
 */
export const createGifFrames = () => {
  const frames: GifFrame[] = [];
  let startTick = 0;
  let endUs = 0;
  let leftOut = 0;

  const addPixels = (
    pixels: Pick<GifFrame, "data" | "width" | "height">,
    timestampUs: number,
    durationUs: number,
  ) => {
    endUs = timestampUs + durationUs;
    const tick = Math.round(timestampUs / TICK_US);
    const last = frames[frames.length - 1];
    if (last) {
      if (tick - startTick < SHORTEST_TICKS) {
        leftOut += 1;
        return;
      }
      last.delay = (tick - startTick) * 10;
    }
    startTick = tick;
    frames.push({ ...pixels, delay: 0 });
  };

  return {
    addPixels,
    addFrame: ({ canvas, timestampUs, durationUs }: RenderedFrame) => {
      const context = canvas.getContext("2d");
      if (!context) throw new Error("The frame could not be read.");
      const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
      addPixels({ data, width, height }, timestampUs, durationUs);
    },
    finish: () => {
      const last = frames[frames.length - 1];
      if (last) last.delay = Math.max(SHORTEST_TICKS, Math.round(endUs / TICK_US) - startTick) * 10;
      return { frames, leftOut };
    },
  };
};
