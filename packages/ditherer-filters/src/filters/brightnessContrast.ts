import { BOOL, RANGE, PALETTE } from "../constants/controlTypes";
import * as palettes from "../palettes/index";
import { defineFilter, type FilterOptionValues } from "./types";
import { renderColorPass } from "../utils/colorPass";
import { paletteIsIdentity } from "../palettes/backend";
export const optionTypes = {
  brightness: {
    type: RANGE,
    range: [-255, 255],
    step: 1,
    default: 0,
    desc: "Additive brightness offset applied to all channels",
  },
  contrast: {
    type: RANGE,
    range: [-40, 40],
    step: 0.1,
    default: 0,
    desc: "Contrast adjustment — positive increases, negative decreases",
  },
  exposure: {
    type: RANGE,
    range: [-4, 4],
    step: 0.1,
    default: 1,
    desc: "Exposure multiplier applied before contrast",
  },
  gamma: {
    type: RANGE,
    range: [-1.5, 7.5],
    step: 0.1,
    default: 1,
    desc: "Gamma correction curve (>1 brightens midtones, <1 darkens)",
  },
  highPrecision: {
    type: BOOL,
    default: false,
    label: "High precision",
    desc: "Keep floating-point precision through following Brightness/Contrast, Grayscale and RGB Invert steps in one GPU pass. Stops at masks, branches, reduced resolution or palette changes.",
  },
  palette: {
    type: PALETTE,
    default: palettes.nearest,
    desc: "Optional output palette and quantization",
  },
};

export const defaults = {
  highPrecision: false,
  brightness: optionTypes.brightness.default,
  contrast: optionTypes.contrast.default,
  exposure: optionTypes.exposure.default,
  gamma: optionTypes.gamma.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

type BrightnessContrastOptions = FilterOptionValues &
  typeof defaults & {
    _linearize?: boolean;
  };

export default defineFilter<BrightnessContrastOptions>({
  name: "Brightness/Contrast",
  func: (input, options) => renderColorPass(input, options ?? defaults),
  optionTypes,
  options: defaults,
  defaults,
  requiresGL: true,
  colorOperation: (o) =>
    paletteIsIdentity(o.palette as Parameters<typeof paletteIsIdentity>[0])
      ? {
          kind: "adjust",
          brightness: Number(o.brightness ?? 0),
          contrast: Number(o.contrast ?? 0),
          gamma: Number(o.gamma ?? 1),
          exposure: Number(o.exposure ?? 1),
          highPrecision: o.highPrecision === true,
        }
      : undefined,
});
