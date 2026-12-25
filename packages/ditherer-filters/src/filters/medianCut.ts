import { RANGE, ENUM } from "../constants/controlTypes";
import {
  cloneCanvas,
  fillBufferPixel,
  getBufferIndex,
  laba2rgba,
  logFilterBackend,
  rgba2laba,
} from "../utils/index";
import { pictureColors, type PictureColors } from "../utils/pictureColors";
import { defineFilter } from "./types";
import { MAX_PALETTE, medianCutGLAvailable, renderMedianCutGL } from "./medianCutGL";

const ADAPT = {
  MID: "MID",
  AVERAGE: "AVERAGE",
  FIRST: "FIRST",
};

const COLOR_MODE = {
  RGB: "RGB",
  LAB: "LAB",
};

const distSq = (a: number[], b: number[]) =>
  (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

const nearestColor = (pixel: number[], palette: number[][]) => {
  let best = palette[0];
  let bestDist = Infinity;
  for (let i = 0; i < palette.length; i++) {
    const color = palette[i];
    const d = distSq(pixel, color);
    if (d < bestDist) {
      bestDist = d;
      best = color;
    }
  }
  return best;
};

/** Some of the colors of a picture. `items` are places in the list of colors, in rising order. */
type Bucket = {
  items: Uint32Array;
  /** The color at the low end of the axis along which this was split off. */
  first: number;
  /** The axis along which the colors lie the furthest apart. */
  axis: Float64Array;
  least: number;
  range: number;
  weight: number;
};

const measure = (
  items: Uint32Array,
  first: number,
  axes: readonly Float64Array[],
  weights: Float64Array,
): Bucket => {
  const bucket: Bucket = { items, first, axis: axes[0], least: 0, range: -1, weight: 0 };
  for (const axis of axes) {
    let least = Infinity;
    let greatest = -Infinity;
    for (let i = 0; i < items.length; i += 1) {
      const value = axis[items[i]];
      if (value < least) least = value;
      if (value > greatest) greatest = value;
    }
    if (greatest - least > bucket.range) {
      bucket.axis = axis;
      bucket.least = least;
      bucket.range = greatest - least;
    }
  }
  for (let i = 0; i < items.length; i += 1) bucket.weight += weights[items[i]];
  return bucket;
};

const BINS = 256;
const binWeights = new Float64Array(BINS);

/**
 * The color with half of the weight up to and including it, going along the axis and, where that is
 * the same, by first appearance. Only the colors around the middle have to be sorted for it.
 */
const middleOf = ({ items, axis, least, range, weight }: Bucket, weights: Float64Array): number => {
  const scale = range > 0 ? Math.min(1, (BINS - 1) / range) : 0;
  binWeights.fill(0);
  for (let i = 0; i < items.length; i += 1) {
    binWeights[((axis[items[i]] - least) * scale) | 0] += weights[items[i]];
  }
  let bin = 0;
  let accumulated = 0;
  while (bin < BINS - 1 && accumulated + binWeights[bin] < weight * 0.5) {
    accumulated += binWeights[bin];
    bin += 1;
  }
  const around: number[] = [];
  for (let i = 0; i < items.length; i += 1) {
    if ((((axis[items[i]] - least) * scale) | 0) === bin) around.push(items[i]);
  }
  around.sort((a, b) => axis[a] - axis[b] || a - b);
  for (const item of around) {
    accumulated += weights[item];
    if (accumulated >= weight * 0.5) return item;
  }
  return around[around.length - 1] ?? items[items.length - 1];
};

const splitBucket = (
  bucket: Bucket,
  axes: readonly Float64Array[],
  weights: Float64Array,
): [Bucket, Bucket] => {
  const { items, axis } = bucket;
  const middle = middleOf(bucket, weights);
  const low = new Uint32Array(items.length);
  const high = new Uint32Array(items.length);
  let lows = 0;
  let highs = 0;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const value = axis[item];
    if (value < axis[middle] || (value === axis[middle] && item <= middle)) low[lows++] = item;
    else high[highs++] = item;
  }
  // Both sides get at least one color.
  if (highs === 0) {
    lows = 0;
    for (const item of items) if (item !== middle) low[lows++] = item;
    high[highs++] = middle;
  }
  const side = (list: Uint32Array) => {
    let first = list[0];
    for (let i = 1; i < list.length; i += 1) if (axis[list[i]] < axis[first]) first = list[i];
    return measure(list, first, axes, weights);
  };
  return [side(low.subarray(0, lows)), side(high.subarray(0, highs))];
};

const bucketRepresentative = (
  bucket: Bucket,
  { colors, weights }: PictureColors,
  axes: readonly Float64Array[],
  adaptMode: string,
  colorMode: string,
): number[] => {
  if (adaptMode !== "AVERAGE") {
    const color = colors[adaptMode === "FIRST" ? bucket.first : middleOf(bucket, weights)];
    return [color >>> 16, (color >>> 8) & 255, color & 255, 255];
  }
  const average = axes.map((axis) => {
    let sum = 0;
    for (const item of bucket.items) sum += axis[item] * weights[item];
    return sum / bucket.weight;
  });
  const rgb = colorMode === "LAB" ? laba2rgba([...average, 255]) : average;
  return [Math.round(rgb[0]), Math.round(rgb[1]), Math.round(rgb[2]), 255];
};

/** Build an adaptive palette with an explicit maximum rather than a power-of-two depth. */
export const buildMedianCutPalette = (
  buf: Uint8ClampedArray | Uint8Array,
  requestedColors: number,
  requestedAdaptMode: string,
  requestedColorMode = "RGB",
): number[][] => {
  const maxColors = Math.max(
    1,
    Math.floor(Number.isFinite(requestedColors) ? requestedColors : defaults.levels),
  );
  const adaptMode =
    requestedAdaptMode === "MID" ||
    requestedAdaptMode === "FIRST" ||
    requestedAdaptMode === "AVERAGE"
      ? requestedAdaptMode
      : defaults.adaptMode;
  const colorMode = requestedColorMode === "LAB" ? "LAB" : "RGB";
  const found = pictureColors(buf, Math.floor(buf.length / 4), 1);
  const { colors, weights } = found;
  if (colors.length === 0) return [];

  const axes = [0, 1, 2].map(() => new Float64Array(colors.length));
  for (let i = 0; i < colors.length; i += 1) {
    const rgb = [colors[i] >>> 16, (colors[i] >>> 8) & 255, colors[i] & 255, 255];
    const place = colorMode === "LAB" ? rgba2laba(rgb) : rgb;
    for (let axis = 0; axis < 3; axis += 1) axes[axis][i] = place[axis];
  }

  const everything = new Uint32Array(colors.length);
  for (let i = 0; i < colors.length; i += 1) everything[i] = i;
  const buckets = [measure(everything, 0, axes, weights)];
  while (buckets.length < maxColors) {
    let candidate = -1;
    let candidateScore = -1;
    for (let index = 0; index < buckets.length; index++) {
      const { items, range, weight } = buckets[index];
      if (items.length > 1 && range * weight > candidateScore) {
        candidate = index;
        candidateScore = range * weight;
      }
    }
    if (candidate < 0) break;
    buckets.splice(candidate, 1, ...splitBucket(buckets[candidate], axes, weights));
  }
  return buckets.map((bucket) => bucketRepresentative(bucket, found, axes, adaptMode, colorMode));
};

export const optionTypes = {
  levels: {
    type: RANGE,
    range: [2, 32],
    step: 1,
    default: 8,
    desc: "Maximum number of colors retained after median-cut palette generation",
  },
  sampleRate: {
    type: RANGE,
    range: [1, 16],
    step: 1,
    default: 2,
    desc: "Use every Nth source pixel when building the adaptive palette",
  },
  adaptMode: {
    type: ENUM,
    options: [
      { name: "Mid", value: ADAPT.MID, desc: "Uses the middle color of each group." },
      { name: "Average", value: ADAPT.AVERAGE, desc: "Blends each group into one color." },
      { name: "First", value: ADAPT.FIRST, desc: "Uses the color at the low end of each group." },
    ],
    default: ADAPT.MID,
    desc: "How each median-cut bucket is represented in the final palette",
  },
  colorMode: {
    type: ENUM,
    options: [
      { name: "RGB", value: COLOR_MODE.RGB },
      { name: "Lab", value: COLOR_MODE.LAB },
    ],
    default: COLOR_MODE.RGB,
    desc: "Color space used when splitting buckets during palette generation",
  },
};

export const defaults = {
  levels: optionTypes.levels.default,
  sampleRate: optionTypes.sampleRate.default,
  adaptMode: optionTypes.adaptMode.default,
  colorMode: optionTypes.colorMode.default,
};

const medianCutFilter = (input: any, options = defaults) => {
  const normalized = { ...defaults, ...options };
  const levels = Math.max(
    2,
    Math.min(32, Math.round(Number(normalized.levels) || defaults.levels)),
  );
  const sampleRate = Math.max(
    1,
    Math.min(16, Math.round(Number(normalized.sampleRate) || defaults.sampleRate)),
  );
  const adaptMode = normalized.adaptMode;
  const colorMode = normalized.colorMode;
  const output = cloneCanvas(input, false);
  const inputCtx = input.getContext("2d");
  const outputCtx = output.getContext("2d");
  if (!inputCtx || !outputCtx) return input;

  const W = input.width;
  const H = input.height;
  const buf = inputCtx.getImageData(0, 0, W, H).data;
  const step = Math.max(1, Math.round(sampleRate));

  const sampled = new Uint8ClampedArray(Math.ceil(W / step) * Math.ceil(H / step) * 4);
  let length = 0;
  let isVisible = false;
  for (let y = 0; y < H; y += step) {
    for (let x = 0; x < W; x += step) {
      const i = getBufferIndex(x, y, W);
      sampled[length++] = buf[i];
      sampled[length++] = buf[i + 1];
      sampled[length++] = buf[i + 2];
      sampled[length++] = buf[i + 3];
      if (buf[i + 3] > 0) isVisible = true;
    }
  }

  const palette = buildMedianCutPalette(isVisible ? sampled : buf, levels, adaptMode, colorMode);

  if (palette.length === 0) {
    outputCtx.putImageData(new ImageData(new Uint8ClampedArray(buf), W, H), 0, 0);
    return output;
  }

  // GL fast path: build pass ran on CPU (recursive tree partition doesn't
  // port well), but the per-pixel nearest-colour scan dominates on larger
  // canvases and maps cleanly to a fragment shader.
  if (
    medianCutGLAvailable() &&
    (options as { _webglAcceleration?: boolean })._webglAcceleration !== false &&
    palette.length > 0 &&
    palette.length <= MAX_PALETTE
  ) {
    const rendered = renderMedianCutGL(input, W, H, palette);
    if (rendered) {
      logFilterBackend("Median Cut", "WebGL2", `levels=${palette.length}`);
      return rendered;
    }
  }

  const outBuf = new Uint8ClampedArray(buf.length);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = getBufferIndex(x, y, W);
      const color = nearestColor([buf[i], buf[i + 1], buf[i + 2]], palette);
      fillBufferPixel(outBuf, i, color[0], color[1], color[2], buf[i + 3]);
    }
  }

  outputCtx.putImageData(new ImageData(outBuf, W, H), 0, 0);
  return output;
};

export default defineFilter({
  name: "Median Cut",
  func: medianCutFilter,
  optionTypes,
  options: defaults,
  defaults,
});
