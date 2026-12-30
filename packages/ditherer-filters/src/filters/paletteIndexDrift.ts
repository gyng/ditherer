import { ACTION, BOOL, ENUM, PALETTE, RANGE } from "../constants/controlTypes";
import { defineFilter, type FilterOptionValues } from "./types";
import { nearest } from "../palettes/index";
import {
  cloneCanvas,
  fillBufferPixel,
  getBufferIndex,
  paletteGetColor,
  rgba,
  logFilterBackend,
} from "../utils/index";
import {
  paletteIndexDriftGLAvailable,
  renderPaletteIndexDriftGL,
  MAX_PALETTE as DRIFT_MAX_PALETTE,
} from "./paletteIndexDriftGL";

const DRIFT = {
  ROTATE: "ROTATE",
  SWAP: "SWAP",
  BANK_SHIFT: "BANK_SHIFT",
};

/** How the colors are swapped by now, for each place in the chain. */
type DriftFrame = { entry: string | undefined; frame: number; before: number[]; current: number[] };
const driftMaps = new Map<number, DriftFrame>();

const mulberry32 = (seed: number) => {
  let s = seed | 0;
  const draw = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { draw, seed: () => s >>> 0 };
};

const luminance = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

type PaletteLike = {
  getColor?: {
    bivarianceHack(color: number[], options?: FilterOptionValues): number[];
  }["bivarianceHack"];
  options?: FilterOptionValues;
} & Record<string, unknown>;

/** About this many pixels are enough to find the colors of a picture. */
const SAMPLES = 40000;
/** Colors closer than about this count as much the same. */
const SPREAD = 48;

/**
 * Common colors of the picture that also differ from each other. Exact counts
 * alone would give many shades of the largest area and none of the rest.
 */
const buildPalette = (src: Uint8ClampedArray, size: number, palette?: PaletteLike) => {
  // Sums of the colors that share their upper four bits.
  const bins = new Map<number, { count: number; r: number; g: number; b: number }>();
  const step = Math.max(1, Math.floor(src.length / 4 / SAMPLES)) * 4;
  for (let i = 0; i < src.length; i += step) {
    const r = src[i];
    const g = src[i + 1];
    const b = src[i + 2];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const hit = bins.get(key);
    if (hit) {
      hit.count += 1;
      hit.r += r;
      hit.g += g;
      hit.b += b;
    } else {
      bins.set(key, { count: 1, r, g, b });
    }
  }

  const found = new Map<number, { color: number[]; weight: number }>();
  for (const { count, r, g, b } of bins.values()) {
    let color = [Math.round(r / count), Math.round(g / count), Math.round(b / count)];
    if (palette && typeof palette.getColor === "function") {
      const [cr, cg, cb] = color;
      color = paletteGetColor(palette, rgba(cr, cg, cb, 255), palette.options, false).slice(0, 3);
    }
    const key = (color[0] << 16) | (color[1] << 8) | color[2];
    const hit = found.get(key);
    if (hit) hit.weight += count;
    else found.set(key, { color, weight: count });
  }

  const rest = [...found.values()];
  const chosen: number[][] = [];
  while (chosen.length < size && rest.length > 0) {
    let best = 0;
    for (let i = 1; i < rest.length; i++) if (rest[i].weight > rest[best].weight) best = i;
    const [{ color }] = rest.splice(best, 1);
    chosen.push(color);
    for (const other of rest) {
      const dr = other.color[0] - color[0];
      const dg = other.color[1] - color[1];
      const db = other.color[2] - color[2];
      other.weight *= 1 - Math.exp(-(dr * dr + dg * dg + db * db) / (SPREAD * SPREAD));
    }
  }

  // By brightness, so that an index means much the same color in the next frame.
  return chosen.sort((a, b) => luminance(a[0], a[1], a[2]) - luminance(b[0], b[1], b[2]));
};

const nearestPaletteIndex = (r: number, g: number, b: number, palette: number[][]) => {
  let best = 0;
  let bestD = Number.POSITIVE_INFINITY;
  for (let i = 0; i < palette.length; i++) {
    const p = palette[i];
    const dr = r - p[0];
    const dg = g - p[1];
    const db = b - p[2];
    const d = dr * dr + dg * dg + db * db;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
};

const applyDrift = (
  driftMap: number[],
  mode: string,
  driftRate: number,
  rng: () => number,
  always: boolean,
) => {
  if (driftMap.length < 2 || (rng() >= driftRate && !always)) return;

  if (mode === DRIFT.ROTATE) {
    const dir = rng() < 0.5 ? -1 : 1;
    if (dir > 0) driftMap.unshift(driftMap.pop() as number);
    else driftMap.push(driftMap.shift() as number);
    return;
  }

  if (mode === DRIFT.SWAP) {
    const swaps = Math.max(1, Math.round(driftRate * driftMap.length * 0.35));
    for (let s = 0; s < swaps; s++) {
      const a = Math.floor(rng() * driftMap.length);
      const b = Math.floor(rng() * driftMap.length);
      const t = driftMap[a];
      driftMap[a] = driftMap[b];
      driftMap[b] = t;
    }
    return;
  }

  const bank = 4;
  const banks = Math.max(1, Math.floor(driftMap.length / bank));
  if (banks <= 1) return;
  const bankOrder = Array.from({ length: banks }, (_, i) => i);
  bankOrder.unshift(bankOrder.pop() as number);

  const copy = [...driftMap];
  for (let b = 0; b < banks; b++) {
    const srcBank = bankOrder[b];
    for (let i = 0; i < bank; i++) {
      const dst = b * bank + i;
      const src = srcBank * bank + i;
      if (dst < driftMap.length && src < copy.length) driftMap[dst] = copy[src];
    }
  }
};

export const optionTypes = {
  paletteSize: {
    type: RANGE,
    range: [2, 96],
    step: 1,
    default: 24,
    desc: "Number of indexed colors used before drift remapping",
  },
  driftMode: {
    type: ENUM,
    default: DRIFT.ROTATE,
    options: [
      { name: "Rotate indices", value: DRIFT.ROTATE, desc: "Shifts every color along by one." },
      { name: "Swap indices", value: DRIFT.SWAP, desc: "Trades random pairs of colors." },
      { name: "Bank shift", value: DRIFT.BANK_SHIFT, desc: "Moves colors in groups of four." },
    ],
    desc: "How index table corruption evolves over time",
  },
  driftRate: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.2,
    desc: "Probability/intensity of index table drift per frame",
  },
  lockLuma: {
    type: BOOL,
    default: true,
    desc: "Preserve source luminance while palette indices drift",
  },
  ditherBeforeIndex: {
    type: BOOL,
    default: true,
    desc: "Inject subtle noise before index lookup to mimic unstable quantizers",
  },
  palette: {
    type: PALETTE,
    default: nearest,
    desc: "Colors for the index table. Lock luma adjusts them after the swap to preserve the original brightness.",
  },
  animSpeed: {
    type: RANGE,
    rate: true,
    range: [1, 30],
    step: 1,
    default: 12,
    desc: "How often to redraw an animated still",
  },
  animate: {
    type: ACTION,
    label: "Animate",
    toggle: true,
    action: (actions: any, inputCanvas: any, _filterFunc: any, options: any) => {
      if (actions.isAnimating()) actions.stopAnimLoop();
      else actions.startAnimLoop(inputCanvas, options.animSpeed || 12);
    },
    desc: "Keeps running the filter, so that it moves on a still image too",
  },
};

export const defaults = {
  paletteSize: optionTypes.paletteSize.default,
  driftMode: optionTypes.driftMode.default,
  driftRate: optionTypes.driftRate.default,
  lockLuma: optionTypes.lockLuma.default,
  ditherBeforeIndex: optionTypes.ditherBeforeIndex.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
  animSpeed: optionTypes.animSpeed.default,
};

type PaletteIndexDriftOptions = FilterOptionValues & {
  paletteSize?: number;
  driftMode?: string;
  driftRate?: number;
  lockLuma?: boolean;
  ditherBeforeIndex?: boolean;
  animSpeed?: number;
  palette?: PaletteLike;
  _frameIndex?: number;
  _chainIndex?: number;
  _chainEntryId?: string;
  _isAnimating?: boolean;
};

// Prepare the lookup table without publishing it. Keep the source of
// the last permutation so a retry of this frame cannot apply it twice.
export function prepareIndexDrift(src: Uint8ClampedArray, options: PaletteIndexDriftOptions) {
  const paletteSize = Number(options.paletteSize ?? defaults.paletteSize);
  const driftMode = String(options.driftMode ?? defaults.driftMode);
  const driftRate = Number(options.driftRate ?? defaults.driftRate);
  const lockLuma = Boolean(options.lockLuma ?? defaults.lockLuma);
  const ditherBeforeIndex = Boolean(options.ditherBeforeIndex ?? defaults.ditherBeforeIndex);
  const palette = options.palette ?? defaults.palette;
  const frameIndex = Number(options._frameIndex ?? 0);

  const indexPalette = buildPalette(src, Math.max(2, Math.round(paletteSize)), palette);
  const place = options._chainIndex ?? 0;
  const entry = options._chainEntryId;
  const previous = driftMaps.get(place);
  const before =
    !previous ||
    previous.entry !== entry ||
    previous.current.length !== indexPalette.length ||
    frameIndex === 0 ||
    frameIndex < previous.frame
      ? indexPalette.map((_, i) => i)
      : frameIndex === previous.frame
        ? previous.before
        : previous.current;
  const driftMap = before.slice();

  // A still picture, or a paused video, has no next frame, so it shows the first step at once.
  const still = !options._isAnimating;
  const random = mulberry32(frameIndex * 4591 + 71);
  applyDrift(driftMap, driftMode, driftRate, random.draw, still && driftRate > 0);

  return {
    indexPalette,
    driftMap,
    lockLuma,
    ditherBeforeIndex,
    driftMode,
    rng: random.draw,
    ditherSeed: random.seed(),
    commit: () => driftMaps.set(place, { entry, before, current: driftMap, frame: frameIndex }),
  };
}

const paletteIndexDrift = (input: any, options: PaletteIndexDriftOptions = defaults) => {
  const inputCtx = input.getContext("2d");
  if (!inputCtx) return input;

  const w = input.width;
  const h = input.height;
  const src = inputCtx.getImageData(0, 0, w, h).data;

  const {
    indexPalette,
    driftMap,
    lockLuma,
    ditherBeforeIndex,
    driftMode,
    rng,
    ditherSeed,
    commit,
  } = prepareIndexDrift(src, options);
  // GL fast path: CPU still builds the indexed palette + evolves driftMap
  // (histogram / sort / mutable LUT state across frames don't fit GL cleanly),
  // but the per-pixel nearest-index + LUT-remap + luma-lock loop runs in a
  // fragment shader.
  if (
    paletteIndexDriftGLAvailable() &&
    (options as { _webglAcceleration?: boolean })._webglAcceleration !== false &&
    indexPalette.length <= DRIFT_MAX_PALETTE
  ) {
    const rendered = renderPaletteIndexDriftGL(
      input,
      w,
      h,
      indexPalette,
      driftMap,
      lockLuma,
      ditherBeforeIndex,
      ditherSeed,
    );
    if (rendered) {
      commit();
      logFilterBackend(
        "Palette Index Drift",
        "WebGL2",
        `mode=${driftMode} N=${indexPalette.length}`,
      );
      return rendered;
    }
  }

  const output = cloneCanvas(input, false);
  const outputCtx = output.getContext("2d");
  if (!outputCtx) return input;
  const outBuf = new Uint8ClampedArray(src.length);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = getBufferIndex(x, y, w);
      let r = src[i];
      let g = src[i + 1];
      let b = src[i + 2];

      if (ditherBeforeIndex) {
        const n = (rng() - 0.5) * 14;
        r = Math.max(0, Math.min(255, r + n));
        g = Math.max(0, Math.min(255, g + n));
        b = Math.max(0, Math.min(255, b + n));
      }

      const srcLum = luminance(src[i], src[i + 1], src[i + 2]);
      const idx = nearestPaletteIndex(r, g, b, indexPalette);
      const drifted = indexPalette[driftMap[idx] ?? idx];

      let rr = drifted[0];
      let gg = drifted[1];
      let bb = drifted[2];

      if (lockLuma) {
        const dstLum = luminance(rr, gg, bb);
        const peak = Math.max(rr, gg, bb);
        // Scale toward the brightest version of this hue. Once the peak
        // reaches 255, scale the remaining distance to white instead.
        if (peak === Math.min(rr, gg, bb)) {
          rr = gg = bb = srcLum;
        } else if (srcLum * peak <= 255 * dstLum) {
          const s = srcLum / dstLum;
          rr *= s;
          gg *= s;
          bb *= s;
        } else {
          const s = (255 - srcLum) / (peak - dstLum);
          rr = 255 - (peak - rr) * s;
          gg = 255 - (peak - gg) * s;
          bb = 255 - (peak - bb) * s;
        }
      }

      fillBufferPixel(outBuf, i, rr, gg, bb, src[i + 3]);
    }
  }

  outputCtx.putImageData(new ImageData(outBuf, w, h), 0, 0);
  commit();
  return output;
};

export default defineFilter({
  name: "Palette Index Drift",
  func: paletteIndexDrift,
  optionTypes,
  options: defaults,
  defaults,
  description:
    "Map into an indexed palette, then drift the lookup table over time so colors break while geometry stays stable",
  temporal: true,
});
