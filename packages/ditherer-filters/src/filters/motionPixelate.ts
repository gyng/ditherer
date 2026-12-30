import { RANGE, BOOL } from "../constants/controlTypes";
import { defineFilter, type FilterOptionValues } from "./types";
import { cloneCanvas } from "../utils/index";

export const optionTypes = {
  blockSize: {
    type: RANGE,
    range: [4, 32],
    step: 2,
    default: 12,
    desc: "Pixelation block size for affected areas",
  },
  invert: { type: BOOL, default: false, desc: "Pixelate static areas instead of moving" },
  threshold: {
    type: RANGE,
    range: [1, 50],
    step: 1,
    default: 5,
    desc: "Motion sensitivity — lower = more reactive",
  },
};

export const defaults = {
  blockSize: optionTypes.blockSize.default,
  invert: optionTypes.invert.default,
  threshold: optionTypes.threshold.default,
};

type MotionPixelateOptions = FilterOptionValues & {
  blockSize?: number;
  invert?: boolean;
  threshold?: number;
  _ema?: Float32Array | null;
};

const motionPixelate = (input: any, options: MotionPixelateOptions = defaults) => {
  const blockSize = Number(options.blockSize ?? defaults.blockSize);
  const invert = Boolean(options.invert ?? defaults.invert);
  const threshold = Number(options.threshold ?? defaults.threshold);
  const ema = options._ema ?? null;
  const { width: W, height: H } = input;
  const output = cloneCanvas(input, false);
  const inputCtx = input.getContext("2d");
  const outputCtx = output.getContext("2d");
  if (!inputCtx || !outputCtx) return input;

  const buf = inputCtx.getImageData(0, 0, W, H).data;

  // Without an EMA (filter just started, or not animating) the picture passes through.
  for (let startY = 0; ema && startY < H; startY += blockSize) {
    const endY = Math.min(startY + blockSize, H);
    for (let startX = 0; startX < W; startX += blockSize) {
      const endX = Math.min(startX + blockSize, W);
      const count = (endX - startX) * (endY - startY);

      // Per-block average diff from EMA in 0–255 range (matches motionDetect)
      let diffSum = 0;
      for (let y = startY; y < endY; y++) {
        const end = (y * W + endX) * 4;
        for (let i = (y * W + startX) * 4; i < end; i += 4) {
          diffSum +=
            (Math.abs(buf[i] - ema[i]) +
              Math.abs(buf[i + 1] - ema[i + 1]) +
              Math.abs(buf[i + 2] - ema[i + 2])) /
            3;
        }
      }
      const blockMotion = diffSum / count;
      if (!(invert ? blockMotion < threshold : blockMotion > threshold)) continue;

      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let y = startY; y < endY; y++) {
        const end = (y * W + endX) * 4;
        for (let i = (y * W + startX) * 4; i < end; i += 4) {
          const alpha = buf[i + 3];
          r += buf[i] * alpha;
          g += buf[i + 1] * alpha;
          b += buf[i + 2] * alpha;
          a += alpha;
        }
      }
      r = a ? Math.round(r / a) : 0;
      g = a ? Math.round(g / a) : 0;
      b = a ? Math.round(b / a) : 0;
      a = Math.round(a / count);
      for (let y = startY; y < endY; y++) {
        const end = (y * W + endX) * 4;
        for (let i = (y * W + startX) * 4; i < end; i += 4) {
          buf[i] = r;
          buf[i + 1] = g;
          buf[i + 2] = b;
          buf[i + 3] = a;
        }
      }
    }
  }

  outputCtx.putImageData(new ImageData(buf, W, H), 0, 0);
  return output;
};

export default defineFilter({
  history: { ema: true },
  name: "Motion Pixelate",
  func: motionPixelate,
  optionTypes,
  options: defaults,
  defaults,
  description: "Moving areas become pixelated — privacy/censorship or artistic motion effect",
  temporal: true,
});
