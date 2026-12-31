import { RANGE, COLOR, ENUM, PALETTE } from "../constants/controlTypes";
import { nearest } from "../palettes/index";
import { defineFilter } from "./types";
import { logFilterBackend } from "../utils/index";
import { applyPalettePassToCanvas, paletteIsIdentity } from "../palettes/backend";
import { renderCmykHalftoneGL } from "./cmykHalftoneGL";

export const optionTypes = {
  dotSize: {
    type: RANGE,
    range: [2, 20],
    step: 1,
    default: 6,
    label: "Screen pitch",
    desc: "Screen spacing (cell pitch) in pixels",
  },
  angleC: {
    type: RANGE,
    range: [0, 180],
    step: 5,
    default: 15,
    desc: "Cyan screen angle in degrees",
  },
  angleM: {
    type: RANGE,
    range: [0, 180],
    step: 5,
    default: 75,
    desc: "Magenta screen angle in degrees",
  },
  angleY: {
    type: RANGE,
    range: [0, 180],
    step: 5,
    default: 0,
    desc: "Yellow screen angle in degrees",
  },
  angleK: {
    type: RANGE,
    range: [0, 180],
    step: 5,
    default: 45,
    desc: "Black (key) screen angle in degrees",
  },
  dotShape: {
    type: ENUM,
    default: "ROUND",
    desc: "The shape that a dot grows in",
    options: [
      { name: "Round", value: "ROUND", desc: "Circles that meet late, in the dark tones" },
      {
        name: "Euclidean",
        value: "EUCLIDEAN",
        desc: "Round in light tones, square halfway, and round holes in dark ones, as in offset",
      },
      {
        name: "Elliptical",
        value: "ELLIPTICAL",
        desc: "Dots that join into chains first, for smooth skin and skies",
      },
      { name: "Diamond", value: "DIAMOND", desc: "Diamonds that meet at their corners" },
      { name: "Line", value: "LINE", desc: "Lines that swell with the tone" },
    ],
  },
  inks: {
    type: ENUM,
    default: "IDEAL",
    desc: "The colors of the inks, and of one ink over another",
    options: [
      { name: "Pure", value: "IDEAL", desc: "Cyan, magenta and yellow as bright as the screen" },
      { name: "Offset print", value: "PROCESS", desc: "Process inks on coated paper" },
      { name: "Newsprint", value: "NEWSPRINT", desc: "Duller inks that sink into newsprint" },
      { name: "One ink", value: "SINGLE", desc: "Only the black plate, in a color you choose" },
    ],
  },
  inkColor: {
    type: COLOR,
    default: [28, 26, 24],
    visibleWhen: (options: Record<string, unknown>) => options.inks === "SINGLE",
    desc: "Color of the one ink",
  },
  gain: {
    type: RANGE,
    range: [0, 0.4],
    step: 0.01,
    default: 0,
    label: "Dot gain",
    desc: "How much ink spreads into the paper. It darkens the middle tones the most",
  },
  black: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 1,
    label: "Black ink",
    visibleWhen: (options: Record<string, unknown>) => options.inks !== "SINGLE",
    desc: "How much of the dark is black ink instead of the three colors",
  },
  misregister: {
    type: RANGE,
    range: [0, 12],
    step: 0.5,
    default: 0,
    visibleWhen: (options: Record<string, unknown>) => options.inks !== "SINGLE",
    desc: "How far the color plates slip away from the black one, in pixels",
  },
  paperColor: { type: COLOR, default: [255, 250, 245], desc: "Background paper color" },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette and quantization" },
};

export const defaults = {
  dotSize: optionTypes.dotSize.default,
  angleC: optionTypes.angleC.default,
  angleM: optionTypes.angleM.default,
  angleY: optionTypes.angleY.default,
  angleK: optionTypes.angleK.default,
  dotShape: optionTypes.dotShape.default,
  inks: optionTypes.inks.default,
  inkColor: optionTypes.inkColor.default,
  gain: optionTypes.gain.default,
  black: optionTypes.black.default,
  misregister: optionTypes.misregister.default,
  paperColor: optionTypes.paperColor.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

const finite = (value: unknown, fallback: number, min: number, max: number) => {
  const parsed = typeof value === "number" ? value : Number.NaN;
  return Math.max(min, Math.min(max, Number.isFinite(parsed) ? parsed : fallback));
};

const validColor = (value: unknown, fallback: number[]): number[] =>
  Array.isArray(value) &&
  value.length >= 3 &&
  value.slice(0, 3).every((channel) => typeof channel === "number" && Number.isFinite(channel))
    ? value.slice(0, 3).map((channel) => Math.max(0, Math.min(255, channel)))
    : fallback;

// Solid inks and their overprints as shares of the paper, in the order of the bits cyan, magenta
// and yellow. They follow the aims of ISO 12647-2 for coated paper and 12647-3 for newsprint.
const INKS = new Map<string, { solids: number[][]; key: number[] }>([
  [
    "PROCESS",
    {
      solids: [
        [1, 1, 1],
        [0.0, 0.627, 0.893],
        [0.904, 0.05, 0.5],
        [0.167, 0.212, 0.525],
        [1, 0.929, 0.0],
        [0.0, 0.593, 0.279],
        [0.9, 0.12, 0.148],
        [0.23, 0.228, 0.225],
      ],
      key: [0.167, 0.166, 0.164],
    },
  ],
  [
    "NEWSPRINT",
    {
      solids: [
        [1, 1, 1],
        [0.165, 0.73, 0.924],
        [0.951, 0.466, 0.677],
        [0.451, 0.461, 0.672],
        [1, 0.946, 0.399],
        [0.301, 0.696, 0.48],
        [0.937, 0.451, 0.424],
        [0.461, 0.461, 0.47],
      ],
      key: [0.427, 0.412, 0.394],
    },
  ],
]);
const PURE = {
  solids: Array.from({ length: 8 }, (_, i) => [1 - (i & 1), 1 - ((i >> 1) & 1), 1 - (i >> 2)]),
  key: [0, 0, 0],
};

const wave = (v: number) => Math.cos(2 * Math.PI * v);
/** How late a place in a cell from -0.5 to 0.5 gets its ink. The shaders have the same. */
const SPOTS: Record<string, (x: number, y: number) => number> = {
  EUCLIDEAN: (x, y) => 0.5 - 0.25 * wave(x) - 0.25 * wave(y),
  ELLIPTICAL: (x, y) => 0.5 - 0.27 * wave(x) - 0.23 * wave(y),
  DIAMOND: (x, y) => Math.abs(x) + Math.abs(y),
  LINE: (_, y) => 2 * Math.abs(y),
};
export const SHAPES = ["ROUND", ...Object.keys(SPOTS)];
export const CURVE_STEPS = 64;
const curves = new Map<string, number[]>();
/** Where to cut a spot so that it covers each share of the paper from 0 to 1. */
const spotCurve = (shape: string) => {
  let curve = curves.get(shape);
  if (!curve) {
    const n = 256;
    const spot = SPOTS[shape];
    const late = Float64Array.from({ length: n * n }, (_, i) =>
      spot(((i % n) + 0.5) / n - 0.5, (Math.floor(i / n) + 0.5) / n - 0.5),
    ).sort();
    curve = Array.from({ length: CURVE_STEPS + 1 }, (_, i) =>
      i === 0 ? 0 : late[Math.min(n * n - 1, Math.round((i / CURVE_STEPS) * n * n))],
    );
    curves.set(shape, curve);
  }
  return curve;
};
const NO_CURVE = new Array<number>(CURVE_STEPS + 1).fill(0);

export const cmykScreens = (options: Partial<typeof defaults>) => {
  const dotSize = Math.round(finite(options.dotSize, defaults.dotSize, 2, 20));
  const angleC = finite(options.angleC, defaults.angleC, 0, 180);
  const angleM = finite(options.angleM, defaults.angleM, 0, 180);
  const angleY = finite(options.angleY, defaults.angleY, 0, 180);
  const angleK = finite(options.angleK, defaults.angleK, 0, 180);
  const paperColor = validColor(options.paperColor, defaults.paperColor);
  const shape = Math.max(0, SHAPES.indexOf(String(options.dotShape)));
  const single = options.inks === "SINGLE";
  const measured = INKS.get(String(options.inks));
  const set = measured ?? PURE;
  const slip = single ? 0 : finite(options.misregister, defaults.misregister, 0, 12);
  // The screens are worked out in eighths of a pixel.
  const slips = [1, -0.4, -0.6, 0.8, 0.2, -0.9, 0, 0].map((v) => Math.round(v * slip * 8) / 8);
  return {
    dotSize,
    angleC,
    angleM,
    angleY,
    angleK,
    paperColor,
    shape,
    /** 0 for pure inks, 1 for measured ones, and 2 for a single ink. */
    mode: single ? 2 : measured ? 1 : 0,
    gain: finite(options.gain, defaults.gain, 0, 0.4),
    black: finite(options.black, defaults.black, 0, 1),
    slips,
    solids: set.solids.flat(),
    key: single ? validColor(options.inkColor, defaults.inkColor).map((v) => v / 255) : set.key,
    curve: shape ? spotCurve(SHAPES[shape]) : NO_CURVE,
  };
};

const cmykHalftone = (input: any, options: Partial<typeof defaults> = defaults) => {
  const screens = cmykScreens(options);
  const palette = options.palette ?? defaults.palette;
  const W = input.width;
  const H = input.height;

  const rendered = renderCmykHalftoneGL(input, W, H, screens);
  if (!rendered) return input;
  const identity = paletteIsIdentity(palette);
  const out = identity ? rendered : applyPalettePassToCanvas(rendered, W, H, palette);
  logFilterBackend(
    "CMYK Halftone",
    "WebGL2",
    `dotSize=${screens.dotSize}${identity ? "" : "+palettePass"}`,
  );
  return out ?? input;
};

export default defineFilter({
  name: "CMYK Halftone",
  func: cmykHalftone,
  optionTypes,
  options: defaults,
  defaults,
  requiresGL: true,
});
