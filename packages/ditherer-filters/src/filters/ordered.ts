import { ACTION, ENUM, PALETTE, RANGE, THRESHOLD_MAP_PREVIEW } from "../constants/controlTypes";
import { defineFilter, type FilterOptionValues } from "./types";
import { nearest } from "../palettes/index";
import { BLUE_NOISE_MAP, BLUE_NOISE_SIZE, BLUE_NOISE_LEVELS } from "./blueNoise64";
import {
  scaleMatrix,
  resolvePaletteColorAlgorithm,
  logFilterBackend,
  reducePaletteToCap,
} from "../utils/index";
import { hash32 } from "./ditherLevelsContracts";
import { renderOrderedGL } from "./orderedGL";
import { MAX_COLORS } from "../palettes/paletteGL";

export const BAYER_2X2 = "BAYER_2X2";
export const BAYER_3X3 = "BAYER_3X3";
export const BAYER_4X4 = "BAYER_4X4";
export const BAYER_8X8 = "BAYER_8X8";
export const BAYER_16X16 = "BAYER_16X16";
export const SQUARE_5X5 = "SQUARE_5X5";
export const CORNER_4X4 = "CORNER_4X4";
export const BLOCK_VERTICAL_4X4 = "BLOCK_VERTICAL_4X4";
export const BLOCK_HORIZONTAL_4X4 = "BLOCK_HORIZONTAL_4X4";
export const HATCH_2X2 = "HATCH_2X2";
export const HATCH_3X3 = "HATCH_3X3";
export const HATCH_4X4 = "HATCH_4X4";
export const ALTERNATE_3X3 = "ALTERNATE_3X3";
export const DISPERSED_DOT_3X3 = "DISPERSED_DOT_3X3";
export const PATTERN_5X5 = "PATTERN_5X5";
export const BLUE_NOISE_16X16 = "BLUE_NOISE_16X16";
export const BLUE_NOISE_64X64 = "BLUE_NOISE_64X64";
export const WHITE_NOISE_64X64 = "WHITE_NOISE_64X64";
// Transposing a Bayer matrix mirrors the dither texture along the diagonal.
// The result is an equally valid dispersed-dot matrix — same statistical
// quality, opposite lean — so both orientations are worth having.
//
// The checked-in tables are not consistently oriented: 2x2/4x4 follow the
// standard recurrence M(2n) = [[4M(n), 4M(n)+2], [4M(n)+3, 4M(n)+1]] while
// 8x8/16x16 are its transpose (see test/filters/orderedThresholdMaps.test.ts).
// Rather than renormalise them — which would silently change every saved chain
// using 8x8 or 16x16 — each map's opposite orientation is offered alongside it.
export const BAYER_2X2_T = "BAYER_2X2_T";
export const BAYER_4X4_T = "BAYER_4X4_T";
export const BAYER_8X8_T = "BAYER_8X8_T";
export const BAYER_16X16_T = "BAYER_16X16_T";

export const THRESHOLD_POLARITY = {
  SHADOW: "SHADOW",
  CLASSIC: "CLASSIC",
} as const;

const WHITE_NOISE_SIZE = 64;
const WHITE_NOISE_LEVELS = WHITE_NOISE_SIZE * WHITE_NOISE_SIZE;

// map[y][x] -> map[x][y]. Bayer maps are square, so this stays rectangular.
const transposeMatrix = (mat: number[][]): number[][] =>
  mat.map((_, y) => mat.map((row) => row[y] ?? 0));

const generateWhiteNoiseMap = (size: number, seed: number) => {
  const cells = Array.from({ length: size * size }, (_, i) => ({
    i,
    v: hash32(i + seed),
  })).sort((a, b) => a.v - b.v || a.i - b.i);
  const ranks = new Array<number>(size * size);
  for (let rank = 0; rank < cells.length; rank++) ranks[cells[rank].i] = rank / cells.length;
  const map: number[][] = [];
  for (let y = 0; y < size; y++) {
    map.push(ranks.slice(y * size, (y + 1) * size));
  }
  return map;
};

// map[y][x]
const baseThresholdMaps = {
  [BAYER_2X2]: {
    width: 2,
    thresholdMap: scaleMatrix(
      [
        [0, 2],
        [3, 1],
      ],
      1 / 4,
    ),
  },
  [BAYER_3X3]: {
    width: 3,
    thresholdMap: scaleMatrix(
      [
        [0, 7, 3],
        [6, 5, 2],
        [4, 1, 8],
      ],
      1 / 9,
    ),
  },
  [BAYER_4X4]: {
    width: 4,
    thresholdMap: scaleMatrix(
      [
        [0, 8, 2, 10],
        [12, 4, 14, 6],
        [3, 11, 1, 9],
        [15, 7, 13, 5],
      ],
      1 / 16,
    ),
  },
  [BAYER_8X8]: {
    width: 8,
    thresholdMap: scaleMatrix(
      [
        [0, 48, 12, 60, 3, 51, 15, 63],
        [32, 16, 44, 28, 35, 19, 47, 31],
        [8, 56, 4, 52, 11, 59, 7, 55],
        [40, 24, 36, 20, 43, 27, 39, 23],
        [2, 50, 14, 62, 1, 49, 13, 61],
        [34, 18, 46, 30, 33, 17, 45, 29],
        [10, 58, 6, 54, 9, 57, 5, 53],
        [42, 26, 38, 22, 41, 25, 37, 21],
      ],
      1 / 64,
    ),
  },
  [BAYER_16X16]: {
    width: 16,
    thresholdMap: scaleMatrix(
      // prettier-ignore
      [
        [   0,192, 48,240, 12,204, 60,252,  3,195, 51,243, 15,207, 63,255 ],
        [ 128, 64,176,112,140, 76,188,124,131, 67,179,115,143, 79,191,127 ],
        [  32,224, 16,208, 44,236, 28,220, 35,227, 19,211, 47,239, 31,223 ],
        [ 160, 96,144, 80,172,108,156, 92,163, 99,147, 83,175,111,159, 95 ],
        [   8,200, 56,248,  4,196, 52,244, 11,203, 59,251,  7,199, 55,247 ],
        [ 136, 72,184,120,132, 68,180,116,139, 75,187,123,135, 71,183,119 ],
        [  40,232, 24,216, 36,228, 20,212, 43,235, 27,219, 39,231, 23,215 ],
        [ 168,104,152, 88,164,100,148, 84,171,107,155, 91,167,103,151, 87 ],
        [   2,194, 50,242, 14,206, 62,254,  1,193, 49,241, 13,205, 61,253 ],
        [ 130, 66,178,114,142, 78,190,126,129, 65,177,113,141, 77,189,125 ],
        [  34,226, 18,210, 46,238, 30,222, 33,225, 17,209, 45,237, 29,221 ],
        [ 162, 98,146, 82,174,110,158, 94,161, 97,145, 81,173,109,157, 93 ],
        [  10,202, 58,250,  6,198, 54,246,  9,201, 57,249,  5,197, 53,245 ],
        [ 138, 74,186,122,134, 70,182,118,137, 73,185,121,133, 69,181,117 ],
        [  42,234, 26,218, 38,230, 22,214, 41,233, 25,217, 37,229, 21,213 ],
        [ 170,106,154, 90,166,102,150, 86,169,105,153, 89,165,101,149, 85]
      ],
      1 / 256,
    ),
  },
  [SQUARE_5X5]: {
    width: 5,
    thresholdMap: scaleMatrix(
      [
        [40, 60, 150, 90, 10],
        [80, 170, 240, 200, 110],
        [140, 210, 250, 220, 130],
        [120, 190, 230, 180, 70],
        [20, 100, 160, 50, 30],
      ],
      1 / 255,
    ),
  },
  [DISPERSED_DOT_3X3]: {
    width: 3,
    thresholdMap: scaleMatrix(
      [
        [0, 6, 3],
        [4, 7, 2],
        [5, 1, 8],
      ],
      1 / 9,
    ),
  },
  [CORNER_4X4]: {
    width: 4,
    thresholdMap: scaleMatrix(
      [
        [0, 2, 5, 9],
        [1, 4, 8, 12],
        [3, 7, 11, 14],
        [6, 10, 13, 15],
      ],
      1 / 16,
    ),
  },
  [BLOCK_VERTICAL_4X4]: {
    width: 4,
    thresholdMap: scaleMatrix(
      [
        [0, 1, 2, 3],
        [0, 1, 2, 3],
        [0, 1, 2, 3],
        [0, 1, 2, 3],
      ],
      1 / 4,
    ),
    levels: 4,
  },
  [BLOCK_HORIZONTAL_4X4]: {
    width: 4,
    thresholdMap: scaleMatrix(
      [
        [0, 0, 0, 0],
        [1, 1, 1, 1],
        [2, 2, 2, 2],
        [3, 3, 3, 3],
      ],
      1 / 4,
    ),
    levels: 4,
  },
  [HATCH_2X2]: {
    width: 2,
    thresholdMap: scaleMatrix(
      [
        [0, 1],
        [1, 0],
      ],
      1 / 2,
    ),
    levels: 2,
  },
  [HATCH_3X3]: {
    width: 3,
    thresholdMap: scaleMatrix(
      [
        [0, 1, 2],
        [1, 2, 1],
        [2, 1, 0],
      ],
      1 / 3,
    ),
    levels: 3,
  },
  [HATCH_4X4]: {
    width: 4,
    thresholdMap: scaleMatrix(
      [
        [0, 1, 2, 3],
        [1, 2, 3, 2],
        [2, 3, 2, 1],
        [3, 2, 1, 0],
      ],
      1 / 4,
    ),
    levels: 4,
  },
  [ALTERNATE_3X3]: {
    width: 3,
    thresholdMap: scaleMatrix(
      [
        [0, 5, 1],
        [6, 2, 7],
        [3, 8, 4],
      ],
      1 / 9,
    ),
    levels: 9,
  },
  [PATTERN_5X5]: {
    width: 5,
    thresholdMap: scaleMatrix(
      [
        [2, 4, 2, 4, 2],
        [4, 1, 3, 1, 4],
        [2, 3, 0, 3, 2],
        [4, 1, 3, 1, 4],
        [2, 4, 2, 4, 2],
      ],
      1 / 5,
    ),
    levels: 5,
  },
  // Keep the original ordering, resolving ties in the old 64-bin map so
  // each cell contributes exactly one of the 256 threshold steps.
  [BLUE_NOISE_16X16]: {
    width: 16,
    thresholdMap: scaleMatrix(
      [
        [123, 19, 203, 80, 158, 35, 238, 7, 137, 53, 184, 96, 215, 28, 180, 69],
        [46, 232, 146, 12, 115, 210, 91, 171, 106, 222, 10, 153, 64, 128, 249, 195],
        [193, 68, 101, 253, 183, 57, 150, 23, 239, 78, 164, 212, 39, 108, 18, 141],
        [133, 174, 33, 221, 131, 2, 233, 117, 50, 190, 32, 93, 227, 175, 83, 49],
        [4, 87, 155, 52, 99, 198, 72, 181, 140, 103, 250, 134, 157, 0, 206, 244],
        [243, 207, 118, 226, 27, 165, 127, 42, 217, 17, 66, 196, 38, 122, 59, 160],
        [56, 148, 6, 179, 247, 82, 252, 94, 154, 237, 109, 176, 90, 235, 147, 26],
        [187, 107, 70, 142, 60, 214, 8, 202, 58, 129, 45, 220, 9, 186, 104, 209],
        [31, 223, 191, 16, 113, 168, 110, 169, 231, 86, 167, 145, 73, 47, 124, 71],
        [130, 159, 41, 236, 204, 29, 75, 34, 3, 200, 20, 97, 245, 201, 13, 251],
        [79, 254, 95, 62, 151, 242, 138, 224, 120, 149, 241, 55, 162, 111, 177, 37],
        [211, 14, 136, 189, 88, 43, 182, 54, 92, 213, 76, 185, 24, 225, 135, 89],
        [112, 170, 205, 5, 125, 228, 100, 161, 25, 173, 116, 230, 63, 152, 44, 199],
        [61, 36, 234, 77, 197, 15, 65, 246, 132, 51, 255, 139, 98, 1, 218, 121],
        [143, 192, 105, 156, 48, 144, 208, 30, 216, 84, 11, 194, 40, 248, 81, 22],
        [21, 219, 67, 240, 119, 85, 178, 114, 188, 163, 102, 74, 172, 126, 166, 229],
      ],
      1 / 256,
    ),
    levels: 256,
  },
  // 64×64 blue noise generated via void-and-cluster algorithm
  [BLUE_NOISE_64X64]: {
    width: BLUE_NOISE_SIZE,
    thresholdMap: BLUE_NOISE_MAP,
    levels: BLUE_NOISE_LEVELS,
  },
  [WHITE_NOISE_64X64]: {
    width: WHITE_NOISE_SIZE,
    thresholdMap: generateWhiteNoiseMap(WHITE_NOISE_SIZE, 0xd17b3d),
    levels: WHITE_NOISE_LEVELS,
  },
};

// Each transpose is derived from its sibling rather than transcribed, so the
// pair can never drift apart.
const thresholdMaps = {
  ...baseThresholdMaps,
  [BAYER_2X2_T]: {
    width: 2,
    thresholdMap: transposeMatrix(baseThresholdMaps[BAYER_2X2].thresholdMap as number[][]),
  },
  [BAYER_4X4_T]: {
    width: 4,
    thresholdMap: transposeMatrix(baseThresholdMaps[BAYER_4X4].thresholdMap as number[][]),
  },
  [BAYER_8X8_T]: {
    width: 8,
    thresholdMap: transposeMatrix(baseThresholdMaps[BAYER_8X8].thresholdMap as number[][]),
  },
  [BAYER_16X16_T]: {
    width: 16,
    thresholdMap: transposeMatrix(baseThresholdMaps[BAYER_16X16].thresholdMap as number[][]),
  },
};

type ThresholdMapKey = keyof typeof thresholdMaps;

const thresholdMapLabels: Record<ThresholdMapKey, string> = {
  [BAYER_2X2]: "Bayer 2x2",
  [BAYER_3X3]: "Bayer 3x3",
  [BAYER_4X4]: "Bayer 4x4",
  [BAYER_8X8]: "Bayer 8x8",
  [BAYER_16X16]: "Bayer 16x16",
  [SQUARE_5X5]: "Digital Halftone 5x5",
  [CORNER_4X4]: "Corner 4x4",
  [BLOCK_VERTICAL_4X4]: "Block Vertical 4x4",
  [BLOCK_HORIZONTAL_4X4]: "Block Horizontal 4x4",
  [HATCH_2X2]: "Hatch 2x2",
  [HATCH_3X3]: "Hatch 3x3",
  [HATCH_4X4]: "Hatch 4x4",
  [ALTERNATE_3X3]: "Alternate 3x3",
  [DISPERSED_DOT_3X3]: "Dispersed Dot 3x3",
  [PATTERN_5X5]: "Hatch 2x2 x3",
  [BLUE_NOISE_16X16]: "Blue Noise 16x16",
  [BLUE_NOISE_64X64]: "Blue Noise 64x64",
  [WHITE_NOISE_64X64]: "White Noise 64x64",
  [BAYER_2X2_T]: "Bayer 2x2 (transposed)",
  [BAYER_4X4_T]: "Bayer 4x4 (transposed)",
  [BAYER_8X8_T]: "Bayer 8x8 (transposed)",
  [BAYER_16X16_T]: "Bayer 16x16 (transposed)",
};

const resolveThresholdMapKey = (key: string): ThresholdMapKey =>
  Object.prototype.hasOwnProperty.call(thresholdMaps, key) ? (key as ThresholdMapKey) : HATCH_2X2;

// A diagonal shift never changes a checkerboard. Walk around a 2×2 cell
// instead, then visit its neighbour. These low coordinate bits give each
// pixel a different brightness band at two, four and eight Bayer phases.
const phases = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
  [2, 0],
  [3, 0],
  [3, 1],
  [2, 1],
];
export function orderedOffset(
  key: string,
  count: number,
  frame: number,
  scaleX: number,
  scaleY: number,
): [number, number] {
  if (count <= 1) return [0, 0];
  const phase = frame % count;
  if (key === BLUE_NOISE_16X16 || key === BLUE_NOISE_64X64 || key === WHITE_NOISE_64X64) {
    const shift = (phase * thresholdMaps[key].width) / count;
    return [Math.floor(shift * scaleX), Math.floor(shift * scaleY)];
  }
  if (key === BLOCK_HORIZONTAL_4X4 || key === BLOCK_VERTICAL_4X4) {
    const step = Math.floor((phase * 4) / Math.min(count, 4));
    return key === BLOCK_HORIZONTAL_4X4 ? [0, step * scaleY] : [step * scaleX, 0];
  }
  // Use the third row rather than wrapping a short tile back to its first cell.
  const [x, y] = phases[phase] ?? phases[0];
  if (x === 3 && thresholdMaps[resolveThresholdMapKey(key)].width === 3)
    return [y * scaleX, 2 * scaleY];
  return [x * scaleX, y * scaleY];
}

const applyThresholdPolarity = (map: Array<Array<number | null>>, polarity: string) =>
  polarity === THRESHOLD_POLARITY.CLASSIC
    ? map.map((row) => row.map((value) => 1 - (value ?? 0)))
    : map.map((row) => row.map((value) => value ?? 0));

export const getOrderedThresholdMapPreview = (
  key: string,
  polarity: string = THRESHOLD_POLARITY.SHADOW,
) => {
  const resolvedKey = resolveThresholdMapKey(key);
  const threshold = thresholdMaps[resolvedKey];
  const thresholdMap = applyThresholdPolarity(threshold.thresholdMap, polarity);
  return {
    key: resolvedKey,
    name: thresholdMapLabels[resolvedKey],
    width: threshold.thresholdMap[0]?.length ?? threshold.width,
    height: threshold.thresholdMap.length,
    levels: "levels" in threshold ? threshold.levels : threshold.width * threshold.width,
    thresholdMap,
  };
};

type OrderedPalette = {
  options?: {
    levels?: number;
    colors?: number[][];
    colorDistanceAlgorithm?: string;
  } & FilterOptionValues;
} & Record<string, unknown>;

type OrderedOptions = FilterOptionValues & {
  palette?: OrderedPalette;
  thresholdMap?: ThresholdMapKey;
  thresholdPolarity?: string;
  thresholdMapScaleX?: number;
  thresholdMapScaleY?: number;
  temporalPhases?: number;
  animSpeed?: number;
  _frameIndex?: number;
  _linearize?: boolean;
};

export const optionTypes = {
  thresholdMap: {
    type: ENUM,
    options: [
      { name: "Bayer 2×2", value: BAYER_2X2 },
      { name: "Bayer 2×2 (transposed)", value: BAYER_2X2_T },
      { name: "Bayer 3×3", value: BAYER_3X3 },
      { name: "Bayer 4×4", value: BAYER_4X4 },
      { name: "Bayer 4×4 (transposed)", value: BAYER_4X4_T },
      { name: "Bayer 8×8", value: BAYER_8X8 },
      { name: "Bayer 8×8 (transposed)", value: BAYER_8X8_T },
      { name: "Bayer 16×16", value: BAYER_16X16 },
      { name: "Bayer 16×16 (transposed)", value: BAYER_16X16_T },
      { name: "Dispersed Dot 3×3", value: DISPERSED_DOT_3X3 },
      { name: "Digital Halftone 5×5", value: SQUARE_5X5 },
      { name: "Corner 4×4", value: CORNER_4X4 },
      { name: "Block Vertical 4×4", value: BLOCK_VERTICAL_4X4 },
      { name: "Block Horizontal 4×4", value: BLOCK_HORIZONTAL_4X4 },
      { name: "Hatch 2×2", value: HATCH_2X2 },
      { name: "Hatch 3×3", value: HATCH_3X3 },
      { name: "Hatch 4×4", value: HATCH_4X4 },
      { name: "Alternate 3×3", value: ALTERNATE_3X3 },
      { name: "Hatch 2×2 ×3", value: PATTERN_5X5 },
      {
        name: "Blue Noise 16×16",
        value: BLUE_NOISE_16X16,
        desc: "Even grain with no visible grid. Repeats every 16 pixels.",
      },
      {
        name: "Blue Noise 64×64",
        value: BLUE_NOISE_64X64,
        desc: "Even grain with no visible grid. Repeats less often.",
      },
      {
        name: "White Noise 64×64",
        value: WHITE_NOISE_64X64,
        desc: "Rough, uneven grain, like static.",
      },
    ],
    default: HATCH_2X2,
    desc: "Dither pattern — larger matrices produce smoother gradients",
  },
  thresholdPolarity: {
    type: ENUM,
    options: [
      {
        name: "Shadow-preserving",
        value: THRESHOLD_POLARITY.SHADOW,
        desc: "Keeps dark areas dark.",
      },
      {
        name: "Classic bright",
        value: THRESHOLD_POLARITY.CLASSIC,
        desc: "The traditional look, which lifts near-black areas.",
      },
    ],
    default: THRESHOLD_POLARITY.SHADOW,
    desc: "Threshold polarity. Classic Bayer brightens near-black regions; shadow-preserving keeps the existing darker bias.",
  },
  thresholdPreview: {
    type: THRESHOLD_MAP_PREVIEW,
    label: "Threshold map",
    sourceOption: "thresholdMap",
    polarityOption: "thresholdPolarity",
    desc: "Preview of the tiled threshold texture",
  },
  thresholdMapScaleX: {
    type: RANGE,
    range: [1, 5],
    step: 1,
    default: 1,
    desc: "Stretch the dither pattern horizontally",
  },
  thresholdMapScaleY: {
    type: RANGE,
    range: [1, 5],
    step: 1,
    default: 1,
    desc: "Stretch the dither pattern vertically",
  },
  temporalPhases: {
    type: RANGE,
    range: [1, 8],
    step: 1,
    default: 1,
    desc: "Cycle threshold offset across frames — higher = more perceived colors over time",
  },
  animSpeed: {
    type: RANGE,
    rate: true,
    range: [1, 30],
    step: 1,
    default: 15,
    desc: "Preview animation frame rate",
    visibleWhen: (opts: OrderedOptions) => (opts.temporalPhases ?? 1) > 1,
  },
  animate: {
    type: ACTION,
    label: "Animate",
    toggle: true,
    desc: "Start or stop cycling the temporal threshold phases",
    action: (actions: any, inputCanvas: any, _f: any, options: any) => {
      if (actions.isAnimating()) {
        actions.stopAnimLoop();
      } else {
        actions.startAnimLoop(inputCanvas, options.animSpeed || 15);
      }
    },
    visibleWhen: (opts: OrderedOptions) => (opts.temporalPhases ?? 1) > 1,
  },
  palette: {
    type: PALETTE,
    default: nearest,
    desc: "Palette and quantization applied by the ordered-dither shader",
  },
};

const defaultThresholdMap = optionTypes.thresholdMap.default as ThresholdMapKey;

const defaults: OrderedOptions = {
  thresholdMap: defaultThresholdMap,
  thresholdPolarity: optionTypes.thresholdPolarity.default,
  thresholdMapScaleX: optionTypes.thresholdMapScaleX.default,
  thresholdMapScaleY: optionTypes.thresholdMapScaleY.default,
  temporalPhases: optionTypes.temporalPhases.default,
  animSpeed: optionTypes.animSpeed.default,
  palette: { ...optionTypes.palette.default, options: { levels: 2 } },
};

const ordered = (input: any, options: OrderedOptions = defaults) => {
  const palette = options.palette ?? defaults.palette;
  const thresholdMapKey = resolveThresholdMapKey(options.thresholdMap ?? defaultThresholdMap);
  const thresholdPolarity = options.thresholdPolarity ?? defaults.thresholdPolarity;
  const thresholdMapScaleX =
    typeof options.thresholdMapScaleX === "number"
      ? options.thresholdMapScaleX
      : (defaults.thresholdMapScaleX ?? 1);
  const thresholdMapScaleY =
    typeof options.thresholdMapScaleY === "number"
      ? options.thresholdMapScaleY
      : (defaults.thresholdMapScaleY ?? 1);
  const temporalPhases =
    typeof options.temporalPhases === "number"
      ? options.temporalPhases
      : (defaults.temporalPhases ?? 1);
  const frameIndex = typeof options._frameIndex === "number" ? options._frameIndex : 0;

  const threshold = thresholdMaps[thresholdMapKey] as {
    width: number;
    thresholdMap: number[][];
    levels?: number;
  };
  const [temporalOffsetX, temporalOffsetY] = orderedOffset(
    thresholdMapKey,
    temporalPhases,
    frameIndex,
    thresholdMapScaleX,
    thresholdMapScaleY,
  );

  const pOpts = palette?.options as
    | { levels?: number; colors?: number[][]; colorDistanceAlgorithm?: string }
    | undefined;
  const algo = resolvePaletteColorAlgorithm(palette);

  // The shader holds at most MAX_COLORS colors. Palette extraction and JSON
  // import both let a user build a longer one, and this filter is GL-only — a
  // truncated render is the final output, with no CPU path to fall back to. So
  // reduce by spread rather than letting the extra colors fall off the end.
  const requestedColors = pOpts?.colors?.length ?? 0;
  const paletteColors = pOpts?.colors ? reducePaletteToCap(pOpts.colors, MAX_COLORS) : null;
  const rendered = renderOrderedGL(input, input.width, input.height, {
    thresholdMap: threshold.thresholdMap,
    thresholdMapKey: String(thresholdMapKey),
    mapScaleX: thresholdMapScaleX,
    mapScaleY: thresholdMapScaleY,
    tempOffsetX: temporalOffsetX,
    tempOffsetY: temporalOffsetY,
    paletteLevels: pOpts?.levels ?? 256,
    invertThreshold: thresholdPolarity === THRESHOLD_POLARITY.CLASSIC,
    linearize: !!options._linearize,
    colors: paletteColors,
    algorithm: algo,
  });
  if (!rendered) return input;
  const space = options._linearize ? "linear" : "sRGB";
  const reducedNote =
    paletteColors && requestedColors > paletteColors.length
      ? ` K=${paletteColors.length}<-${requestedColors} (median-cut to shader cap)`
      : "";
  const palLabel = paletteColors ? `algo=${algo}${reducedNote}` : `levels=${pOpts?.levels ?? 256}`;
  logFilterBackend(
    "Ordered",
    "WebGL2",
    `${space} ${thresholdMapKey} ${thresholdPolarity} ${palLabel}`,
  );
  return rendered;
};

export default defineFilter({
  name: "Ordered",
  func: ordered,
  options: defaults,
  optionTypes,
  defaults,
  temporal: true,
  requiresGL: true,
});
