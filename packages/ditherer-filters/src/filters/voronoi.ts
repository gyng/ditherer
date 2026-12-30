import { RANGE, PALETTE } from "../constants/controlTypes";
import { nearest } from "../palettes/index";
import { cloneCanvas, rgba, srgbPaletteGetColor } from "../utils/index";
import { defineFilter } from "./types";

export const optionTypes = {
  cells: { type: RANGE, range: [5, 2000], step: 1, default: 80, desc: "Number of Voronoi cells" },
  seed: {
    type: RANGE,
    range: [0, 9999],
    step: 1,
    default: 1729,
    desc: "Deterministic cell-layout seed",
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette and quantization" },
};

export const defaults = {
  cells: optionTypes.cells.default,
  seed: optionTypes.seed.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

type VoronoiSeed = { x: number; y: number };
const mulberry32 = (seed: number) => {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
};

/**
 * The place of the closest seed to each pixel. Each tile of the picture first finds the few seeds
 * that can be the closest to any pixel in it, and its pixels then only look at those.
 */
export const closestVoronoiSeeds = (
  seeds: readonly VoronoiSeed[],
  width: number,
  height: number,
): Int32Array => {
  const tile = 16;
  const seedOf = new Int32Array(width * height);
  const xs = Float64Array.from(seeds, (seed) => seed.x);
  const ys = Float64Array.from(seeds, (seed) => seed.y);
  const distances = new Float64Array(seeds.length);
  const near = new Int32Array(seeds.length);
  for (let top = 0; top < height; top += tile) {
    const bottom = Math.min(top + tile, height);
    for (let left = 0; left < width; left += tile) {
      const right = Math.min(left + tile, width);
      const centerX = (left + right - 1) / 2;
      const centerY = (top + bottom - 1) / 2;
      let least = Infinity;
      for (let i = 0; i < seeds.length; i += 1) {
        const distance = (xs[i] - centerX) ** 2 + (ys[i] - centerY) ** 2;
        distances[i] = distance;
        if (distance < least) least = distance;
      }
      // No pixel is further than this radius from the center, so neither the closest seed of the
      // center nor that of the pixel can be further off than the radius from what the center sees.
      const radius = Math.hypot(right - 1 - centerX, bottom - 1 - centerY);
      const reach = (Math.sqrt(least) + radius * 2 + 1e-6) ** 2;
      let count = 0;
      for (let i = 0; i < seeds.length; i += 1) if (distances[i] <= reach) near[count++] = i;

      for (let y = top; y < bottom; y += 1) {
        for (let x = left; x < right; x += 1) {
          let closest = near[0];
          let closestDistance = Infinity;
          for (let i = 0; i < count; i += 1) {
            const dx = xs[near[i]] - x;
            const dy = ys[near[i]] - y;
            const distance = dx * dx + dy * dy;
            if (distance < closestDistance) {
              closestDistance = distance;
              closest = near[i];
            }
          }
          seedOf[y * width + x] = closest;
        }
      }
    }
  }
  return seedOf;
};

// The seed of each pixel does not depend on the picture, and finding it is most
// of the work, so keep it for the next frame of a video.
let lastAssignment: { key: string; seedOf: Int32Array } | null = null;

export function voronoiCells(W: number, H: number, options: Partial<typeof defaults>) {
  const requestedCells = Number.isFinite(options.cells) ? Number(options.cells) : defaults.cells;
  const cells = Math.max(1, Math.min(W * H, Math.round(requestedCells)));
  const seed = Number.isFinite(options.seed) ? Math.round(Number(options.seed)) : defaults.seed;
  const key = [W, H, cells, seed].join();
  if (lastAssignment?.key !== key) {
    const random = mulberry32(seed);
    const seeds = Array.from({ length: cells }, () => ({
      x: random() * W,
      y: random() * H,
    }));
    lastAssignment = { key, seedOf: closestVoronoiSeeds(seeds, W, H) };
  }
  return { cells, assignment: lastAssignment.seedOf };
}

const voronoi = (input: any, options: Partial<typeof defaults> = defaults) => {
  const palette = options.palette ?? defaults.palette;
  const output = cloneCanvas(input, false);
  const inputCtx = input.getContext("2d");
  const outputCtx = output.getContext("2d");
  if (!inputCtx || !outputCtx) return input;

  const W = input.width;
  const H = input.height;
  if (W < 1 || H < 1) return output;
  const buf = inputCtx.getImageData(0, 0, W, H).data;

  const { cells, assignment } = voronoiCells(W, H, options);

  // Sum up the colors of each cell, by how visible they are, and its alpha
  const sums = new Float64Array(cells * 4);
  const counts = new Uint32Array(cells);
  for (let pixel = 0, i = 0; pixel < assignment.length; pixel += 1, i += 4) {
    const cell = assignment[pixel];
    const alpha = buf[i + 3] / 255;
    sums[cell * 4] += buf[i] * alpha;
    sums[cell * 4 + 1] += buf[i + 1] * alpha;
    sums[cell * 4 + 2] += buf[i + 2] * alpha;
    sums[cell * 4 + 3] += buf[i + 3];
    counts[cell] += 1;
  }

  // Compute average color per cell
  const cellColors = new Uint8ClampedArray(cells * 4);
  for (let cell = 0; cell < cells; cell += 1) {
    const [r, g, b, a] = sums.subarray(cell * 4, cell * 4 + 4);
    const alphaWeight = a / 255;
    const mean = (sum: number) => (alphaWeight > 0 ? Math.round(sum / alphaWeight) : 0);
    const alpha = Math.round(a / (counts[cell] || 1));
    const color = srgbPaletteGetColor(
      palette,
      rgba(mean(r), mean(g), mean(b), alpha),
      palette.options,
    );
    cellColors.set([color[0], color[1], color[2], alpha], cell * 4);
  }

  // Fill output
  const outBuf = new Uint8ClampedArray(buf.length);
  const outPixels = new Uint32Array(outBuf.buffer);
  const cellPixels = new Uint32Array(cellColors.buffer);
  for (let pixel = 0; pixel < outPixels.length; pixel += 1) {
    outPixels[pixel] = cellPixels[assignment[pixel]];
  }

  outputCtx.putImageData(new ImageData(outBuf, W, H), 0, 0);
  return output;
};

export default defineFilter({
  name: "Voronoi",
  func: voronoi,
  options: defaults,
  optionTypes,
  defaults,
  description: "Deterministic seeded Voronoi cells filled with alpha-aware average source colors",
  noWASM:
    "Averaging the cells writes to a different place for every pixel, which SIMD does not speed up. Which cell a pixel is in is kept from frame to frame.",
  noGL: "The average of a cell needs every pixel in it, and a fragment shader cannot add to a sum that others share. The CPU does it in a few milliseconds.",
});
