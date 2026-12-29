// NO WEBGL PATH:
// Error-diffusion dithering (Floyd-Steinberg, Atkinson, Jarvis, Stucki,
// Sierra, Burkes, and every other kernel this factory produces) has a hard
// sequential data dependency — each pixel's quantised output feeds error into
// forward neighbours that haven't been processed yet. Fragment shaders are
// strictly gather-only and process all pixels in parallel, so the algorithm
// can't be expressed in GL without changing the output semantics. The WASM
// path handles this well and is the permanent home for these filters.
// Parallel dithering (Bayer matrices, blue noise, halftone) is covered by
// `ordered.ts` / `halftone.ts`, both of which are GL-accelerated.
import {
  rgba2oklaba,
  cloneCanvas,
  fillBufferPixel,
  srgbBufToLinearFloat,
  linearFloatToSrgbBuf,
  linearPaletteGetColor,
  wasmErrorDiffuseBuffer,
  wasmErrorDiffuseCustomOrder,
  wasmIsLoaded,
  colorAlgorithmToWasmMode,
  resolvePaletteColorAlgorithm,
  logFilterWasmStatus,
  WASM_PALETTE_MODE,
  WASM_ROW_ALT,
  WASM_ERR_STRATEGY,
} from "../utils/index";
import type { FilterDefinition, FilterOptionValues } from "./types";

import { BOOL, ENUM, PALETTE, RANGE, ACTION } from "../constants/controlTypes";
import * as palettes from "../palettes/index";

// Top-level scan strategy. Horizontal/Vertical sweep rows or columns and use
// the row-alternation pattern; the rest walk the image in their own order and
// ignore rowAlternation.
export const ORDER = {
  HORIZONTAL: "HORIZONTAL",
  VERTICAL: "VERTICAL",
  HILBERT: "HILBERT",
  SPIRAL: "SPIRAL",
  DIAGONAL: "DIAGONAL",
  RANDOM_PIXEL: "RANDOM_PIXEL",
};

// Per-row direction pattern, only meaningful for HORIZONTAL/VERTICAL scan orders.
export const ROW_ALT = {
  BOUSTROPHEDON: "BOUSTROPHEDON",
  REVERSE: "REVERSE",
  BLOCK2: "BLOCK2",
  BLOCK3: "BLOCK3",
  BLOCK4: "BLOCK4",
  BLOCK8: "BLOCK8",
  TRIANGULAR: "TRIANGULAR",
  GRAYCODE: "GRAYCODE",
  BITREVERSE: "BITREVERSE",
  PRIME: "PRIME",
  RANDOM: "RANDOM",
};

// How to distribute the per-pixel error in custom-order scans (Hilbert/Spiral/
// Diagonal/Random Pixel). Each strategy trades off energy preservation vs.
// visible boundary artifacts ("stitch seams").
export const ERR_STRATEGY = {
  RENORMALIZE: "RENORMALIZE", // energy-preserving — visible seams at sub-quadrant boundaries
  CLAMPED: "CLAMPED", // renormalize but cap the scale factor (default)
  DROP: "DROP", // raw weights, energy lost into visited targets — darker output
  ROTATE: "ROTATE", // rotate kernel each step to follow the curve direction
  SYMMETRIC: "SYMMETRIC", // ignore filter kernel, use uniform 8-neighbor distribution
};

export const TEMPORAL_MODE = {
  OFF: "OFF",
  BLEED: "BLEED",
  VOTE: "VOTE",
  HOLD: "HOLD",
};

const CUSTOM_ORDERS = new Set<string>([
  ORDER.HILBERT,
  ORDER.SPIRAL,
  ORDER.DIAGONAL,
  ORDER.RANDOM_PIXEL,
]);

// Cap for CLAMPED renormalization. ~2× lets pixels with most neighbors
// already-visited push a bit harder without spiking 8–16× as bare
// renormalization does at sub-quadrant boundaries.
const CLAMP_MAX_SCALE = 2;

// Uniform 8-neighbor kernel for the SYMMETRIC strategy. Total weight = 1.
const SYMMETRIC_TUPLES = [
  { dx: -1, dy: -1, weight: 1 / 8 },
  { dx: 0, dy: -1, weight: 1 / 8 },
  { dx: 1, dy: -1, weight: 1 / 8 },
  { dx: -1, dy: 0, weight: 1 / 8 },
  { dx: 1, dy: 0, weight: 1 / 8 },
  { dx: -1, dy: 1, weight: 1 / 8 },
  { dx: 0, dy: 1, weight: 1 / 8 },
  { dx: 1, dy: 1, weight: 1 / 8 },
];
const readU8 = (buf: Uint8ClampedArray, index: number) => buf[index] ?? 0;
const readF32 = (buf: Float32Array, index: number) => buf[index] ?? 0;
const readTuple = (tuples: Tuple[], index: number): Tuple =>
  tuples[index] ?? { dx: 0, dy: 0, weight: 0 };

// Round to f32 after every arithmetic step in the error-diffusion loops below,
// because the Rust kernel does — its error buffer, kernel weights and scale are
// all f32, so each of its operations rounds where JS's f64 would not.
//
// This is not pedantry, it is the whole of the remaining JS/WASM divergence.
// `errBuf` is a Float32Array on both sides, so the *store* already rounds
// identically, and an f32+f32 sum computed in f64 and rounded once is bit-equal
// to an f32 add (IEEE gives correctly-rounded results either way). Only the
// products feeding it stayed wide: `er`, `scale`, `weight * scale` and
// `er * weight` are f64 here and f32 there. The difference is ~1e-7 and is
// discarded by the very next store — so it buys no accuracy, only disagreement.
//
// Error diffusion then amplifies it without limit: a last-bit difference flips
// any pixel that lands that close to the bisector between two palette entries,
// and the flip cascades into its neighbours' error. Onset is a function of
// pixel count, which is why this looked fixed at 256x256 and was 17-27% apart
// at 768x768 (docs/plan/059). Matching the arithmetic is what turns "agrees up
// to a size" into "agrees".
//
// Only the JS fallback pays this — a fround is one machine instruction once
// JIT-compiled, and the WASM path is untouched. The alternative, widening the
// kernel's error buffer to f64, would cost 2x bandwidth on the path that
// actually ships to fix a fallback nobody sees.
const f32 = Math.fround;

type ErrorDiffusingRuntimeOptions = FilterOptionValues & {
  palette?: {
    getColor?: {
      bivarianceHack(color: number[], options?: FilterOptionValues): number[];
    }["bivarianceHack"];
    options?: FilterOptionValues;
  } & Record<string, unknown>;
  serpentine?: boolean;
  perceptual?: boolean;
  temporalMode?: string;
  temporalBleed?: number;
  voteWindow?: number;
  scanOrder?: string;
  rowAlternation?: string;
  errorStrategy?: string;
  _frameIndex?: number;
  _chainIndex?: number;
  _inputPixels?: Uint8ClampedArray | null;
  _prevInput?: Uint8ClampedArray | null;
  _prevOutput?: Uint8ClampedArray | null;
  _linearize?: boolean;
};

// Visibility predicates: only show row-major options when scanOrder is row-major,
// only show errorStrategy when scanOrder is custom-order.
const isRowMajorOrder = (opts: ErrorDiffusingRuntimeOptions) =>
  !CUSTOM_ORDERS.has(opts.scanOrder || ORDER.HORIZONTAL);
const isCustomOrderOpts = (opts: ErrorDiffusingRuntimeOptions) =>
  CUSTOM_ORDERS.has(opts.scanOrder || ORDER.HORIZONTAL);
const usesTemporalBleed = (opts: ErrorDiffusingRuntimeOptions) =>
  (opts.temporalMode || TEMPORAL_MODE.BLEED) === TEMPORAL_MODE.BLEED;
const usesTemporalVote = (opts: ErrorDiffusingRuntimeOptions) =>
  opts.temporalMode === TEMPORAL_MODE.VOTE;

export const optionTypes = {
  serpentine: {
    type: BOOL,
    default: true,
    visibleWhen: isRowMajorOrder,
    desc: "Alternate scan direction per row to reduce directional artifacts (only affects Horizontal/Vertical scan orders)",
  },
  scanOrder: {
    type: ENUM,
    options: [
      { name: "Horizontal", value: ORDER.HORIZONTAL },
      { name: "Vertical", value: ORDER.VERTICAL },
      {
        name: "Hilbert Curve",
        value: ORDER.HILBERT,
        desc: "One winding path that stays local, so no direction stands out.",
      },
      { name: "Spiral", value: ORDER.SPIRAL, desc: "One path that winds around the image." },
      { name: "Diagonal", value: ORDER.DIAGONAL, desc: "Walks corner to corner." },
      {
        name: "Random Pixel",
        value: ORDER.RANDOM_PIXEL,
        desc: "Visits pixels in a scattered order, for a grainy look.",
      },
    ],
    default: ORDER.HORIZONTAL,
    desc: "How pixels are walked. Horizontal/Vertical sweep rows or columns; the rest follow space-filling or chaotic visit orders.",
  },
  rowAlternation: {
    type: ENUM,
    options: [
      {
        name: "Boustrophedon",
        value: ROW_ALT.BOUSTROPHEDON,
        desc: "Every other row runs backwards. The usual choice.",
      },
      { name: "Reverse", value: ROW_ALT.REVERSE, desc: "The same, starting with a backwards row." },
      { name: "2-Row Blocks", value: ROW_ALT.BLOCK2, desc: "Changes direction every 2 rows." },
      { name: "3-Row Blocks", value: ROW_ALT.BLOCK3, desc: "Changes direction every 3 rows." },
      { name: "4-Row Blocks", value: ROW_ALT.BLOCK4, desc: "Changes direction every 4 rows." },
      { name: "8-Row Blocks", value: ROW_ALT.BLOCK8, desc: "Changes direction every 8 rows." },
      {
        name: "Triangular",
        value: ROW_ALT.TRIANGULAR,
        desc: "Runs of rows in one direction get longer down the image.",
      },
      {
        name: "Gray Code",
        value: ROW_ALT.GRAYCODE,
        desc: "Changes direction every 2 rows, starting one row in.",
      },
      {
        name: "Thue-Morse",
        value: ROW_ALT.BITREVERSE,
        desc: "Balanced, but the pattern never repeats.",
      },
      { name: "Prime", value: ROW_ALT.PRIME, desc: "Only prime-numbered rows run backwards." },
      {
        name: "Random",
        value: ROW_ALT.RANDOM,
        desc: "Picks a direction for each row by chance.",
      },
    ],
    default: ROW_ALT.BOUSTROPHEDON,
    visibleWhen: (opts: ErrorDiffusingRuntimeOptions) =>
      isRowMajorOrder(opts) && opts.serpentine !== false,
    desc: "Per-row direction pattern. Only applies to Horizontal/Vertical scan orders.",
  },
  errorStrategy: {
    type: ENUM,
    options: [
      {
        name: "Renormalize",
        value: ERR_STRATEGY.RENORMALIZE,
        desc: "Passes on all the error. Accurate, but can leave seams.",
      },
      {
        name: "Renormalize (Clamped)",
        value: ERR_STRATEGY.CLAMPED,
        desc: "Passes on the error with a limit, which softens seams.",
      },
      {
        name: "Drop",
        value: ERR_STRATEGY.DROP,
        desc: "Throws away error with nowhere to go. No seams, but darker.",
      },
      {
        name: "Rotate Kernel",
        value: ERR_STRATEGY.ROTATE,
        desc: "Turns the pattern to follow the path.",
      },
      {
        name: "Symmetric",
        value: ERR_STRATEGY.SYMMETRIC,
        desc: "Spreads error evenly to all 8 neighbors.",
      },
    ],
    default: ERR_STRATEGY.CLAMPED,
    visibleWhen: isCustomOrderOpts,
    desc: "How error gets distributed to unvisited neighbors in custom-order scans (Hilbert/Spiral/Diagonal/Random Pixel). Renormalize is energy-preserving but creates visible seams at curve sub-quadrant boundaries; Clamped caps the spike; Drop loses energy (darker output) but has no seams; Rotate aligns the kernel with the local curve direction; Symmetric replaces the filter's kernel with a uniform 8-neighbor distribution.",
  },
  perceptual: {
    type: BOOL,
    default: false,
    label: "OKLab diffusion",
    desc: "Match and spread error in perceptual color space. Uses a fixed palette or up to 8 levels per channel. Larger level grids use the normal color mode.",
    visibleWhen: (o: ErrorDiffusingRuntimeOptions) =>
      !!o.palette?.options?.colors || Number(o.palette?.options?.levels ?? 2) <= 8,
  },
  temporalMode: {
    type: ENUM,
    options: [
      {
        name: "Bleed",
        value: TEMPORAL_MODE.BLEED,
        desc: "Carries leftover error into the next frame.",
      },
      {
        name: "Vote",
        value: TEMPORAL_MODE.VOTE,
        desc: "Each pixel takes its most common recent color, which cuts flicker.",
      },
      {
        name: "Hold still areas",
        value: TEMPORAL_MODE.HOLD,
        desc: "Reuse the previous ink where the input barely changes. Moving pixels update immediately.",
      },
      { name: "Off", value: TEMPORAL_MODE.OFF, desc: "Dithers every frame on its own." },
    ],
    default: TEMPORAL_MODE.BLEED,
    desc: "Temporal carryover via residual bleed, temporal consensus via voting, or fully static diffusion",
  },
  temporalBleed: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0,
    visibleWhen: usesTemporalBleed,
    desc: "Carry quantization error across frames — higher = more temporal detail recovery",
  },
  voteWindow: {
    type: RANGE,
    range: [3, 9],
    step: 2,
    default: 5,
    visibleWhen: usesTemporalVote,
    desc: "How many recent quantized frames participate in the temporal vote consensus",
  },
  animSpeed: {
    type: RANGE,
    rate: true,
    range: [1, 30],
    step: 1,
    default: 15,
    visibleWhen: (opts: ErrorDiffusingRuntimeOptions) =>
      usesTemporalBleed(opts) && Number(opts.temporalBleed) > 0,
    desc: "How often to redraw an animated still",
  },
  animate: {
    type: ACTION,
    label: "Animate",
    toggle: true,
    action: (actions: any, inputCanvas: any, _f: any, options: any) => {
      if (actions.isAnimating()) {
        actions.stopAnimLoop();
      } else {
        actions.startAnimLoop(inputCanvas, options.animSpeed || 15);
      }
    },
    visibleWhen: (opts: ErrorDiffusingRuntimeOptions) =>
      usesTemporalBleed(opts) && Number(opts.temporalBleed) > 0,
    desc: "Keeps running the filter, so that it moves on a still image too",
  },
  palette: {
    type: PALETTE,
    default: palettes.nearest,
    desc: "Optional output palette and quantization",
  },
};

export const defaults = {
  serpentine: optionTypes.serpentine.default,
  scanOrder: optionTypes.scanOrder.default,
  rowAlternation: optionTypes.rowAlternation.default,
  errorStrategy: optionTypes.errorStrategy.default,
  perceptual: false,
  temporalMode: optionTypes.temporalMode.default,
  temporalBleed: optionTypes.temporalBleed.default,
  voteWindow: optionTypes.voteWindow.default,
  animSpeed: optionTypes.animSpeed.default,
  palette: optionTypes.palette.default,
};

/** One number for each pixel. The alpha is in it, and the order of the bytes does not matter. */
const wholePixels = (bytes: Uint8ClampedArray) =>
  new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.length >> 2);

// Transpose an interleaved RGBA Uint8ClampedArray of size w*h.
// Used by VERTICAL serpentine to reuse the standard horizontal scan/kernel
// code: transpose in, scan, transpose out.
const transposeRGBA8 = (
  src: Uint8ClampedArray,
  w: number,
  h: number,
): Uint8ClampedArray<ArrayBuffer> => {
  const dst = new Uint8ClampedArray(src.length);
  const from = wholePixels(src);
  const to = wholePixels(dst);
  // In tiles, as a step down in either picture leaves what the cache holds.
  const tile = 16;
  for (let top = 0; top < h; top += tile) {
    const bottom = Math.min(h, top + tile);
    for (let left = 0; left < w; left += tile) {
      const right = Math.min(w, left + tile);
      for (let y = top; y < bottom; y += 1)
        for (let x = left; x < right; x += 1) to[x * h + y] = from[y * w + x];
    }
  }
  return dst;
};

// Trial-division primality test. Cheap enough for a per-row check up to ~10⁴ rows.
const isPrime = (n: number): boolean => {
  if (n < 2) return false;
  if (n < 4) return true;
  if ((n & 1) === 0) return false;
  for (let i = 3; i * i <= n; i += 2) if (n % i === 0) return false;
  return true;
};

// Whether row y has an odd number of set bits: the Thue-Morse sequence, which is
// balanced and never settles into a repeat. Must match thue_morse in lib.rs.
const thueMorse = (y: number): boolean => {
  let bits = y;
  bits ^= bits >>> 16;
  bits ^= bits >>> 8;
  bits ^= bits >>> 4;
  bits ^= bits >>> 2;
  bits ^= bits >>> 1;
  return (bits & 1) === 1;
};

// A fixed coin toss per row, so video does not flicker. The low bit of a plain
// product only repeats the low bit of y. Must match random_row in lib.rs.
const randomRow = (y: number): boolean => {
  let hash = Math.imul(y ^ 0x9e3779b9, 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return hash >>> 31 === 1;
};

// Triangular: segment lengths grow 1,2,3,4,... Find which segment row y is in
// (segment k spans rows [k(k+1)/2, (k+1)(k+2)/2)) and use the segment parity.
const triangularSegment = (y: number): number => Math.floor((-1 + Math.sqrt(1 + 8 * y)) / 2);

// Convert a 2D kernel/offset pair into a flat (dx, dy, weight) tuple list,
// dropping nulls and the self-pixel. Used by the custom-order scan path so
// kernel application can run as a flat loop with visited-target skipping.
type Tuple = { dx: number; dy: number; weight: number };
const kernelToTuples = (
  kernel: (number | null)[][],
  offset: number[],
): { tuples: Tuple[]; total: number } => {
  const tuples: Tuple[] = [];
  let total = 0;
  for (let h = 0; h < kernel.length; h += 1) {
    const row = kernel[h] ?? [];
    for (let w = 0; w < row.length; w += 1) {
      const weight = row[w];
      if (weight == null) continue;
      const dx = w + (offset[0] ?? 0);
      const dy = h + (offset[1] ?? 0);
      if (dx === 0 && dy === 0) continue;
      tuples.push({ dx, dy, weight });
      total += weight;
    }
  }
  return { tuples, total };
};

// Rotate a tuple set by N×90° clockwise in screen coordinates (y points down).
// Used by the ROTATE error strategy to align the kernel with the local curve
// direction. dir: 0 = forward right (+x), 1 = down (+y), 2 = left (-x), 3 = up (-y).
const rotateTuples = (tuples: Tuple[], dir: number): Tuple[] =>
  tuples.map(({ dx, dy, weight }) => {
    let nx = dx;
    let ny = dy;
    for (let i = 0; i < dir; i += 1) {
      const t = nx;
      nx = -ny;
      ny = t;
    }
    return { dx: nx, dy: ny, weight };
  });

// For ROTATE: snap the next-step vector to the nearest cardinal direction.
// Returns 0/1/2/3 (right/down/left/up). Long jumps (e.g. Random Pixel mode)
// have no meaningful local direction and fall back to 0.
const snapDirection = (dx: number, dy: number): number => {
  const adx = dx < 0 ? -dx : dx;
  const ady = dy < 0 ? -dy : dy;
  if (adx + ady === 0 || adx + ady > 2) return 0;
  if (adx >= ady) return dx >= 0 ? 0 : 2;
  return dy >= 0 ? 1 : 3;
};

// === Visit-order builders for custom-order scan modes ===

// Hilbert space-filling curve. Pad image to next power-of-2 for the curve,
// then drop out-of-bounds points. Adapted from the standard d2xy mapping.
const hilbertOrder = (W: number, H: number): Uint32Array => {
  let n = 1;
  while (n < W || n < H) n *= 2;
  const order = new Uint32Array(W * H);
  let idx = 0;
  for (let d = 0; d < n * n; d += 1) {
    let x = 0;
    let y = 0;
    let t = d;
    for (let s = 1; s < n; s *= 2) {
      const rx = 1 & (t >> 1);
      const ry = 1 & (t ^ rx);
      if (ry === 0) {
        if (rx === 1) {
          x = s - 1 - x;
          y = s - 1 - y;
        }
        const tmp = x;
        x = y;
        y = tmp;
      }
      x += s * rx;
      y += s * ry;
      t >>= 2;
    }
    if (x < W && y < H) order[idx++] = y * W + x;
  }
  return order;
};

// Clockwise outside-in spiral.
const spiralOrder = (W: number, H: number): Uint32Array => {
  const order = new Uint32Array(W * H);
  let idx = 0;
  let top = 0;
  let bot = H - 1;
  let left = 0;
  let right = W - 1;
  while (top <= bot && left <= right) {
    for (let x = left; x <= right; x += 1) order[idx++] = top * W + x;
    top += 1;
    for (let y = top; y <= bot; y += 1) order[idx++] = y * W + right;
    right -= 1;
    if (top <= bot) {
      for (let x = right; x >= left; x -= 1) order[idx++] = bot * W + x;
      bot -= 1;
    }
    if (left <= right) {
      for (let y = bot; y >= top; y -= 1) order[idx++] = y * W + left;
      left += 1;
    }
  }
  return order;
};

// Anti-diagonal serpentine: walk top-left→bottom-right diagonals, alternating
// the within-diagonal direction so adjacent diagonals snake into each other.
const diagonalOrder = (W: number, H: number): Uint32Array => {
  const order = new Uint32Array(W * H);
  let idx = 0;
  for (let d = 0; d < W + H - 1; d += 1) {
    const xMin = Math.max(0, d - H + 1);
    const xMax = Math.min(W - 1, d);
    if ((d & 1) === 0) {
      for (let x = xMin; x <= xMax; x += 1) order[idx++] = (d - x) * W + x;
    } else {
      for (let x = xMax; x >= xMin; x -= 1) order[idx++] = (d - x) * W + x;
    }
  }
  return order;
};

// Random pixel order: Fisher-Yates with a stable LCG seeded by W,H so the
// shuffle is deterministic across frames (no flicker during animation).
const randomPixelOrder = (W: number, H: number): Uint32Array => {
  const order = new Uint32Array(W * H);
  for (let i = 0; i < order.length; i += 1) order[i] = i;
  let seed = ((W * 73856093) ^ (H * 19349663)) >>> 0;
  for (let i = order.length - 1; i > 0; i -= 1) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    const j = seed % (i + 1);
    const tmp = order[i] ?? 0;
    order[i] = order[j] ?? 0;
    order[j] = tmp;
  }
  return order;
};

const buildVisitOrder = (order: string, W: number, H: number): Uint32Array => {
  if (order === ORDER.HILBERT) return hilbertOrder(W, H);
  if (order === ORDER.SPIRAL) return spiralOrder(W, H);
  if (order === ORDER.DIAGONAL) return diagonalOrder(W, H);
  return randomPixelOrder(W, H); // RANDOM_PIXEL fallback
};

// Only the last one, which takes 4 bytes a pixel: a video asks for the same each frame.
let lastVisitOrder: { key: string; order: Uint32Array } = { key: "", order: new Uint32Array(0) };
const getVisitOrder = (order: string, W: number, H: number): Uint32Array => {
  const key = `${order} ${W} ${H}`;
  if (lastVisitOrder.key !== key) lastVisitOrder = { key, order: buildVisitOrder(order, W, H) };
  return lastVisitOrder.order;
};

/** The most common color of a pixel, or of equally common ones the one seen last. */
const majorityColorAt = (frames: Uint32Array[], pixel: number) => {
  let bestColor = 0;
  let bestCount = -1;
  let bestLastSeen = -1;

  for (let f = 0; f < frames.length; f += 1) {
    const color = frames[f][pixel];
    let count = 1;
    let lastSeen = f;
    for (let g = f + 1; g < frames.length; g += 1) {
      if (frames[g][pixel] === color) {
        count += 1;
        lastSeen = g;
      }
    }
    if (count > bestCount || (count === bestCount && lastSeen > bestLastSeen)) {
      bestColor = color;
      bestCount = count;
      bestLastSeen = lastSeen;
    }
    // No other color can have as many.
    if (count * 2 > frames.length) break;
  }

  return bestColor;
};

function swatches(options: FilterOptionValues | undefined) {
  if (Array.isArray(options?.colors) && options.colors.length) return options.colors as number[][];
  const levels = Math.round(Number(options?.levels ?? 2));
  if (!Number.isFinite(levels) || levels < 2 || levels > 8) return [];
  const values = Array.from({ length: levels }, (_, i) => Math.round((255 * i) / (levels - 1)));
  return values.flatMap((r) => values.flatMap((g) => values.map((b) => [r, g, b, 255])));
}
function labBuffer(data: Uint8ClampedArray) {
  const pixels = new Float32Array(data.length),
    sample = [0, 0, 0, 255];
  for (let i = 0; i < data.length; i += 4) {
    sample[0] = data[i];
    sample[1] = data[i + 1];
    sample[2] = data[i + 2];
    const lab = rgba2oklaba(sample);
    pixels[i] = lab[0];
    pixels[i + 1] = lab[1];
    pixels[i + 2] = lab[2];
    pixels[i + 3] = data[i + 3] / 255;
  }
  return pixels;
}
function perceptualMatcher(colors: number[][], out: Uint8ClampedArray) {
  const inks = colors.map((c) => rgba2oklaba(c));
  return (pixel: number[], at: number) => {
    if (!out[at + 3]) return pixel;
    let best = Infinity,
      index = 0;
    for (let n = 0; n < inks.length; n++) {
      const ink = inks[n];
      const d = (pixel[0] - ink[0]) ** 2 + (pixel[1] - ink[1]) ** 2 + (pixel[2] - ink[2]) ** 2;
      if (d < best) {
        best = d;
        index = n;
      }
    }
    const rgb = colors[index];
    out[at] = rgb[0];
    out[at + 1] = rgb[1];
    out[at + 2] = rgb[2];
    return inks[index];
  };
}
export const errorDiffusingFilter = (
  name: string,
  errorMatrix: any,
  defaultOptions: any,
): FilterDefinition => {
  // Error passed only straight down is the same whichever way a row is read.
  const straightDown = (errorMatrix.kernel as (number | null)[][]).every((row) =>
    row.every((share, x) => !share || x + errorMatrix.offset[0] === 0),
  );
  const hidden = { visibleWhen: () => false };
  // The frames that vote, for each entry of a chain that uses this filter.
  const votes = new Map<
    number,
    {
      frames: Uint8ClampedArray[];
      head: number;
      width: number;
      height: number;
      depth: number;
      lastFrameIndex: number;
    }
  >();

  const filter = (input: any, options: ErrorDiffusingRuntimeOptions = defaultOptions) => {
    const palette = (options.palette ?? defaultOptions.palette) as NonNullable<
      ErrorDiffusingRuntimeOptions["palette"]
    >;
    const serpentine = options.serpentine !== undefined ? options.serpentine : true;
    const temporalMode = options.temporalMode || defaults.temporalMode;
    const temporalBleed = options.temporalBleed || 0;
    const voteWindow = Math.max(3, Math.round(options.voteWindow || defaults.voteWindow));
    const frameIndex = Number(options._frameIndex || 0);
    const prevInput = options._prevInput ?? null;
    const prevOutput = options._prevOutput ?? null;

    const scanOrder: string = options.scanOrder || ORDER.HORIZONTAL;
    const rowAlt: string = options.rowAlternation || ROW_ALT.BOUSTROPHEDON;
    const errorStrategy: string = options.errorStrategy || ERR_STRATEGY.CLAMPED;

    const realW = input.width;
    const realH = input.height;
    const known = options._inputPixels?.length === realW * realH * 4 ? options._inputPixels : null;
    const output = cloneCanvas(input, !known);
    const outputCtx = output.getContext("2d");
    if (!outputCtx) return input;

    // The known pixels belong to the runtime, which keeps them for the next frame.
    let buf = known
      ? new Uint8ClampedArray(known)
      : outputCtx.getImageData(0, 0, realW, realH).data;
    if (!buf) return input;

    // Custom-order modes (Hilbert/Spiral/Diagonal/Random Pixel) use a separate
    // visit-order scan path. rowAlternation is ignored for those.
    const isCustomOrder = CUSTOM_ORDERS.has(scanOrder);

    // Vertical row-major mode: transpose so the standard horizontal scan/kernel
    // code naturally produces a column-wise scan with a 90°-rotated kernel.
    const isVertical = scanOrder === ORDER.VERTICAL;
    let prevInputForLoop: Uint8ClampedArray | null = prevInput;
    let prevOutputForLoop: Uint8ClampedArray | null = prevOutput;
    if (isVertical) {
      buf = transposeRGBA8(buf, realW, realH);
      if (prevInput && prevInput.length === realW * realH * 4) {
        prevInputForLoop = transposeRGBA8(prevInput, realW, realH);
      }
      if (prevOutput && prevOutput.length === realW * realH * 4) {
        prevOutputForLoop = transposeRGBA8(prevOutput, realW, realH);
      }
    }
    const W = isVertical ? realH : realW;
    const H = isVertical ? realW : realH;

    const colors = options.perceptual ? swatches(palette.options) : [];
    const match = colors.length ? perceptualMatcher(colors, buf) : null;
    const toWorking = match ? labBuffer : srgbBufToLinearFloat;
    const useLinear = !!match || options._linearize;
    const hold =
      temporalMode === TEMPORAL_MODE.HOLD &&
      prevInput?.length === buf.length &&
      prevOutput?.length === buf.length
        ? (known ?? (isVertical ? transposeRGBA8(buf, W, H) : buf.slice()))
        : null;

    // WASM fast path: covers the sRGB, row-major, boustrophedon case that's
    // ~95% of real use. Custom scan orders, linear mode, alternate row patterns,
    // active temporal bleed, and VOTE mode all fall through to the JS loops below.
    const bleedActive =
      temporalMode === TEMPORAL_MODE.BLEED &&
      temporalBleed > 0 &&
      prevInputForLoop != null &&
      prevOutputForLoop != null &&
      prevInputForLoop.length === buf.length &&
      prevOutputForLoop.length === buf.length;
    // Translate the JS-side ROW_ALT string to the WASM enum. Anything we don't
    // recognise falls back to BOUSTROPHEDON (the default), which is fine since
    // we only look at this value when serpentine is on.
    const ROW_ALT_TO_WASM: Record<string, number> = {
      [ROW_ALT.BOUSTROPHEDON]: WASM_ROW_ALT.BOUSTROPHEDON,
      [ROW_ALT.REVERSE]: WASM_ROW_ALT.REVERSE,
      [ROW_ALT.BLOCK2]: WASM_ROW_ALT.BLOCK2,
      [ROW_ALT.BLOCK3]: WASM_ROW_ALT.BLOCK3,
      [ROW_ALT.BLOCK4]: WASM_ROW_ALT.BLOCK4,
      [ROW_ALT.BLOCK8]: WASM_ROW_ALT.BLOCK8,
      [ROW_ALT.TRIANGULAR]: WASM_ROW_ALT.TRIANGULAR,
      [ROW_ALT.GRAYCODE]: WASM_ROW_ALT.GRAYCODE,
      [ROW_ALT.BITREVERSE]: WASM_ROW_ALT.BITREVERSE,
      [ROW_ALT.PRIME]: WASM_ROW_ALT.PRIME,
      [ROW_ALT.RANDOM]: WASM_ROW_ALT.RANDOM,
    };

    let didWasm = false;
    let wasmReason = "";
    if (match) wasmReason = "OKLab diffusion";
    else if (!options._wasmAcceleration) wasmReason = "_wasmAcceleration off";
    else if (!wasmIsLoaded()) wasmReason = "wasm not loaded yet";

    if (!wasmReason) {
      const pOpts = palette?.options as { colors?: number[][]; levels?: number } | undefined;
      let paletteMode: number | null = null;
      let paletteColors: number[][] | null = null;
      let levelsArg = 0;
      if (pOpts?.colors) {
        const algo = resolvePaletteColorAlgorithm(palette);
        const mode = algo ? colorAlgorithmToWasmMode(algo) : null;
        if (mode !== null) {
          paletteMode = mode;
          paletteColors = pOpts.colors;
        } else {
          wasmReason = `palette algo=${algo ?? "none"}`;
        }
      }
      if (paletteMode === null && typeof pOpts?.levels === "number") {
        paletteMode = WASM_PALETTE_MODE.LEVELS;
        levelsArg = pOpts.levels;
      }
      if (paletteMode === null && !wasmReason) {
        wasmReason = `palette ${(palette as { name?: string })?.name ?? "unknown"} unsupported`;
      }

      if (paletteMode !== null) {
        const bleedPrevIn = bleedActive ? prevInputForLoop : null;
        const bleedPrevOut = bleedActive ? prevOutputForLoop : null;

        if (isCustomOrder) {
          // Build a single visit order + the kernel-set buffer the WASM
          // function expects: for ROTATE we pre-rotate into 4 cardinal kernels;
          // for SYMMETRIC we substitute the 8-neighbor kernel; the rest just
          // use the filter's base kernel as the only entry.
          const visitOrder = getVisitOrder(scanOrder, W, H);

          const { tuples: baseTuples, total: kernelTotal } = kernelToTuples(
            errorMatrix.kernel,
            errorMatrix.offset,
          );
          const useDrop = errorStrategy === ERR_STRATEGY.DROP;
          const useClamp = errorStrategy === ERR_STRATEGY.CLAMPED;
          const useRotate = errorStrategy === ERR_STRATEGY.ROTATE;
          const useSymmetric = errorStrategy === ERR_STRATEGY.SYMMETRIC;
          const symTotal = SYMMETRIC_TUPLES.reduce((s, t) => s + t.weight, 0);

          let kernelSets: { dx: number; dy: number; weight: number }[][];
          let kernelSetTotals: number[];
          if (useRotate) {
            kernelSets = [0, 1, 2, 3].map((d) => rotateTuples(baseTuples, d));
            kernelSetTotals = kernelSets.map(() => kernelTotal);
          } else if (useSymmetric) {
            kernelSets = [SYMMETRIC_TUPLES];
            kernelSetTotals = [symTotal];
          } else {
            kernelSets = [baseTuples];
            kernelSetTotals = [kernelTotal];
          }
          const totalTriples = kernelSets.reduce((s, k) => s + k.length, 0);
          const tuples = new Float32Array(totalTriples * 3);
          const starts = new Uint32Array(kernelSets.length);
          const lens = new Uint32Array(kernelSets.length);
          let cursor = 0;
          for (let i = 0; i < kernelSets.length; i += 1) {
            starts[i] = cursor;
            lens[i] = kernelSets[i].length;
            for (const t of kernelSets[i]) {
              tuples[cursor * 3] = t.dx;
              tuples[cursor * 3 + 1] = t.dy;
              tuples[cursor * 3 + 2] = t.weight;
              cursor += 1;
            }
          }
          const totals = new Float32Array(kernelSetTotals);
          const wasmStrategy = useDrop
            ? WASM_ERR_STRATEGY.DROP
            : useClamp
              ? WASM_ERR_STRATEGY.CLAMPED
              : useRotate
                ? WASM_ERR_STRATEGY.ROTATE
                : useSymmetric
                  ? WASM_ERR_STRATEGY.SYMMETRIC
                  : WASM_ERR_STRATEGY.RENORMALIZE;

          wasmErrorDiffuseCustomOrder(
            buf,
            buf,
            W,
            H,
            visitOrder,
            tuples,
            starts,
            lens,
            totals,
            wasmStrategy,
            !!useLinear,
            bleedPrevIn,
            bleedPrevOut,
            bleedActive ? temporalBleed : 0,
            paletteMode,
            levelsArg,
            paletteColors,
          );
          didWasm = true;
        } else {
          const kw = errorMatrix.kernel[0].length;
          const kh = errorMatrix.kernel.length;
          const kernelFlat = new Float64Array(kw * kh);
          for (let h = 0; h < kh; h += 1) {
            const row = errorMatrix.kernel[h];
            if (!row) continue;
            for (let w = 0; w < kw; w += 1) {
              const v = row[w];
              if (typeof v === "number") kernelFlat[h * kw + w] = v;
            }
          }
          const rowAltCode = ROW_ALT_TO_WASM[rowAlt] ?? WASM_ROW_ALT.BOUSTROPHEDON;
          wasmErrorDiffuseBuffer(
            buf,
            buf,
            W,
            H,
            kernelFlat,
            kw,
            kh,
            errorMatrix.offset[0],
            errorMatrix.offset[1],
            !!serpentine,
            rowAltCode,
            !!useLinear,
            bleedPrevIn,
            bleedPrevOut,
            bleedActive ? temporalBleed : 0,
            paletteMode,
            levelsArg,
            paletteColors,
          );
          didWasm = true;
        }
      }
    }
    logFilterWasmStatus(
      name,
      didWasm,
      didWasm
        ? `palette=${(palette as { name?: string })?.name ?? "?"}${isCustomOrder ? ` order=${scanOrder}` : ""}`
        : wasmReason || "unknown",
    );

    // errBuf: Float32Array for both paths — avoids boxed JS Array GC pressure.
    // Linear path: values 0.0–1.0. sRGB path: values 0–255 (float for error accumulation).
    const linearBuf = !didWasm && useLinear ? toWorking(buf) : null;
    const errBuf = didWasm
      ? new Float32Array(0)
      : useLinear
        ? new Float32Array(linearBuf!)
        : new Float32Array(buf);

    // Temporal error bleed should carry the previous frame's quantization
    // residual, not inject the current frame's whole input delta.
    if (
      !didWasm &&
      temporalMode === TEMPORAL_MODE.BLEED &&
      temporalBleed > 0 &&
      prevInputForLoop &&
      prevOutputForLoop &&
      prevInputForLoop.length === buf.length &&
      prevOutputForLoop.length === buf.length
    ) {
      if (useLinear) {
        const prevInputLinear = toWorking(prevInputForLoop);
        const prevOutputLinear = toWorking(prevOutputForLoop);
        for (let j = 0; j < errBuf.length; j += 4) {
          errBuf[j] =
            readF32(errBuf, j) +
            (readF32(prevInputLinear, j) - readF32(prevOutputLinear, j)) * temporalBleed;
          errBuf[j + 1] =
            readF32(errBuf, j + 1) +
            (readF32(prevInputLinear, j + 1) - readF32(prevOutputLinear, j + 1)) * temporalBleed;
          errBuf[j + 2] =
            readF32(errBuf, j + 2) +
            (readF32(prevInputLinear, j + 2) - readF32(prevOutputLinear, j + 2)) * temporalBleed;
        }
      } else {
        for (let j = 0; j < errBuf.length; j += 4) {
          errBuf[j] =
            readF32(errBuf, j) +
            (readU8(prevInputForLoop, j) - readU8(prevOutputForLoop, j)) * temporalBleed;
          errBuf[j + 1] =
            readF32(errBuf, j + 1) +
            (readU8(prevInputForLoop, j + 1) - readU8(prevOutputForLoop, j + 1)) * temporalBleed;
          errBuf[j + 2] =
            readF32(errBuf, j + 2) +
            (readU8(prevInputForLoop, j + 2) - readU8(prevOutputForLoop, j + 2)) * temporalBleed;
        }
      }
    }

    const kernelWidth = errorMatrix.kernel[0].length;
    const kernelHeight = errorMatrix.kernel.length;
    const offsetX = errorMatrix.offset[0];
    const offsetY = errorMatrix.offset[1];

    // Scratch buffer — avoids per-pixel array allocations in palette calls
    const _pix = [0, 0, 0, 0];

    if (!didWasm) {
      if (isCustomOrder) {
        // Custom-order scan: walk a precomputed visit order, push error only to
        // not-yet-visited targets. The errorStrategy option picks how the error
        // is distributed when neighbors are blocked (visible at curve sub-quadrant
        // boundaries — see ERR_STRATEGY for tradeoffs).
        const visitOrder = getVisitOrder(scanOrder, W, H);
        const visited = new Uint8Array(W * H);
        const { tuples: baseTuples, total: kernelTotal } = kernelToTuples(
          errorMatrix.kernel,
          errorMatrix.offset,
        );

        const useDrop = errorStrategy === ERR_STRATEGY.DROP;
        const useClamp = errorStrategy === ERR_STRATEGY.CLAMPED;
        const useRotate = errorStrategy === ERR_STRATEGY.ROTATE;
        const useSymmetric = errorStrategy === ERR_STRATEGY.SYMMETRIC;

        // Pick the tuple set(s) we'll iterate over per pixel:
        // - SYMMETRIC: fixed uniform 8-neighbor, no rotation
        // - ROTATE: 4 precomputed cardinal rotations of the filter's kernel
        // - everything else: the filter's kernel as-is
        const symTotal = SYMMETRIC_TUPLES.reduce((s, t) => s + t.weight, 0);
        const rotatedSets: Tuple[][] = useRotate
          ? [0, 1, 2, 3].map((d) => rotateTuples(baseTuples, d))
          : [];
        const staticTuples: Tuple[] = useSymmetric ? SYMMETRIC_TUPLES : baseTuples;
        const staticTotal = useSymmetric ? symTotal : kernelTotal;

        for (let step = 0; step < visitOrder.length; step += 1) {
          const linearIdx = visitOrder[step] ?? 0;
          visited[linearIdx] = 1;
          const x = linearIdx % W;
          const y = (linearIdx / W) | 0;
          const i = linearIdx * 4;

          let er: number;
          let eg: number;
          let eb: number;
          if (useLinear) {
            _pix[0] = readF32(errBuf, i);
            _pix[1] = readF32(errBuf, i + 1);
            _pix[2] = readF32(errBuf, i + 2);
            _pix[3] = readF32(errBuf, i + 3);
            const color = match
              ? match(_pix, i)
              : linearPaletteGetColor(palette, _pix, palette.options);
            er = f32(_pix[0] - (color[0] ?? 0));
            eg = f32(_pix[1] - (color[1] ?? 0));
            eb = f32(_pix[2] - (color[2] ?? 0));
            linearBuf![i] = color[0] ?? 0;
            linearBuf![i + 1] = color[1] ?? 0;
            linearBuf![i + 2] = color[2] ?? 0;
          } else {
            const pr = readF32(errBuf, i);
            const pg = readF32(errBuf, i + 1);
            const pb = readF32(errBuf, i + 2);
            _pix[0] = pr;
            _pix[1] = pg;
            _pix[2] = pb;
            _pix[3] = readF32(errBuf, i + 3);
            const color = (palette.getColor ?? palettes.nearest.getColor)(
              _pix,
              palette.options as { levels: number } | undefined,
            );
            fillBufferPixel(
              buf,
              i,
              color[0] ?? 0,
              color[1] ?? 0,
              color[2] ?? 0,
              readU8(buf, i + 3),
            );
            er = f32(pr - (color[0] ?? 0));
            eg = f32(pg - (color[1] ?? 0));
            eb = f32(pb - (color[2] ?? 0));
          }

          // Choose this step's tuple set. ROTATE looks one step ahead in the
          // visit order to find the local "forward" cardinal and rotates the
          // kernel to match.
          let stepTuples: Tuple[];
          let stepTotal: number;
          if (useRotate && step + 1 < visitOrder.length) {
            const nextIdx = visitOrder[step + 1] ?? linearIdx;
            const nx = nextIdx % W;
            const ny = (nextIdx / W) | 0;
            stepTuples = rotatedSets[snapDirection(nx - x, ny - y)] ?? baseTuples;
            stepTotal = kernelTotal;
          } else {
            stepTuples = staticTuples;
            stepTotal = staticTotal;
          }
          const tupleCount = stepTuples.length;

          // Compute scale factor according to strategy.
          let scale = 1;
          if (!useDrop) {
            let unvisitedWeight = 0;
            for (let k = 0; k < tupleCount; k += 1) {
              const t = readTuple(stepTuples, k);
              const tx = x + t.dx;
              const ty = y + t.dy;
              if (tx < 0 || tx >= W || ty < 0 || ty >= H) continue;
              if (visited[ty * W + tx]) continue;
              // Rust accumulates this in an f32, so each += rounds.
              unvisitedWeight = f32(unvisitedWeight + f32(t.weight));
            }
            if (unvisitedWeight === 0) continue;
            scale = f32(f32(stepTotal) / unvisitedWeight);
            if (useClamp && scale > CLAMP_MAX_SCALE) scale = CLAMP_MAX_SCALE;
          }

          // Push error to unvisited targets.
          for (let k = 0; k < tupleCount; k += 1) {
            const t = readTuple(stepTuples, k);
            const tx = x + t.dx;
            const ty = y + t.dy;
            if (tx < 0 || tx >= W || ty < 0 || ty >= H) continue;
            const targetLinear = ty * W + tx;
            if (visited[targetLinear]) continue;
            const ti = targetLinear * 4;
            // WASM receives `tuples` as a Float32Array, so its weight is already
            // f32-rounded before the multiply; t.weight here is still the f64
            // original.
            const w = f32(f32(t.weight) * scale);
            errBuf[ti] = readF32(errBuf, ti) + f32(er * w);
            errBuf[ti + 1] = readF32(errBuf, ti + 1) + f32(eg * w);
            errBuf[ti + 2] = readF32(errBuf, ti + 2) + f32(eb * w);
          }
        }
      } else {
        for (let y = 0; y < H; y += 1) {
          // Pick scan direction for this row. Random gives a stable
          // per-row direction (deterministic across frames so animation doesn't flicker).
          let reverse: boolean;
          if (!serpentine) {
            reverse = false;
          } else if (rowAlt === ROW_ALT.RANDOM) {
            reverse = randomRow(y);
          } else if (rowAlt === ROW_ALT.BITREVERSE) {
            reverse = thueMorse(y);
          } else if (rowAlt === ROW_ALT.GRAYCODE) {
            reverse = ((y ^ (y >> 1)) & 1) === 1;
          } else if (rowAlt === ROW_ALT.PRIME) {
            reverse = isPrime(y);
          } else if (rowAlt === ROW_ALT.TRIANGULAR) {
            reverse = (triangularSegment(y) & 1) === 1;
          } else if (rowAlt === ROW_ALT.BLOCK2) {
            reverse = ((y >> 1) & 1) === 1;
          } else if (rowAlt === ROW_ALT.BLOCK3) {
            reverse = (((y / 3) | 0) & 1) === 1;
          } else if (rowAlt === ROW_ALT.BLOCK4) {
            reverse = ((y >> 2) & 1) === 1;
          } else if (rowAlt === ROW_ALT.BLOCK8) {
            reverse = ((y >> 3) & 1) === 1;
          } else if (rowAlt === ROW_ALT.REVERSE) {
            reverse = (y & 1) === 0;
          } else {
            reverse = (y & 1) === 1;
          }
          const xStart = reverse ? W - 1 : 0;
          const xEnd = reverse ? -1 : W;
          const xStep = reverse ? -1 : 1;

          for (let x = xStart; x !== xEnd; x += xStep) {
            const i = (x + W * y) * 4;

            if (useLinear) {
              _pix[0] = readF32(errBuf, i);
              _pix[1] = readF32(errBuf, i + 1);
              _pix[2] = readF32(errBuf, i + 2);
              _pix[3] = readF32(errBuf, i + 3);
              const color = match
                ? match(_pix, i)
                : linearPaletteGetColor(palette, _pix, palette.options);
              const er = f32(_pix[0] - (color[0] ?? 0));
              const eg = f32(_pix[1] - (color[1] ?? 0));
              const eb = f32(_pix[2] - (color[2] ?? 0));

              linearBuf![i] = color[0] ?? 0;
              linearBuf![i + 1] = color[1] ?? 0;
              linearBuf![i + 2] = color[2] ?? 0;

              for (let h = 0; h < kernelHeight; h += 1) {
                for (let w = 0; w < kernelWidth; w += 1) {
                  const weight = errorMatrix.kernel[h]?.[w];
                  if (weight == null) continue;
                  // Serpentine re-aims the kernel so it still points at pixels the
                  // reversed scan hasn't reached yet: dx_rev = -dx_fwd. Mirroring the
                  // index *and* multiplying by the reversed step cancelled out for
                  // any centred kernel (Floyd-Steinberg included), leaving the kernel
                  // un-aimed — see the note in wasm/rgba2laba/src/lib.rs.
                  const dxFwd = w + offsetX;
                  const tx = x + (reverse ? -dxFwd : dxFwd);
                  const ty = y + h + offsetY;
                  if (tx < 0 || tx >= W || ty < 0 || ty >= H) continue;
                  const ti = (tx + W * ty) * 4;
                  // Rust's KEntry stores `weight: v as f32`, so it multiplies by the
                  // f32-rounded weight; this is still the f64 kernel value.
                  const w32 = f32(weight);
                  errBuf[ti] = readF32(errBuf, ti) + f32(er * w32);
                  errBuf[ti + 1] = readF32(errBuf, ti + 1) + f32(eg * w32);
                  errBuf[ti + 2] = readF32(errBuf, ti + 2) + f32(eb * w32);
                }
              }
            } else {
              const pr = readF32(errBuf, i),
                pg = readF32(errBuf, i + 1),
                pb = readF32(errBuf, i + 2);
              _pix[0] = pr;
              _pix[1] = pg;
              _pix[2] = pb;
              _pix[3] = readF32(errBuf, i + 3);
              const color = (palette.getColor ?? palettes.nearest.getColor)(
                _pix,
                palette.options as { levels: number } | undefined,
              );
              fillBufferPixel(
                buf,
                i,
                color[0] ?? 0,
                color[1] ?? 0,
                color[2] ?? 0,
                readU8(buf, i + 3),
              );
              const er = f32(pr - (color[0] ?? 0));
              const eg = f32(pg - (color[1] ?? 0));
              const eb = f32(pb - (color[2] ?? 0));

              for (let h = 0; h < kernelHeight; h += 1) {
                for (let w = 0; w < kernelWidth; w += 1) {
                  const weight = errorMatrix.kernel[h]?.[w];
                  if (weight == null) continue;
                  // Serpentine re-aims the kernel so it still points at pixels the
                  // reversed scan hasn't reached yet: dx_rev = -dx_fwd. Mirroring the
                  // index *and* multiplying by the reversed step cancelled out for
                  // any centred kernel (Floyd-Steinberg included), leaving the kernel
                  // un-aimed — see the note in wasm/rgba2laba/src/lib.rs.
                  const dxFwd = w + offsetX;
                  const tx = x + (reverse ? -dxFwd : dxFwd);
                  const ty = y + h + offsetY;
                  if (tx < 0 || tx >= W || ty < 0 || ty >= H) continue;
                  const ti = (tx + W * ty) * 4;
                  // Rust's KEntry stores `weight: v as f32`, so it multiplies by the
                  // f32-rounded weight; this is still the f64 kernel value.
                  const w32 = f32(weight);
                  errBuf[ti] = readF32(errBuf, ti) + f32(er * w32);
                  errBuf[ti + 1] = readF32(errBuf, ti + 1) + f32(eg * w32);
                  errBuf[ti + 2] = readF32(errBuf, ti + 2) + f32(eb * w32);
                }
              }
            }
          }
        }
      } // end row-major branch
    } // end !didWasm

    if (!didWasm && useLinear && !match) {
      linearFloatToSrgbBuf(linearBuf!, buf);
    }

    // Untranspose so the canvas receives image-space pixels (and so the
    // prevOutput stored for the next frame is in image space, matching what
    // FilterContext expects).
    const finalBuf = isVertical ? transposeRGBA8(buf, W, H) : buf;

    if (hold && prevInput && prevOutput) {
      const pack = (r: number, g: number, b: number) => (r << 16) | (g << 8) | b;
      const allowed = new Set(
        (colors.length ? colors : swatches(palette.options)).map(([r, g, b]) => pack(r, g, b)),
      );
      const levels = Number(palette.options?.levels);
      const grid =
        Number.isInteger(levels) && levels >= 2
          ? new Set(
              Array.from({ length: Math.min(levels, 256) }, (_, i) =>
                Math.round((255 * i) / (levels - 1)),
              ),
            )
          : null;
      // Stagger refreshes so slow fades cannot lock in old ink.
      const refresh = (frameIndex + 23) % 24;
      for (let i = 0; i < hold.length; i += 4) {
        if ((i >>> 2) % 24 === refresh) continue;
        if (
          !hold[i + 3] ||
          hold[i + 3] !== prevInput[i + 3] ||
          hold[i + 3] !== prevOutput[i + 3] ||
          Math.max(
            Math.abs(hold[i] - prevInput[i]),
            Math.abs(hold[i + 1] - prevInput[i + 1]),
            Math.abs(hold[i + 2] - prevInput[i + 2]),
          ) > 3
        )
          continue;
        const r = prevOutput[i],
          g = prevOutput[i + 1],
          b = prevOutput[i + 2];
        if (
          allowed.size ? allowed.has(pack(r, g, b)) : grid?.has(r) && grid.has(g) && grid.has(b)
        ) {
          finalBuf[i] = r;
          finalBuf[i + 1] = g;
          finalBuf[i + 2] = b;
        }
      }
    }
    if (temporalMode === TEMPORAL_MODE.VOTE) {
      const chainIndex = Number(options._chainIndex || 0);
      let vote = votes.get(chainIndex);
      if (
        !vote ||
        vote.width !== realW ||
        vote.height !== realH ||
        vote.depth !== voteWindow ||
        (frameIndex === 0 && vote.lastFrameIndex > 0)
      ) {
        vote = {
          frames: [],
          head: 0,
          width: realW,
          height: realH,
          depth: voteWindow,
          lastFrameIndex: -1,
        };
        votes.set(chainIndex, vote);
      }
      vote.lastFrameIndex = frameIndex;

      vote.frames[vote.head % voteWindow] = new Uint8ClampedArray(finalBuf);
      vote.head += 1;
      const filled = Math.min(vote.head, voteWindow);
      const orderedFrames: Uint32Array[] = [];
      for (let f = 0; f < filled; f += 1) {
        const frame = vote.frames[(vote.head - filled + f) % voteWindow];
        if (frame) orderedFrames.push(wholePixels(frame));
      }

      const votedBuf = new Uint8ClampedArray(finalBuf.length);
      const voted = wholePixels(votedBuf);
      for (let i = 0; i < voted.length; i += 1) voted[i] = majorityColorAt(orderedFrames, i);

      outputCtx.putImageData(new ImageData(votedBuf, realW, realH), 0, 0);
      return output;
    }

    outputCtx.putImageData(new ImageData(finalBuf, realW, realH), 0, 0);
    return output;
  };

  return {
    history: { prevInput: true, prevOutput: true },
    name,
    func: filter,
    optionTypes: straightDown
      ? {
          ...optionTypes,
          serpentine: { ...optionTypes.serpentine, ...hidden },
          rowAlternation: { ...optionTypes.rowAlternation, ...hidden },
        }
      : optionTypes,
    options: defaults,
    defaults: defaultOptions,
    // Error diffusion is inherently temporal-style when temporalBleed > 0 —
    // UI flags it alongside the other frame-to-frame effects regardless of
    // the slider's current value, since saved chains often flip it on.
    temporal: true,
    // Error diffusion pushes quantisation error forward into neighbours that
    // haven't been processed yet — a strict sequential dependency. Fragment
    // shaders are gather-only and fully parallel, so this algorithm can't be
    // expressed in GL without changing its output. Use the Ordered filter for
    // the parallel-dithering equivalent.
    noGL: "error diffusion is sequential (each pixel's output feeds errors forward); GL is gather-only. Use Ordered for parallel dithering.",
  };
};

export default errorDiffusingFilter;
