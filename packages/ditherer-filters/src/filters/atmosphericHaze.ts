import { COLOR, ENUM, PALETTE, RANGE } from "../constants/controlTypes";
import { nearest } from "../palettes/index";
import { logFilterBackend } from "../utils/index";
import {
  normalizeColorOption,
  normalizeEnumOption,
  normalizeRangeOption,
} from "../utils/filterOptions";
import { defineFilter } from "./types";
import { applyPalettePassToCanvas, paletteIsIdentity } from "../palettes/backend";
import { renderAtmosphericHazeGL } from "./atmosphericHazeGL";

const DEPTH_MODE = {
  LUMA: "LUMA",
  VERTICAL: "VERTICAL",
  HYBRID: "HYBRID",
};

export const optionTypes = {
  strength: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.45,
    desc: "Blend strength of the atmospheric haze",
  },
  horizon: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.42,
    desc: "Approximate horizon line; higher values push haze lower in the frame",
  },
  softness: {
    type: RANGE,
    range: [0.05, 0.6],
    step: 0.01,
    default: 0.18,
    desc: "How gradually the haze rolls in around the horizon",
  },
  highlightBloom: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.25,
    desc: "Extra glow on bright regions within the haze",
  },
  tint: { type: COLOR, default: [168, 206, 255], desc: "Atmospheric tint color" },
  depthMode: {
    type: ENUM,
    options: [
      {
        name: "Hybrid",
        value: DEPTH_MODE.HYBRID,
        desc: "Uses height in the frame and brightness together.",
      },
      { name: "Vertical", value: DEPTH_MODE.VERTICAL, desc: "Goes by height in the frame." },
      { name: "Luma", value: DEPTH_MODE.LUMA, desc: "Goes by brightness." },
    ],
    default: DEPTH_MODE.HYBRID,
    desc: "How haze depth is estimated from the image",
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette and quantization" },
};

export const defaults = {
  strength: optionTypes.strength.default,
  horizon: optionTypes.horizon.default,
  softness: optionTypes.softness.default,
  highlightBloom: optionTypes.highlightBloom.default,
  tint: optionTypes.tint.default,
  depthMode: optionTypes.depthMode.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

export const hazeSettings = (options: Partial<typeof defaults>) => {
  const strength = normalizeRangeOption(options.strength, defaults.strength, 0, 1);
  const horizon = normalizeRangeOption(options.horizon, defaults.horizon, 0, 1);
  const softness = normalizeRangeOption(options.softness, defaults.softness, 0.05, 0.6);
  const highlightBloom = normalizeRangeOption(
    options.highlightBloom,
    defaults.highlightBloom,
    0,
    1,
  );
  const tint = normalizeColorOption(options.tint, defaults.tint);
  const depthMode = normalizeEnumOption(
    options.depthMode,
    [DEPTH_MODE.HYBRID, DEPTH_MODE.VERTICAL, DEPTH_MODE.LUMA],
    defaults.depthMode,
  );
  const depthModeInt =
    depthMode === DEPTH_MODE.HYBRID ? 0 : depthMode === DEPTH_MODE.VERTICAL ? 1 : 2;
  return { strength, horizon, softness, highlightBloom, tint, depthMode, depthModeInt };
};

const atmosphericHaze = (input: any, options: Partial<typeof defaults> = defaults) => {
  const palette = options.palette ?? defaults.palette;
  const W = input.width,
    H = input.height;
  const { strength, horizon, softness, highlightBloom, tint, depthMode, depthModeInt } =
    hazeSettings(options);
  const rendered = renderAtmosphericHazeGL(
    input,
    W,
    H,
    strength,
    horizon,
    softness,
    highlightBloom,
    [tint[0], tint[1], tint[2]],
    depthModeInt as 0 | 1 | 2,
  );
  if (!rendered) return input;
  const identity = paletteIsIdentity(palette);
  const out = identity ? rendered : applyPalettePassToCanvas(rendered, W, H, palette);
  logFilterBackend(
    "Atmospheric Haze",
    "WebGL2",
    `mode=${depthMode} strength=${strength}${identity ? "" : "+palettePass"}`,
  );
  return out ?? input;
};

export default defineFilter({
  name: "Atmospheric Haze",
  func: atmosphericHaze,
  optionTypes,
  options: defaults,
  defaults,
  requiresGL: true,
});
