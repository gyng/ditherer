import { RANGE, PALETTE } from "../constants/controlTypes";
import { nearest } from "../palettes/index";
import { logFilterBackend } from "../utils/index";
import { defineFilter } from "./types";
import { applyPalettePassToCanvas, paletteIsIdentity } from "../palettes/backend";
import { renderPosterizeGL } from "./posterizeGL";

export const optionTypes = {
  levels: {
    type: RANGE,
    range: [2, 32],
    step: 1,
    default: 4,
    desc: "Number of distinct color levels per channel",
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette and quantization" },
};

export const defaults = {
  levels: optionTypes.levels.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

const posterize = (input: any, options: typeof defaults = defaults) => {
  const { levels, palette } = options;
  const W = input.width,
    H = input.height;
  const rendered = renderPosterizeGL(input, W, H, levels);
  if (!rendered) return input;
  const identity = paletteIsIdentity(palette);
  const out = identity ? rendered : applyPalettePassToCanvas(rendered, W, H, palette);
  logFilterBackend("Posterize", "WebGL2", `levels=${levels}${identity ? "" : "+palettePass"}`);
  return out ?? input;
};

export default defineFilter({
  name: "Posterize",
  func: posterize,
  options: defaults,
  optionTypes,
  defaults,
  requiresGL: true,
  colorOperation: (o) =>
    paletteIsIdentity(o.palette as Parameters<typeof paletteIsIdentity>[0])
      ? { kind: "posterize", levels: Number(o.levels ?? defaults.levels) }
      : undefined,
});
