import { nearestByte } from "../palettes/nearest";
import { user } from "../palettes/index";
import { linearFloatToSrgb, srgbToLinearF } from "../utils/index";
import { matchInk } from "../utils/matchInk";
import { reverseRow } from "../utils/diffusionRows";
import { hilbertDistance, hilbertPoint } from "../utils/hilbertOrder";
import type { WorkerChainEntry, WorkerFilterRequest } from "../workers/types";
import { deserializeOptions } from "../workers/options";
import { diffusionKernels } from "./diffusion";
import { legalDots, similarDots } from "./visual";

export type DiffusionSource = Pick<WorkerFilterRequest, "imageData" | "linearize"> & {
  frameIndex?: number;
};

const light = Float32Array.from({ length: 256 }, (_, i) => srgbToLinearF(i));
const encoded = Float32Array.from({ length: 256 }, (_, i) => i / 255);

// The error left at each visited position is available to subsequent
// pixels. Use the actual kernel and row direction to scatter it forward.
type Snap = (at: number) => number;
function rowScan(entry: WorkerChainEntry, size: number) {
  const kernel = diffusionKernels.get(entry.filterName)!;
  const pattern = String(entry.options?.rowAlternation);
  const taps = kernel.kernel.flatMap((row, y) =>
    row.flatMap((weight, x) =>
      weight ? [{ dx: x + kernel.offset[0], dy: y + kernel.offset[1], weight }] : [],
    ),
  );
  return (work: Float32Array, expected: Uint32Array, snap: Snap, row: number) => {
    for (let y = 0; y < size; y++) {
      const dir = reverseRow(row + y, pattern) ? -1 : 1;
      for (let x = dir < 0 ? size - 1 : 0; x >= 0 && x < size; x += dir) {
        const p = y * size + x;
        const at = 3 * p;
        expected[p] = snap(at);
        for (const { dx, dy, weight } of taps) {
          const col = x + dx * dir;
          if (col < 0 || col >= size || y + dy >= size) continue;
          const dest = 3 * ((y + dy) * size + col);
          for (let c = 0; c < 3; c++) work[dest + c] += work[at + c] * weight;
        }
      }
    }
  };
}

// A Hilbert square may be turned over or visited in reverse. Start at its
// real position in the frame's curve and prime from actual earlier visits.
// The check stays bounded even if most of the padded square lies offscreen.
function curveScan(
  entry: WorkerChainEntry,
  size: number,
  width: number,
  height: number,
  input: Uint32Array,
  values: Float32Array,
) {
  const side = 2 ** Math.ceil(Math.log2(Math.max(width, height)));
  const memory = Number(entry.options?.memoryLength ?? 32);
  const falloff = Number(entry.options?.falloffRatio ?? 0.125);
  const strength = Number(entry.options?.errorStrength ?? 1);
  if (!Number.isInteger(memory) || memory < 4 || memory > 96) return null;
  const decay = falloff ** (1 / (memory - 1));
  const expired = decay ** memory;
  const gain = (strength * (1 - decay)) / (1 - expired);
  const history = new Float32Array(memory * 3);
  return (work: Float32Array, expected: Uint32Array, snap: Snap, top: number, left: number) => {
    const area = size * size;
    // An edge sample can straddle up to four aligned Hilbert squares.
    // Prime each at its own position and score just the requested window.
    const visit = (start: number) => {
      history.fill(0);
      const error = [0, 0, 0];
      let slot = 0;
      for (let d = Math.max(0, start - 4 * memory); d < start + area; d++) {
        const point = hilbertPoint(d, side);
        const x = point % side,
          y = Math.floor(point / side);
        if (x >= width || y >= height) continue;
        const inside = d >= start && x >= left && x < left + size && y >= top && y < top + size;
        const p = inside ? (y - top) * size + x - left : area;
        const at = 3 * p;
        if (!inside) {
          const rgb = input[y * width + x];
          for (let c = 0; c < 3; c++) work[at + c] = values[(rgb >>> (8 * c)) & 255];
        }
        for (let c = 0; c < 3; c++)
          work[at + c] = Math.max(0, Math.min(1, work[at + c] + gain * error[c]));
        const ink = snap(at);
        if (inside) expected[p] = ink;
        for (let c = 0; c < 3; c++) {
          error[c] = error[c] * decay + work[at + c] - expired * history[slot];
          history[slot++] = work[at + c];
        }
        if (slot === history.length) slot = 0;
      }
    };
    for (let y = top - (top % size); y < top + size; y += size) {
      for (let x = left - (left % size); x < left + size; x += size) {
        visit(hilbertDistance(x, y, side) & -area);
      }
    }
  };
}

// Independently dither patches of the actual frame. The history entering a
// patch is approximate, so compare its tone and texture. Only calibration
// pays for this, normally on 4096 pixels plus a bounded warm-up.
export function checkDiffusion(
  entry: WorkerChainEntry,
  width: number,
  height: number,
  output: ArrayBuffer,
  { imageData, linearize, frameIndex = 0 }: DiffusionSource,
) {
  const size = Math.min(width, height) >= 32 ? 32 : 16;
  if (imageData.byteLength !== 4 * width * height || output.byteLength !== imageData.byteLength)
    return false;
  const input = new Uint32Array(imageData),
    result = new Uint32Array(output);
  if (width < size || height < size || !legalDots(entry, result, input)) return false;
  // No quantization error can enter a picture made solely of exact inks.
  if (legalDots(entry, input, input)) {
    for (let i = 0; i < input.length; i++) if (result[i] !== input[i]) return false;
    return true;
  }
  const options = deserializeOptions(entry.options);
  const palette = options.palette?.options as
    | (typeof user.options & { levels?: number })
    | undefined;
  const steps = (palette?.levels ?? 2) - 1;
  const curve = entry.filterName === "Riemersma";
  const vertical = !curve && options.scanOrder === "VERTICAL";
  const values = linearize ? light : encoded;
  const threshold = linearize ? srgbToLinearF(127.5) : 0.5;
  const columns = Math.ceil(width / size);
  const rows = Math.ceil(height / size);
  const tiles = columns * rows;
  const area = size * size;
  const batch = 4096 / area;
  const samples = Math.min(tiles, 2 * batch);
  // A fresh row scan at the edge of a sample understates the dot count in
  // dark ramps. Read neighboring pixels to prime its error, scoring only
  // the original sample. The real image boundary still starts at zero.
  const border = curve ? 0 : Math.min(6, Math.floor((Math.min(width, height) - size) / 2));
  const span = size + 2 * border;
  const expected = new Uint32Array(area * samples);
  const drawn = new Uint32Array(area * samples);
  const patch = new Uint32Array(span * span);
  const work = new Float32Array(3 * (patch.length + 1));
  const want = [0, 0, 0, 255];
  const scan = curve ? curveScan(entry, size, width, height, input, values) : rowScan(entry, span);
  if (!scan) return false;
  const pick = palette?.colors && matchInk(palette.colors, palette.colorDistanceAlgorithm);
  const binary = !pick && steps === 1;
  const snap = (at: number) => {
    for (let c = 0; c < 3; c++) {
      const v = work[at + c];
      if (binary) want[c] = v >= threshold ? 255 : 0;
      else want[c] = linearize ? linearFloatToSrgb(v) : v * 255;
    }
    const ink = pick?.(want);
    let pixel = 0xff000000;
    for (let c = 0; c < 3; c++) {
      const byte = ink ? ink[c] : nearestByte(want[c], steps);
      pixel |= byte << (c * 8);
      work[at + c] = Math.max(-1, Math.min(1, work[at + c] - values[byte]));
    }
    return pixel;
  };
  const matches = (count: number) =>
    similarDots(undefined, size, size * count, drawn.buffer, expected.buffer);
  for (let k = 0; k < samples; k++) {
    // One unusual 16×16 block is 6.25% of the first sample. Before
    // rejecting it against the 4% limit, check another tile in each
    // region. Keep the first measurements in the combined result.
    if (k === batch && samples < tiles && matches(batch)) return true;
    const region = k % batch;
    const jitter = (Math.imul(region + frameIndex, 2654435761) >>> 0) / 4294967296;
    const offset = k < batch ? jitter : (jitter + 0.5) % 1;
    const tile = samples === tiles ? k : Math.floor(((region + offset) * tiles) / batch);
    // Divide along the short dimension so the samples on a narrow strip
    // cannot all land in the same column (or row).
    const col = columns < rows ? Math.floor(tile / rows) : tile % columns;
    const row = columns < rows ? tile % rows : Math.floor(tile / columns);
    const left = Math.min(col * size, width - size);
    const top = Math.min(row * size, height - size);
    const x0 = Math.min(width - span, Math.max(0, left - border));
    const y0 = Math.min(height - span, Math.max(0, top - border));
    const dx = vertical ? width : 1,
      dy = vertical ? 1 : width;
    let at = 0;
    for (let y = 0; y < span; y++) {
      let i = y0 * width + x0 + y * dy;
      for (let x = 0; x < span; x++, i += dx) {
        const rgb = input[i];
        work[at++] = values[rgb & 255];
        work[at++] = values[(rgb >>> 8) & 255];
        work[at++] = values[(rgb >>> 16) & 255];
      }
    }
    scan(work, patch, snap, vertical ? x0 : y0, x0);
    const start = vertical ? (left - x0) * span + top - y0 : (top - y0) * span + left - x0;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const p = k * area + y * size + x;
        drawn[p] = result[top * width + left + y * dy + x * dx];
        expected[p] = patch[start + y * span + x];
      }
    }
  }
  return matches(samples);
}
