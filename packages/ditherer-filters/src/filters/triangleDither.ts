import { BOOL, PALETTE, RANGE } from "../constants/controlTypes";
import { nearest } from "../palettes/index";
import { logFilterBackend } from "../utils/index";
import { defineFilter } from "./types";
import { ditherColorsOf, triangleSeed } from "./ditherLevelsContracts";
import { renderTriangleDitherGL } from "./triangleDitherGL";

export const optionTypes = {
  seed: {
    type: RANGE,
    range: [0, 999],
    step: 1,
    default: 42,
    desc: "Noise pattern. The same seed always produces the same grain.",
  },
  animateNoise: {
    type: BOOL,
    default: true,
    desc: "Re-roll the grain each frame so video shimmers. Off holds one static pattern.",
  },
  palette: {
    type: PALETTE,
    default: nearest,
    desc: "Palette and quantization applied to the triangular noise threshold",
  },
};

export const defaults = {
  seed: optionTypes.seed.default,
  animateNoise: optionTypes.animateNoise.default,
  palette: optionTypes.palette.default,
};

const triangleDither = (input: any, options: typeof defaults = defaults) => {
  const { palette } = options;
  const W = input.width,
    H = input.height;
  const levels = (palette?.options as { levels?: number } | undefined)?.levels ?? 256;
  const colors = ditherColorsOf(palette);
  // Was Math.random() per render, which meant the same still image came out
  // different every time it was drawn — not reproducible from a saved chain, and
  // impossible to test. Derive the seed instead: still shimmers frame to frame
  // when animating, but the same (seed, frame) always gives the same grain.
  const opts = options as typeof defaults & { _frameIndex?: number; _linearize?: boolean };
  const frame =
    opts.animateNoise !== false && typeof opts._frameIndex === "number" ? opts._frameIndex : 0;
  const seed = triangleSeed(opts.seed ?? defaults.seed, frame);
  const rendered = renderTriangleDitherGL(
    input,
    W,
    H,
    seed,
    levels,
    colors,
    opts._linearize === true,
  );
  if (!rendered) return input;
  logFilterBackend(
    "Triangle dither",
    "WebGL2",
    colors ? `colors=${colors.length}` : `levels=${levels}`,
  );
  return rendered;
};

export default defineFilter({
  name: "Triangle dither",
  func: triangleDither,
  options: defaults,
  optionTypes,
  defaults,
  temporal: true,
  requiresGL: true,
});
