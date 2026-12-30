import { readMotion, searchMotion, type MotionMeasure } from "../gl/motionSearch";
import type { TexEntry } from "../gl/index";
import {
  estimateMotionVector,
  toMotionVector,
  type MotionAnalysisBuffers,
  type MotionSourceMode,
  type MotionVector,
} from "./motionVectors";

/** Steps in one degree of hue, or in one level of saturation. */
const FINE = 4096;

type Measure = MotionMeasure & {
  /** What one level, or one degree, counts for. */
  scale: number;
  value: (r: number, g: number, b: number) => number;
};

const one = (
  key: string,
  scale: number,
  glsl: string,
  value: Measure["value"],
  circular = 0,
): Measure => ({ key, scale, glsl, value, circular, channels: 1 });

const MIN_MAX = `  int high = max(r, max(g, b));
  int low = min(r, min(g, b));
  int range = high - low;
`;

// What each source compares, in whole numbers, so that the CPU and the GPU add up the
// same and agree on ties. The two sides of an entry must stay the same.
const MEASURES: Record<MotionSourceMode, Measure> = {
  RGB: { ...one("RGB", 1, "  return ivec3(r, g, b);", () => 0), channels: 3 },
  RED: one("RED", 1, "  return ivec3(r);", (r) => r),
  GREEN: one("GREEN", 1, "  return ivec3(g);", (_r, g) => g),
  BLUE: one("BLUE", 1, "  return ivec3(b);", (_r, _g, b) => b),
  LUMA: one(
    "LUMA",
    10000,
    "  return ivec3(2126 * r + 7152 * g + 722 * b);",
    (r, g, b) => 2126 * r + 7152 * g + 722 * b,
  ),
  HUE: one(
    "HUE",
    FINE,
    `${MIN_MAX}  if (range == 0) return ivec3(0);
  int turn = high == r ? g - b + (g < b ? 6 * range : 0)
    : high == g ? b - r + 2 * range
    : r - g + 4 * range;
  return ivec3(${60 * FINE} * turn / range);`,
    (r, g, b) => {
      const high = Math.max(r, g, b);
      const range = high - Math.min(r, g, b);
      if (range === 0) return 0;
      const turn =
        high === r
          ? g - b + (g < b ? 6 * range : 0)
          : high === g
            ? b - r + 2 * range
            : r - g + 4 * range;
      return Math.floor((60 * FINE * turn) / range);
    },
    360 * FINE,
  ),
  HSV_SATURATION: one(
    "HSV_SATURATION",
    FINE,
    `${MIN_MAX}  return ivec3(high == 0 ? 0 : ${255 * FINE} * range / high);`,
    (r, g, b) => {
      const high = Math.max(r, g, b);
      return high === 0 ? 0 : Math.floor((255 * FINE * (high - Math.min(r, g, b))) / high);
    },
  ),
  VALUE: one("VALUE", 1, "  return ivec3(max(r, max(g, b)));", (r, g, b) => Math.max(r, g, b)),
  HSL_SATURATION: one(
    "HSL_SATURATION",
    FINE,
    `${MIN_MAX}  if (range == 0) return ivec3(0);
  return ivec3(${255 * FINE} * range / (255 - abs(high + low - 255)));`,
    (r, g, b) => {
      const high = Math.max(r, g, b);
      const low = Math.min(r, g, b);
      if (high === low) return 0;
      return Math.floor((255 * FINE * (high - low)) / (255 - Math.abs(high + low - 255)));
    },
  ),
  LIGHTNESS: one(
    "LIGHTNESS",
    2,
    `${MIN_MAX}  return ivec3(high + low);`,
    (r, g, b) => Math.max(r, g, b) + Math.min(r, g, b),
  ),
};

/** What one level counts for in the sums of a field. */
export const motionScale = (mode: MotionSourceMode): number => MEASURES[mode].scale;

export type MotionFieldRequest = {
  current: Uint8ClampedArray;
  previous: Uint8ClampedArray;
  width: number;
  height: number;
  cellSize: number;
  /** From the start of one block to the next. The size of a block if left out. */
  stride?: number;
  searchRadius: number;
  mode: MotionSourceMode;
};

/** The field as a texture, for a filter that goes on to draw with it. See `searchMotion`. */
export const motionFieldTexture = (request: MotionFieldRequest): TexEntry | null =>
  searchMotion({
    ...request,
    measure: MEASURES[request.mode],
    stride: request.stride ?? request.cellSize,
    radius: request.searchRadius,
  });

const prepare = ({ current, previous, mode }: MotionFieldRequest): MotionAnalysisBuffers => {
  const { value, scale, circular, channels } = MEASURES[mode];
  if (channels === 3) return { currentScalar: null, previousScalar: null, circularRange: 0 };
  // All of them stay below 2^24, up to where floats hold every whole number.
  const convert = (pixels: Uint8ClampedArray) => {
    const values = new Float32Array(pixels.length / 4);
    for (let at = 0, i = 0; at < values.length; at += 1, i += 4) {
      values[at] = value(pixels[i], pixels[i + 1], pixels[i + 2]);
    }
    return values;
  };
  return {
    currentScalar: convert(current),
    previousScalar: convert(previous),
    circularRange: circular,
    scale,
  };
};

/** WebGL and WebGPU return [dx, dy, unsigned sum of differences, 0] per block. */
export const unpackMotionField = (
  found: Int32Array,
  request: Omit<MotionFieldRequest, "current" | "previous">,
  threshold: number,
): MotionVector[] => {
  const { width, height, cellSize, searchRadius, mode, stride = cellSize } = request;
  const { scale, channels } = MEASURES[mode];
  const vectors: MotionVector[] = [];
  let at = 0;
  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride, at += 4) {
      const count = Math.min(cellSize, width - x) * Math.min(cellSize, height - y) * channels;
      const error = (found[at + 2] >>> 0) / count / scale;
      vectors.push(toMotionVector(found[at], found[at + 1], error, searchRadius, threshold));
    }
  }
  return vectors;
};

/**
 * One motion vector for each block, row by row, found on the GPU unless `useGL` is off.
 * Both ways give the same vectors.
 */
export const estimateMotionField = (
  request: MotionFieldRequest,
  threshold: number,
  useGL = true,
): { vectors: MotionVector[]; onGPU: boolean } => {
  const field = useGL ? motionFieldTexture(request) : null;
  const found = field && readMotion(field);
  if (found) return { vectors: unpackMotionField(found, request, threshold), onGPU: true };

  const { current, previous, width, height, cellSize, searchRadius, mode } = request;
  const stride = request.stride ?? cellSize;
  const vectors: MotionVector[] = [];
  const buffers = prepare(request);
  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      vectors.push(
        estimateMotionVector(
          current,
          previous,
          width,
          height,
          x,
          y,
          cellSize,
          searchRadius,
          threshold,
          mode,
          buffers,
        ),
      );
    }
  }
  return { vectors, onGPU: false };
};
