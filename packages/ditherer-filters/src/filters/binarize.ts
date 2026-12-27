import { RANGE, PALETTE } from "../constants/controlTypes";
import * as palettes from "../palettes/index";
import {
  cloneCanvas,
  fillBufferPixel,
  getBufferIndex,
  rgba,
  srgbBufToLinearFloat,
  linearFloatToSrgbBuf,
  srgbPaletteGetColor,
  linearPaletteGetColor,
  logFilterBackend,
} from "../utils/index";
import { defineFilter, type FilterOptionValues } from "./types";
import { applyPalettePassToCanvas, paletteIsIdentity } from "../palettes/backend";
import { binarizeGLAvailable, renderBinarizeGL } from "./binarizeGL";

export const optionTypes = {
  thresholdR: {
    type: RANGE,
    range: [0, 255],
    step: 0.5,
    default: 127.5,
    desc: "Red channel threshold for black/white split",
  },
  thresholdG: {
    type: RANGE,
    range: [0, 255],
    step: 0.5,
    default: 127.5,
    desc: "Green channel threshold for black/white split",
  },
  thresholdB: {
    type: RANGE,
    range: [0, 255],
    step: 0.5,
    default: 127.5,
    desc: "Blue channel threshold for black/white split",
  },
  thresholdA: {
    type: RANGE,
    range: [0, 255],
    step: 0.5,
    default: 0,
    desc: "Alpha channel threshold for black/white split",
  },
  palette: {
    type: PALETTE,
    default: palettes.nearest,
    desc: "Optional output palette and quantization",
  },
};

export const defaults = {
  thresholdR: optionTypes.thresholdR.default,
  thresholdG: optionTypes.thresholdG.default,
  thresholdB: optionTypes.thresholdB.default,
  thresholdA: optionTypes.thresholdA.default,
  palette: optionTypes.palette.default,
};

type BinarizeOptions = FilterOptionValues &
  typeof defaults & {
    _linearize?: boolean;
    _webglAcceleration?: boolean;
  };

const binarize = (input: any, options: BinarizeOptions = defaults) => {
  const getColor = (val: number, threshold: number) => (val > threshold ? 255 : 0);

  const { thresholdR, thresholdG, thresholdB, thresholdA, palette } = options;
  const W = input.width,
    H = input.height;

  // GL fast path — per-channel threshold on GPU, palette pass on CPU.
  // Identity palette is the default, so it's a no-op most of the time.
  if (options._webglAcceleration !== false && binarizeGLAvailable()) {
    const rendered = renderBinarizeGL(
      input,
      W,
      H,
      thresholdR,
      thresholdG,
      thresholdB,
      thresholdA,
      !!options._linearize,
    );
    if (rendered) {
      const identity = paletteIsIdentity(palette);
      const out = identity ? rendered : applyPalettePassToCanvas(rendered, W, H, palette);
      if (out) {
        logFilterBackend(
          "Binarize",
          "WebGL2",
          `thresholds=${thresholdR}/${thresholdG}/${thresholdB}/${thresholdA}${identity ? "" : "+palettePass"}${options._linearize ? " linear" : ""}`,
        );
        return out;
      }
    }
  }

  const output = cloneCanvas(input, false);

  const inputCtx = input.getContext("2d");
  const outputCtx = output.getContext("2d");

  if (!inputCtx || !outputCtx) {
    return input;
  }

  const buf = inputCtx.getImageData(0, 0, W, H).data;

  if (options._linearize) {
    const floatBuf = srgbBufToLinearFloat(buf);
    const getColorF = (val: number, threshold: number) => (val > threshold / 255 ? 1.0 : 0.0);
    for (let x = 0; x < input.width; x += 1) {
      for (let y = 0; y < input.height; y += 1) {
        const i = getBufferIndex(x, y, input.width);
        const prePaletteCol = [
          getColorF(floatBuf[i], thresholdR),
          getColorF(floatBuf[i + 1], thresholdG),
          getColorF(floatBuf[i + 2], thresholdB),
          getColorF(floatBuf[i + 3], thresholdA),
        ];
        const col = linearPaletteGetColor(palette, prePaletteCol, palette.options);
        fillBufferPixel(floatBuf, i, col[0], col[1], col[2], col[3]);
      }
    }
    linearFloatToSrgbBuf(floatBuf, buf);
  } else {
    for (let x = 0; x < input.width; x += 1) {
      for (let y = 0; y < input.height; y += 1) {
        const i = getBufferIndex(x, y, input.width);
        const prePaletteCol = rgba(
          getColor(buf[i], thresholdR),
          getColor(buf[i + 1], thresholdG),
          getColor(buf[i + 2], thresholdB),
          getColor(buf[i + 3], thresholdA),
        );
        const col = srgbPaletteGetColor(palette, prePaletteCol, palette.options);
        fillBufferPixel(buf, i, col[0], col[1], col[2], col[3]);
      }
    }
  }

  outputCtx.putImageData(new ImageData(buf, output.width, output.height), 0, 0);
  return output;
};

export default defineFilter<BinarizeOptions>({
  name: "Binarize",
  func: binarize,
  optionTypes,
  options: defaults,
  defaults,
});
