import { RANGE, PALETTE } from "../constants/controlTypes";
import { nearest } from "../palettes/index";
import { defineFilter } from "./types";
import {
  cloneCanvas,
  fillBufferPixel,
  getBufferIndex,
  rgba,
  paletteGetColor,
  logFilterBackend,
} from "../utils/index";
import { applyPalettePassToCanvas } from "../palettes/backend";
import { normalizeRangeOption } from "../utils/filterOptions";
import { motionBlurGLAvailable, renderMotionBlurGL } from "./motionBlurGL";
import { srgbToLinear, linearToSrgb } from "./opticalConvolutionContracts";

export const optionTypes = {
  angle: {
    type: RANGE,
    range: [0, 360],
    step: 5,
    default: 0,
    desc: "Direction of the blur in degrees",
  },
  length: {
    type: RANGE,
    range: [1, 50],
    step: 1,
    default: 10,
    desc: "Distance in pixels between the first and last samples along the blur direction",
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette and quantization" },
};

export const defaults = {
  angle: optionTypes.angle.default,
  length: optionTypes.length.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

const motionBlurFilter = (input: any, options = defaults) => {
  const { angle, palette } = options;
  const length = normalizeRangeOption(options.length, defaults.length, 1, 50, true);
  const W = input.width;
  const H = input.height;

  if (
    motionBlurGLAvailable() &&
    (options as { _webglAcceleration?: boolean })._webglAcceleration !== false
  ) {
    const isNearest = (palette as { name?: string }).name === "nearest";
    const levels = isNearest
      ? ((palette as { options?: { levels?: number } }).options?.levels ?? 256)
      : 256;
    const rendered = renderMotionBlurGL(input, W, H, angle, length, levels);
    if (rendered) {
      const out = isNearest ? rendered : applyPalettePassToCanvas(rendered, W, H, palette);
      if (out) {
        logFilterBackend(
          "Motion Blur",
          "WebGL2",
          `angle=${angle} length=${length}${isNearest ? "" : "+palettePass"}`,
        );
        return out;
      }
    }
  }

  const output = cloneCanvas(input, false);
  const inputCtx = input.getContext("2d");
  const outputCtx = output.getContext("2d");
  if (!inputCtx || !outputCtx) return input;

  const buf = inputCtx.getImageData(0, 0, W, H).data;
  const outBuf = new Uint8ClampedArray(buf.length);

  const rad = (angle * Math.PI) / 180;
  const dx = Math.cos(rad);
  const dy = Math.sin(rad);
  const halfLen = length / 2;
  const sample = [0, 0, 0];

  // Physical line integral of light along the motion path: each bilinear
  // sample is a raw sRGB tap (matching the GL hardware-filtered texel), which
  // is then linearized before accumulating so bright/dark taps average as
  // radiant energy, not gamma-coded values. Alpha is not blurred — the
  // centre tap's alpha (the untouched source pixel) carries through.
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let slr = 0,
        slg = 0,
        slb = 0;
      let count = 0;

      for (let t = -halfLen; t <= halfLen; t++) {
        // CLAMP_TO_EDGE still interpolates along the other axis, even
        // on the last row/column and on a single-pixel-wide strip.
        const sx = Math.max(0, Math.min(W - 1, x + t * dx));
        const sy = Math.max(0, Math.min(H - 1, y + t * dy));
        const x0 = Math.floor(sx),
          y0 = Math.floor(sy);
        const x1 = Math.min(W - 1, x0 + 1),
          y1 = Math.min(H - 1, y0 + 1);
        const fx = sx - x0,
          fy = sy - y0;
        const i00 = getBufferIndex(x0, y0, W);
        const i10 = getBufferIndex(x1, y0, W);
        const i01 = getBufferIndex(x0, y1, W);
        const i11 = getBufferIndex(x1, y1, W);
        for (let ch = 0; ch < 3; ch++) {
          sample[ch] =
            buf[i00 + ch] * (1 - fx) * (1 - fy) +
            buf[i10 + ch] * fx * (1 - fy) +
            buf[i01 + ch] * (1 - fx) * fy +
            buf[i11 + ch] * fx * fy;
        }

        slr += srgbToLinear(sample[0] / 255);
        slg += srgbToLinear(sample[1] / 255);
        slb += srgbToLinear(sample[2] / 255);
        count++;
      }

      const di = getBufferIndex(x, y, W);
      const r = Math.round(linearToSrgb(slr / count) * 255);
      const g = Math.round(linearToSrgb(slg / count) * 255);
      const b = Math.round(linearToSrgb(slb / count) * 255);
      const a = buf[di + 3];

      const color = paletteGetColor(palette, rgba(r, g, b, a), palette.options, false);
      fillBufferPixel(outBuf, di, color[0], color[1], color[2], a);
    }
  }

  outputCtx.putImageData(new ImageData(outBuf, W, H), 0, 0);
  return output;
};

export default defineFilter({
  name: "Motion Blur",
  func: motionBlurFilter,
  optionTypes,
  options: defaults,
  defaults,
});
