import { RANGE, PALETTE } from "../constants/controlTypes";
import { nearest } from "../palettes/index";
import { logFilterBackend } from "../utils/index";
import { defineFilter } from "./types";
import { applyPalettePassToCanvas, paletteIsIdentity } from "../palettes/backend";
import { renderPixelateGL } from "./pixelateGL";

export const optionTypes = {
  scale: {
    type: RANGE,
    range: [0.01, 1],
    step: 0.01,
    default: 0.25,
    desc: "Downscale factor for both axes (smaller = bigger pixels)",
  },
  scaleXOverride: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0,
    desc: "Override horizontal scale (0 = use main scale)",
  },
  scaleYOverride: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0,
    desc: "Override vertical scale (0 = use main scale)",
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette and quantization" },
};

export const defaults = {
  scale: optionTypes.scale.default,
  scaleXOverride: optionTypes.scaleXOverride.default,
  scaleYOverride: optionTypes.scaleYOverride.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

type PixelateOptions = typeof defaults & { _linearize?: boolean };

// Each block gets the mean of its pixels, in linear light when `_linearize` is on.
// The palette is matched afterwards.
const pixelate = (input: any, options: PixelateOptions = defaults) => {
  const { scale, scaleXOverride, scaleYOverride, palette } = options;
  const W = input.width,
    H = input.height;
  const effScaleX = scaleXOverride || scale;
  const effScaleY = scaleYOverride || scale;
  const downW = Math.max(1, Math.floor(W * effScaleX));
  const downH = Math.max(1, Math.floor(H * effScaleY));
  const rendered = renderPixelateGL(input, W, H, downW, downH, options._linearize);
  if (!rendered) return input;
  const identity = paletteIsIdentity(palette);
  let out: HTMLCanvasElement | OffscreenCanvas | null = rendered;
  if (!identity) {
    out = applyPalettePassToCanvas(rendered, W, H, palette);
  }
  const suffix = identity ? "" : "+palette";
  logFilterBackend("Pixelate", "WebGL2", `scale=${effScaleX}x${effScaleY}${suffix}`);
  return out ?? input;
};

export default defineFilter({
  name: "Pixelate",
  func: pixelate,
  options: defaults,
  optionTypes,
  defaults,
  requiresGL: true,
});
