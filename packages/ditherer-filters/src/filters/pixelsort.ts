import { BOOL, ENUM, RANGE, PALETTE } from "../constants/controlTypes";
import { defineFilter, type FilterOptionValues } from "./types";
import * as palettes from "../palettes/index";
import { cloneCanvas, getBufferIndex, luminance, rgba, rgba2hsva, rgba2laba } from "../utils/index";
import { applyPaletteToBuffer } from "../palettes/backend";
import { sortSpan } from "../utils/sortSpan";

type IteratorInit = { x: number; y: number; i: number; w: number; h: number };
type IteratorResult = IteratorInit & { wrapX: boolean; wrapY: boolean; endInterval: boolean };
type IteratorFn = () => IteratorResult | null;

export const DIRECTION = {
  COLUMN: "COLUMN",
  ROW: "ROW",
  CIRCULAR: "CIRCULAR",
  SPIRAL: "SPIRAL",
  SPIRAL_CUT: "SPIRAL_CUT",
  DIAGONAL_TOP_RIGHT: "DIAGONAL_TOP_RIGHT",
};
export const SORT_DIRECTION = {
  ASCENDING: "ASCENDING",
  DESCENDING: "DESCENDING",
};

export const COMPARATOR = {
  LUMINANCE: "LUMINANCE",
  RGBA: "RGBA",
  GBRA: "GBRA",
  BGRA: "BGRA",
  HSVA: "HSVA",
  VSHA: "VSHA",
  SVHA: "SVHA",
  LABA: "LABA",
  ABLA: "ABLA",
  BALA: "BALA",
};

/** Where each comparator finds what it sorts by, the most important first. */
const KEY_ORDER: Record<string, readonly number[]> = {
  [COMPARATOR.RGBA]: [0, 1, 2],
  [COMPARATOR.GBRA]: [1, 2, 0],
  [COMPARATOR.BGRA]: [2, 1, 0],
  [COMPARATOR.HSVA]: [0, 1, 2],
  [COMPARATOR.SVHA]: [1, 2, 0],
  [COMPARATOR.VSHA]: [2, 1, 0],
  [COMPARATOR.LABA]: [0, 1, 2],
  [COMPARATOR.ABLA]: [1, 2, 0],
  [COMPARATOR.BALA]: [2, 1, 0],
};

/** The numbers that a comparator sorts pixels by. Descending order turns their sign. */
const sortKeys = (
  bytes: Uint8ClampedArray,
  luminances: Float64Array,
  count: number,
  comparator: string,
  sign: number,
): Float64Array[] => {
  const order = KEY_ORDER[comparator];
  if (!order) {
    const key = new Float64Array(count);
    for (let i = 0; i < count; i += 1) key[i] = luminances[i] * sign;
    return [key];
  }
  const convert =
    comparator === COMPARATOR.HSVA ||
    comparator === COMPARATOR.SVHA ||
    comparator === COMPARATOR.VSHA
      ? rgba2hsva
      : comparator === COMPARATOR.LABA ||
          comparator === COMPARATOR.ABLA ||
          comparator === COMPARATOR.BALA
        ? rgba2laba
        : null;
  if (!convert) {
    // Whole bytes fit into one number.
    const [first, second, third] = order;
    const key = new Float64Array(count);
    for (let i = 0, at = 0; i < count; i += 1, at += 4) {
      key[i] =
        (bytes[at + first] * 0x1000000 +
          bytes[at + second] * 0x10000 +
          bytes[at + third] * 0x100 +
          bytes[at + 3]) *
        sign;
    }
    return [key];
  }
  // Pictures repeat most of their colors, so remember what the last ones came to.
  const cacheBits = 16;
  const cachedColor = new Int32Array(1 << cacheBits).fill(-1);
  const cached = new Float64Array(3 << cacheBits);
  const keys = [0, 1, 2, 3].map(() => new Float64Array(count));
  const [first, second, third, alphas] = keys;
  for (let i = 0, at = 0; i < count; i += 1, at += 4) {
    const color = (bytes[at] << 16) | (bytes[at + 1] << 8) | bytes[at + 2];
    const slot = Math.imul(color, 0x9e3779b1) >>> (32 - cacheBits);
    if (cachedColor[slot] !== color) {
      cachedColor[slot] = color;
      const place = convert([bytes[at], bytes[at + 1], bytes[at + 2], 255]);
      for (let k = 0; k < 3; k += 1) cached[slot * 3 + k] = place[order[k]] * sign;
    }
    first[i] = cached[slot * 3];
    second[i] = cached[slot * 3 + 1];
    third[i] = cached[slot * 3 + 2];
    alphas[i] = bytes[at + 3] * sign;
  }
  return keys;
};

const spiralIterator =
  (endIntervalOnTurn: boolean) =>
  (init: IteratorInit): IteratorFn => {
    const { w, h } = init;
    const total = w * h;
    const cx = init.x + Math.floor(w / 2);
    const cy = init.y + Math.floor(h / 2);

    // Textbook square spiral walked outward from the centre, in offsets around
    // (cx, cy), emitting only the cells that land inside the image.
    //
    // The previous version bailed — `return null` — the first time the walk left
    // the image. A centre-out spiral has to leave it (the centre is never the true
    // centre for even dimensions, and the rings overhang the short axis), so it
    // stopped early: on a 6x6 it reached 25 of 36 pixels, never touching the top
    // row or the left column, and duplicated others because its ring bookkeeping
    // and its turn conditions disagreed. Out-of-range cells are skipped now, and
    // the walk runs until every pixel has been emitted exactly once.
    let ox = 0;
    let oy = 0;
    let dx = 0;
    let dy = -1;
    let emitted = 0;
    let steps = 0;
    // Enough room for the spiral to enclose the image from an off-centre start.
    const span = 2 * Math.max(w, h) + 2;
    const budget = span * span;

    return () => {
      while (emitted < total && steps < budget) {
        const x = cx + ox;
        const y = cy + oy;
        const inBounds = x >= 0 && y >= 0 && x < w && y < h;

        // Corners of the square spiral — where the walk changes heading.
        const turning = ox === oy || (ox < 0 && ox === -oy) || (ox > 0 && ox === 1 - oy);
        if (turning) {
          const swap = dx;
          dx = -dy;
          dy = swap;
        }
        ox += dx;
        oy += dy;
        steps += 1;

        if (!inBounds) continue;
        emitted += 1;

        return {
          x,
          y,
          i: getBufferIndex(x, y, w),
          w,
          h,
          wrapX: false,
          wrapY: false,
          endInterval: endIntervalOnTurn && turning,
        };
      }
      return null;
    };
  };

// Circular iterator: concentric rings from center, each ring is one interval
const circularIterator = (init: IteratorInit): IteratorFn => {
  const { w, h } = init;
  const cx = w / 2;
  const cy = h / 2;
  const maxR = Math.ceil(Math.sqrt(cx * cx + cy * cy));

  // Pre-compute all pixels sorted by radius, with ring boundaries
  const pixels: { x: number; y: number; r: number }[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const r = Math.sqrt(dx * dx + dy * dy);
      pixels.push({ x, y, r });
    }
  }
  // Sort by radius, then by angle for consistent ring ordering
  pixels.sort((a, b) => {
    const dr = a.r - b.r;
    if (Math.abs(dr) > 0.5) return dr;
    const angA = Math.atan2(a.y - cy, a.x - cx);
    const angB = Math.atan2(b.y - cy, b.x - cx);
    return angA - angB;
  });

  let idx = 0;
  const ringWidth = Math.max(1, (maxR / Math.min(w, h)) * 3);

  return () => {
    if (idx >= pixels.length) return null;

    const p = pixels[idx];
    const i = getBufferIndex(p.x, p.y, w);

    // End interval when the next pixel crosses into a new ring
    const nextP = idx + 1 < pixels.length ? pixels[idx + 1] : null;
    const endInterval = !nextP || Math.floor(nextP.r / ringWidth) !== Math.floor(p.r / ringWidth);

    idx++;
    return { x: p.x, y: p.y, i, w, h, wrapX: false, wrapY: false, endInterval };
  };
};

// Returns buffer indices
export const ITERATORS = {
  [DIRECTION.ROW]: (init: IteratorInit): IteratorFn => {
    let { x, y } = init;
    const { w, h } = init;
    let end = false;

    // Walks each row left-to-right, emitting the index of the pixel it is
    // actually on and ending the interval on the row's last real pixel.
    //
    // The previous version emitted an extra `x === w` step past the row's end
    // and carried `i` forward from it, which shifted every subsequent position
    // one pixel through the walk: each row was sorted from its neighbour's
    // pixels, the first pixel washed into the next row, and the final pixel ran
    // off the buffer — reading undefined, which `rgba()` turns into transparent
    // black, so the image ended on a phantom (0,0,0,0).
    return () => {
      if (end) {
        return null;
      }

      const atRowEnd = x === w - 1;
      const nextResult = {
        x,
        y,
        i: getBufferIndex(x, y, w),
        w,
        h,
        wrapX: atRowEnd,
        wrapY: false,
        endInterval: atRowEnd, // sort each row as one run
      };

      x += 1;
      if (x >= w) {
        x = 0;
        y += 1;
      }
      end = y >= h;

      return nextResult;
    };
  },
  [DIRECTION.COLUMN]: (init: IteratorInit): IteratorFn => {
    let { x, y } = init;
    const { w, h } = init;
    let end = false;

    // Walks each column top-to-bottom, emitting the index of the pixel it is
    // actually on and stopping at the last real row.
    //
    // The previous version carried `i` forward as `getBufferIndex(x, y, w) + 4`
    // — row-major stepping, borrowed from the ROW iterator where it happens to
    // be right. Down a column the next index is `+ w * 4`, so every emitted
    // position was shifted one step through the walk, and the loop ran on to
    // `y === h`, one row past the bottom. Reading there returns undefined, which
    // `rgba()` turns into transparent black, so each column had a phantom
    // (0,0,0,0) pixel sorted into it and lost its real brightest pixel to the
    // next column over. COLUMN is the default direction.
    return () => {
      if (end) {
        return null;
      }

      const atColumnEnd = y === h - 1;
      const nextResult = {
        x,
        y,
        i: getBufferIndex(x, y, w),
        w,
        h,
        wrapX: false,
        wrapY: atColumnEnd,
        endInterval: atColumnEnd, // sort each column as one run
      };

      y += 1;
      if (y >= h) {
        y = 0;
        x += 1;
      }
      end = x >= w;

      return nextResult;
    };
  },
  [DIRECTION.CIRCULAR]: circularIterator,
  [DIRECTION.SPIRAL_CUT]: spiralIterator(true),
  [DIRECTION.SPIRAL]: spiralIterator(false),
  [DIRECTION.DIAGONAL_TOP_RIGHT]: (init: IteratorInit): IteratorFn => {
    let { x, y, i } = init;
    const { w, h } = init;
    let end = false;
    let startX = x;
    let startY = y;

    return () => {
      if (end) {
        return null;
      }

      const wrapY = y === 0;
      const wrapX = x === w - 1;
      const endInterval = wrapY || wrapX;
      const nextResult = { x, y, i, w, h, wrapX, wrapY, endInterval };

      if (x === w - 1 || y === 0) {
        if (startY >= h - 1) {
          startX += 1;
          x = startX;
          y = h - 1;
        } else {
          startY += 1;
          y = startY;
          x = 0;
        }
      } else {
        x += 1;
        y -= 1;
      }

      i = getBufferIndex(x, y, w);
      end = (x === w - 1 && y === h - 1) || x >= w;

      return nextResult;
    };
  },
};

export const optionTypes = {
  direction: {
    type: ENUM,
    options: [
      { name: "Row", value: DIRECTION.ROW },
      { name: "Column", value: DIRECTION.COLUMN },
      { name: "Circular", value: DIRECTION.CIRCULAR },
      { name: "Spiral", value: DIRECTION.SPIRAL },
      { name: "Spiral (non-continuous)", value: DIRECTION.SPIRAL_CUT },
      { name: "Diagonal (top-right)", value: DIRECTION.DIAGONAL_TOP_RIGHT },
    ],
    default: DIRECTION.COLUMN,
    desc: "Pixel traversal direction for sorting",
  },
  sortDirection: {
    type: ENUM,
    options: [
      { name: "Ascending", value: SORT_DIRECTION.ASCENDING },
      { name: "Descending", value: SORT_DIRECTION.DESCENDING },
    ],
    default: SORT_DIRECTION.ASCENDING,
    desc: "Sort order — light-to-dark or dark-to-light",
  },
  comparator: {
    type: ENUM,
    options: [
      { name: "RGBA", value: COMPARATOR.RGBA },
      { name: "GBRA", value: COMPARATOR.GBRA },
      { name: "BGRA", value: COMPARATOR.BGRA },
      { name: "HSVA", value: COMPARATOR.HSVA },
      { name: "SVHA", value: COMPARATOR.SVHA },
      { name: "VSHA", value: COMPARATOR.VSHA },
      { name: "LABA", value: COMPARATOR.LABA },
      { name: "ABLA", value: COMPARATOR.ABLA },
      { name: "BALA", value: COMPARATOR.BALA },
      { name: "Luminance", value: COMPARATOR.LUMINANCE },
    ],
    default: COMPARATOR.LUMINANCE,
    desc: "Color space / channel priority for sorting",
  },
  sortPixelLuminanceAbove: {
    type: RANGE,
    range: [0, 255],
    step: 0.5,
    default: 50,
    desc: "Only sort pixels brighter than this",
  },
  sortPixelLuminanceBelow: {
    type: RANGE,
    range: [0, 255],
    step: 0.5,
    default: 200,
    desc: "Only sort pixels darker than this",
  },
  sortPixelLuminanceChangeAbove: {
    type: RANGE,
    range: [-255, 255],
    step: 1,
    default: -255,
    desc: "Min luminance delta to start a sort interval",
  },
  sortPixelLuminanceChangeBelow: {
    type: RANGE,
    range: [-255, 255],
    step: 1,
    default: 255,
    desc: "Max luminance delta to start a sort interval",
  },
  extraIntervalStartChance: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0,
    desc: "Chance for pixels outside the luminance gates to join or start sortable spans",
  },
  seed: {
    type: RANGE,
    range: [0, 9999],
    step: 1,
    default: 3141,
    desc: "Deterministic seed for additional span starts",
  },
  maxIntervalSize: {
    type: RANGE,
    range: [0, 5000],
    step: 1,
    default: 0,
    desc: "Max sorted run length — 0 = unlimited",
  },
  palette: {
    type: PALETTE,
    default: palettes.nearest,
    desc: "Optional output palette and quantization",
  },
  linearLuminance: {
    type: BOOL,
    default: false,
    desc: "Use linear-light luminance instead of sRGB",
  },
};

export const defaults = {
  direction: optionTypes.direction.default,
  sortDirection: optionTypes.sortDirection.default,
  comparator: optionTypes.comparator.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
  linearLuminance: optionTypes.linearLuminance.default,
  sortPixelLuminanceAbove: optionTypes.sortPixelLuminanceAbove.default,
  sortPixelLuminanceBelow: optionTypes.sortPixelLuminanceBelow.default,
  sortPixelLuminanceChangeAbove: optionTypes.sortPixelLuminanceChangeAbove.default,
  sortPixelLuminanceChangeBelow: optionTypes.sortPixelLuminanceChangeBelow.default,
  extraIntervalStartChance: optionTypes.extraIntervalStartChance.default,
  seed: optionTypes.seed.default,
  maxIntervalSize: optionTypes.maxIntervalSize.default,
};

type PixelsortPalette = {
  options?: FilterOptionValues;
} & Record<string, unknown>;

type PixelsortOptions = FilterOptionValues & {
  direction?: string;
  sortDirection?: string;
  comparator?: string;
  palette?: PixelsortPalette;
  linearLuminance?: boolean;
  sortPixelLuminanceAbove?: number;
  sortPixelLuminanceBelow?: number;
  sortPixelLuminanceChangeAbove?: number;
  sortPixelLuminanceChangeBelow?: number;
  extraIntervalStartChance?: number;
  seed?: number;
  maxIntervalSize?: number;
};

const mulberry32 = (seed: number) => {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
};

/** Turns rows into columns, in blocks that fit the cache of the processor. */
const transpose = (from: Uint32Array, to: Uint32Array, w: number, h: number): Uint32Array => {
  const block = 32;
  for (let top = 0; top < h; top += block) {
    const bottom = Math.min(top + block, h);
    for (let left = 0; left < w; left += block) {
      const right = Math.min(left + block, w);
      for (let y = top; y < bottom; y += 1) {
        for (let x = left; x < right; x += 1) to[x * h + y] = from[y * w + x];
      }
    }
  }
  return to;
};

// The way through a picture depends only on its size, and following it is slow, so keep the last
// one for the next frame of a video. A place where a run has to end is stored as `~place`.
let lastPath: { key: string; path: Int32Array } | null = null;

const pathThrough = (direction: string, w: number, h: number): Int32Array => {
  const key = [direction, w, h].join();
  if (lastPath?.key === key) return lastPath.path;
  const path = new Int32Array(w * h);
  let length = 0;
  const next = ITERATORS[direction]({ i: 0, x: 0, y: 0, w, h });
  for (let step = next(); step; step = next()) {
    path[length++] = step.endInterval ? ~(step.i / 4) : step.i / 4;
  }
  lastPath = { key, path: path.subarray(0, length) };
  return lastPath.path;
};

const pixelsortFilter = (input: any, options: PixelsortOptions = defaults) => {
  const {
    direction = defaults.direction,
    sortDirection = defaults.sortDirection,
    comparator = defaults.comparator,
    sortPixelLuminanceAbove = defaults.sortPixelLuminanceAbove,
    sortPixelLuminanceBelow = defaults.sortPixelLuminanceBelow,
    sortPixelLuminanceChangeAbove = defaults.sortPixelLuminanceChangeAbove,
    sortPixelLuminanceChangeBelow = defaults.sortPixelLuminanceChangeBelow,
    extraIntervalStartChance = defaults.extraIntervalStartChance,
    seed = defaults.seed,
    maxIntervalSize = defaults.maxIntervalSize,
    palette = defaults.palette,
    linearLuminance = defaults.linearLuminance,
  } = options;

  const random = mulberry32(Number.isFinite(seed) ? Math.round(seed) : defaults.seed);
  const extraStartChance = Number.isFinite(extraIntervalStartChance)
    ? Math.max(0, Math.min(1, extraIntervalStartChance))
    : defaults.extraIntervalStartChance;
  const intervalLimit = Number.isFinite(maxIntervalSize)
    ? Math.max(0, Math.floor(maxIntervalSize))
    : defaults.maxIntervalSize;
  const output = cloneCanvas(input, false);

  const inputCtx = input.getContext("2d");
  const outputCtx = output.getContext("2d");

  if (!inputCtx || !outputCtx) {
    return input;
  }

  const buf = inputCtx.getImageData(0, 0, input.width, input.height).data;

  const frame = new Uint32Array(buf.buffer, buf.byteOffset, buf.length / 4);
  // Going down the columns of a picture is slow, so turn it and follow its rows.
  const isTurned = direction === DIRECTION.COLUMN;
  const [w, h] = isTurned ? [input.height, input.width] : [input.width, input.height];
  const pixels = isTurned ? transpose(frame, new Uint32Array(frame.length), h, w) : frame;

  // What each value of a channel adds to `luminance`.
  const [red, green, blue] = [0, 1, 2].map((channel) =>
    Float64Array.from({ length: 256 }, (_, value) => {
      const color = rgba(0, 0, 0, 1);
      color[channel] = value;
      return luminance(color, linearLuminance);
    }),
  );

  // The pixels to sort, run after run. `ends` holds where each run ends.
  const path = pathThrough(isTurned ? DIRECTION.ROW : direction, w, h);
  const picked = new Uint32Array(path.length);
  const trail = new Uint32Array(path.length);
  const luminances = new Float64Array(path.length);
  const ends = new Uint32Array(path.length);
  let count = 0;
  let runs = 0;
  let runStart = 0;
  let lastLum = 0;

  for (let step = 0; step < path.length; step += 1) {
    const isEnd = path[step] < 0;
    const place = isEnd ? ~path[step] : path[step];
    const pixel = pixels[place];
    const pixelLum =
      (red[pixel & 255] + green[(pixel >>> 8) & 255] + blue[(pixel >>> 16) & 255]) * (pixel >>> 24);
    const lumDelta = step > 0 ? lastLum - pixelLum : 0;
    lastLum = pixelLum;

    const inLuminosityWindow =
      pixelLum >= sortPixelLuminanceAbove && pixelLum <= sortPixelLuminanceBelow;

    const enoughLuminosityDelta =
      lumDelta >= sortPixelLuminanceChangeAbove && lumDelta <= sortPixelLuminanceChangeBelow;

    const isSorted =
      (inLuminosityWindow && enoughLuminosityDelta) ||
      (extraStartChance > 0 && random() < extraStartChance);
    if (isSorted) {
      trail[count] = place;
      picked[count] = pixel;
      luminances[count] = pixelLum;
      count += 1;
    }
    // Iterator boundaries and the user limit are both inclusive: a maximum
    // of N means no completed interval can contain N+1 pixels.
    const isFull = isEnd || (intervalLimit > 0 && count - runStart >= intervalLimit);
    if (count > runStart && (!isSorted || isFull)) {
      ends[runs++] = count;
      runStart = count;
    }
  }
  if (count > runStart) ends[runs++] = count;

  const pickedBytes = new Uint8ClampedArray(picked.buffer, 0, count * 4);
  const keys = sortKeys(
    pickedBytes,
    luminances,
    count,
    comparator,
    sortDirection === SORT_DIRECTION.ASCENDING ? 1 : -1,
  );
  const order = new Uint32Array(count);
  for (let i = 0; i < count; i += 1) order[i] = i;
  for (let run = 0, start = 0; run < runs; run += 1) {
    sortSpan(order, start, ends[run], keys);
    start = ends[run];
  }

  applyPaletteToBuffer(
    pickedBytes,
    pickedBytes,
    count,
    1,
    palette,
    options._wasmAcceleration !== false,
  );
  for (let i = 0; i < count; i += 1) pixels[trail[i]] = picked[order[i]];
  if (isTurned) transpose(pixels, frame, w, h);

  outputCtx.putImageData(new ImageData(buf, output.width, output.height), 0, 0);
  return output;
};

export default defineFilter({
  name: "Pixelsort",
  func: pixelsortFilter,
  optionTypes,
  options: defaults,
  defaults,
  description: "Deterministically sort gated pixel spans by luminance or color-space channel order",
  noWASM:
    "The spans are found and sorted by counting in typed arrays, which takes little longer than reading the picture back, so native code has not much left to save.",
  noGL: "Where a pixel lands depends on its whole span, and WebGL2 has no compute shaders to sort one. Counting sort on the CPU is fast enough for video.",
});
