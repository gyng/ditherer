import { PALETTE, RANGE, STRING, BOOL } from "../constants/controlTypes";
import { nearest } from "../palettes/index";
import { cloneCanvas, srgbBufToLinearFloat, logFilterBackend } from "../utils/index";
import { sourcePixels } from "../utils/sourcePixels";
import {
  applyPalettePassToCanvas,
  applyPaletteToBuffer,
  paletteIsIdentity,
} from "../palettes/backend";
import { linearToSrgb } from "./opticalConvolutionContracts";
import { defineFilter, type FilterOptionValues } from "./types";
import { halftoneGLAvailable, parseCssColorRgb, renderHalftoneGL } from "./halftoneGL";

export const optionTypes = {
  size: {
    type: RANGE,
    range: [1, 512],
    step: 1,
    default: 6,
    desc: "Sampling grid cell size in pixels",
  },
  sizeMultiplier: {
    type: RANGE,
    range: [0, 5],
    step: 0.1,
    default: 1,
    desc: "Multiplier for rendered dot size relative to grid cell",
  },
  offset: {
    type: RANGE,
    range: [0, 3],
    step: 0.1,
    default: 0.3,
    desc: "RGB channel separation distance as fraction of cell size",
  },
  levels: {
    type: RANGE,
    range: [0, 255],
    default: 32,
    step: 1,
    desc: "Number of dot sizes with Nearest. Choose 0 or 1 for continuous sizes.",
  },
  palette: {
    type: PALETTE,
    default: nearest,
    desc: "Nearest uses this filter’s Levels for dot size and ignores the palette’s Levels. Custom palettes match the finished dots and background to their inks, with continuous dot sizes.",
  },
  squareDots: { type: BOOL, default: false, desc: "Use square dots instead of circles" },
  background: {
    type: STRING,
    default: "black",
    desc: "Background fill color behind the halftone dots",
  },
};

export const defaults = {
  size: optionTypes.size.default,
  sizeMultiplier: optionTypes.sizeMultiplier.default,
  offset: optionTypes.offset.default,
  levels: optionTypes.levels.default,
  palette: { ...optionTypes.palette.default, options: { levels: 8 } },
  squareDots: optionTypes.squareDots.default,
  background: optionTypes.background.default,
};

type HalftoneOptions = FilterOptionValues &
  typeof defaults & {
    _linearize?: boolean;
    _webglAcceleration?: boolean;
    _wasmAcceleration?: boolean;
  };

const halftone = (input: any, options: HalftoneOptions = defaults) => {
  const { background, palette } = options;
  const size = Math.max(1, Math.min(512, parseInt(String(options.size), 10) || defaults.size));
  const isNearest = palette.name === "nearest";
  // Older looks carry a separate levels value inside the palette. Only
  // the filter's own Levels chooses dot sizes, and only with Nearest.
  const levels = Number(options.levels) | 0;
  const effectiveLevels = isNearest && levels > 1 ? Math.min(256, levels) : 256;

  // WebGL fast path. Renders the dots + screen-composite in shader; for
  // nearest palettes the shader also handles quantisation, for custom
  // palettes we apply the standard palette pass on readback.
  // Still falls through when the background colour can't be parsed.
  if (options._webglAcceleration !== false && halftoneGLAvailable()) {
    const bgRgb = parseCssColorRgb(typeof background === "string" ? background : "black");
    if (bgRgb) {
      const W = input.width,
        H = input.height;
      const rendered = renderHalftoneGL(
        input,
        W,
        H,
        size,
        options.sizeMultiplier,
        options.offset,
        effectiveLevels,
        options.squareDots,
        bgRgb,
        options._linearize === true,
      );
      if (rendered) {
        const out = isNearest ? rendered : applyPalettePassToCanvas(rendered, W, H, palette);
        if (out) {
          logFilterBackend(
            "Halftone",
            "WebGL2",
            `size=${size} levels=${effectiveLevels}${isNearest ? "" : "+palettePass"}`,
          );
          return out;
        }
      }
    }
  }

  const buf = sourcePixels(input);
  if (!buf) return input;
  const output = cloneCanvas(input, false);
  const ctx = output.getContext("2d");
  if (!ctx) return input;
  const { width, height } = output;
  if (typeof background === "string") {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
  }

  const linear = options._linearize === true;
  const samples = linear ? srgbBufToLinearFloat(buf) : buf;
  const steps = effectiveLevels - 1;
  const radius = (sum: number, count: number) => {
    // Accumulate the full cell before dividing. Even 18 white samples
    // added as 255/36 fall just short of a half level.
    const value = linear ? linearToSrgb(sum / count) : sum;
    const divisor = linear ? 1 : 255 * count;
    const rank = Math.round((value * steps) / divisor);
    const tone = effectiveLevels === 256 ? value / divisor : Math.round((rank * 255) / steps) / 255;
    return tone * size * 0.5 * options.sizeMultiplier;
  };
  const offsets = ["#f00", "#0f0", "#00f"].map((color, i) => {
    const a = ((i + 1) * Math.PI * 2) / 3;
    return {
      color,
      dx: size * (0.5 + options.offset * Math.cos(a)),
      dy: size * (0.5 + options.offset * Math.sin(a)),
    };
  });
  ctx.globalCompositeOperation = "screen";
  for (let y = 0; y < height; y += size) {
    const bottom = Math.min(y + size, height);
    for (let x = 0; x < width; x += size) {
      const right = Math.min(x + size, width);
      const count = (right - x) * (bottom - y);
      const sum = [0, 0, 0, 0];
      for (let row = y; row < bottom; row++) {
        const end = 4 * (row * width + right);
        for (let p = 4 * (row * width + x); p < end; p += 4) {
          sum[0] += samples[p];
          sum[1] += samples[p + 1];
          sum[2] += samples[p + 2];
          sum[3] += buf[p + 3];
        }
      }
      ctx.globalAlpha = sum[3] / (count * 255);
      for (let c = 0; c < 3; c++) {
        const { dx, dy, color } = offsets[c];
        const r = radius(sum[c], count);
        ctx.fillStyle = color;
        if (options.squareDots) {
          ctx.fillRect(x + dx - r, y + dy - r, 2 * r, 2 * r);
        } else {
          ctx.beginPath();
          ctx.arc(x + dx, y + dy, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  if (!isNearest && !paletteIsIdentity(palette)) {
    const image = ctx.getImageData(0, 0, width, height);
    applyPaletteToBuffer(
      image.data,
      image.data,
      width,
      height,
      palette,
      options._wasmAcceleration !== false,
    );
    ctx.putImageData(image, 0, 0);
  }
  return output;
};

export default defineFilter<HalftoneOptions>({
  name: "Halftone",
  func: halftone,
  options: defaults,
  optionTypes,
  defaults,
});
