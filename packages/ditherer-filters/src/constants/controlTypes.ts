import { RGB_NEAREST, RGB_APPROX, LAB_NEAREST, OKLAB_NEAREST, HSV_NEAREST } from "./color";

import { SCALING_ALGORITHM } from "./optionTypes";

export const ACTION = "ACTION";
export const BOOL = "BOOL";
export const ENUM = "ENUM";
export const RANGE = "RANGE";
export const STRING = "STRING";
export const TEXT = "TEXT";
export const PALETTE = "PALETTE";
export const COLOR = "COLOR";
export const COLOR_ARRAY = "COLOR_ARRAY";
export const CURVE = "CURVE";
export const THRESHOLD_MAP_PREVIEW = "THRESHOLD_MAP_PREVIEW";

export const COLOR_DISTANCE_ALGORITHM = {
  type: ENUM,
  options: [
    {
      name: "RGB",
      value: RGB_NEAREST,
      desc: "Plain distance between RGB values. Fast, but can pick odd hues.",
    },
    {
      name: "RGB (perceptual approx.)",
      value: RGB_APPROX,
      desc: "RGB weighted for how eyes see each channel. A quick, good match.",
    },
    { name: "HSV", value: HSV_NEAREST, desc: "Compares hue, saturation and brightness." },
    { name: "Lab", value: LAB_NEAREST, desc: "Matches color differences as people see them." },
    {
      name: "OKLab",
      value: OKLAB_NEAREST,
      desc: "Like Lab, with steadier hues, especially in blues.",
    },
  ],
  default: RGB_APPROX,
};

export const SCALING_ALGORITHM_OPTIONS = {
  type: ENUM,
  options: [
    { name: "Auto", value: SCALING_ALGORITHM.AUTO },
    {
      name: "Pixelated",
      value: SCALING_ALGORITHM.PIXELATED,
      desc: "Keeps hard pixel edges when scaled.",
    },
  ],
  default: SCALING_ALGORITHM.AUTO,
};
