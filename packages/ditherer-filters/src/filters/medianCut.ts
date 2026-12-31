import { RANGE, ENUM } from "../constants/controlTypes";
import {
  cloneCanvas,
  fillBufferPixel,
  getBufferIndex,
  laba2rgba,
  logFilterBackend,
  rgba2laba,
} from "../utils/index";
import { choosePalette, pictureColors, type PictureColors } from "../utils/pictureColors";
import { defineFilter } from "./types";
import { MAX_PALETTE, renderMedianCutGL } from "./medianCutGL";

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

type Axis = Float64Array | Uint8Array;

/** Some of the colors of a picture. `items` are places in the list of colors, in rising order. */
type Bucket = {
  items: Uint32Array;
  /** The color at the low end of the axis along which this was split off. */
  first: number;
  /** The axis along which the colors lie the furthest apart. */
  axis: Axis;
  least: number;
  range: number;
  weight: number;
};

const measure = (
  items: Uint32Array,
  axes: readonly Axis[],
  weights: Float64Array,
  parent?: Axis,
): Bucket => {
  const [a, b, c] = axes;
  let minA = Infinity,
    minB = Infinity,
    minC = Infinity;
  let maxA = -Infinity,
    maxB = -Infinity,
    maxC = -Infinity;
  let weight = 0,
    first = items[0];
  // Read the three coordinates together while each color is in cache.
  for (let i = 0; i < items.length; i++) {
    const id = items[i];
    minA = Math.min(minA, a[id]);
    maxA = Math.max(maxA, a[id]);
    minB = Math.min(minB, b[id]);
    maxB = Math.max(maxB, b[id]);
    minC = Math.min(minC, c[id]);
    maxC = Math.max(maxC, c[id]);
    weight += weights[id];
    if (parent && parent[id] < parent[first]) first = id;
  }
  const ranges = [maxA - minA, maxB - minB, maxC - minC];
  const selected = ranges.indexOf(Math.max(...ranges));
  return {
    items,
    first,
    weight,
    axis: axes[selected],
    least: [minA, minB, minC][selected],
    range: ranges[selected],
  };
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
  // RGB bins hold one exact channel value. Stable splits keep these
  // equal values in first-appearance order, so no secondary sort is needed.
  if (axis instanceof Uint8Array) {
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (axis[item] !== least + bin) continue;
      accumulated += weights[item];
      if (accumulated >= weight * 0.5) return item;
    }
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
  axes: readonly Axis[],
  weights: Float64Array,
): [Bucket, Bucket] => {
  const { items, axis } = bucket;
  const middle = middleOf(bucket, weights);
  // A stable partition can reuse the old list for its low side.
  const low = items;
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
  return [
    measure(low.subarray(0, lows), axes, weights, axis),
    measure(high.subarray(0, highs), axes, weights, axis),
  ];
};

const bucketRepresentative = (
  bucket: Bucket,
  { colors, weights }: PictureColors,
  axes: readonly Axis[],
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
  return sampleMedianCutPalette(
    buf,
    Math.floor(buf.length / 4),
    1,
    requestedColors,
    1,
    requestedAdaptMode,
    requestedColorMode,
  );
};

/** Sample the original grid once. A fully transparent sample falls back to the visible picture. */
export function sampleMedianCutPalette(
  buf: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  requestedColors: number,
  sampleRate: number,
  requestedAdaptMode: string,
  requestedColorMode: string,
) {
  const step = Math.max(1, Math.round(sampleRate) || 1);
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
  let found = pictureColors(buf, width, height, step);
  if (step > 1 && found.colors.length === 0) found = pictureColors(buf, width, height);
  const { colors, weights } = found;
  if (colors.length === 0) return [];

  const axes = [0, 1, 2].map(() =>
    colorMode === "LAB" ? new Float64Array(colors.length) : new Uint8Array(colors.length),
  );
  const everything = new Uint32Array(colors.length);
  for (let i = 0; i < colors.length; i++) {
    const r = colors[i] >>> 16,
      g = (colors[i] >>> 8) & 255,
      b = colors[i] & 255;
    if (colorMode === "LAB") {
      const lab = rgba2laba([r, g, b, 255]);
      axes[0][i] = lab[0];
      axes[1][i] = lab[1];
      axes[2][i] = lab[2];
    } else {
      axes[0][i] = r;
      axes[1][i] = g;
      axes[2][i] = b;
    }
    everything[i] = i;
  }
  const buckets = [measure(everything, axes, weights)];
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
}

export const optionTypes = {
  levels: {
    type: RANGE,
    range: [2, MAX_PALETTE],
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
      { name: "Middle", value: ADAPT.MID, desc: "Uses the middle color of each group." },
      { name: "Average", value: ADAPT.AVERAGE, desc: "Blends each group into one color." },
      { name: "Lowest", value: ADAPT.FIRST, desc: "Uses the color at the low end of each group." },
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
    Math.min(MAX_PALETTE, Math.round(Number(normalized.levels) || defaults.levels)),
  );
  const sampleRate = Math.max(
    1,
    Math.min(16, Math.round(Number(normalized.sampleRate) || defaults.sampleRate)),
  );
  const adaptMode = normalized.adaptMode;
  const colorMode = normalized.colorMode;
  const inputCtx = input.getContext("2d");
  if (!inputCtx) return input;

  const W = input.width;
  const H = input.height;
  const buf = inputCtx.getImageData(0, 0, W, H).data;
  const palette = choosePalette(options, () =>
    sampleMedianCutPalette(buf, W, H, levels, sampleRate, adaptMode, colorMode),
  );

  if ((options as { _webglAcceleration?: boolean })._webglAcceleration !== false) {
    const rendered = renderMedianCutGL(input, W, H, palette);
    if (rendered) {
      logFilterBackend("Median Cut", "WebGL2", `levels=${palette.length}`);
      return rendered;
    }
  }

  const output = cloneCanvas(input, false);
  const outputCtx = output.getContext("2d");
  if (!outputCtx) return input;
  if (palette.length === 0) {
    outputCtx.putImageData(new ImageData(new Uint8ClampedArray(buf), W, H), 0, 0);
    return output;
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
