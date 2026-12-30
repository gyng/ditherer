import { RANGE, ENUM } from "../constants/controlTypes";
import { renderAdaptivePaletteGL } from "../utils/adaptivePaletteGL";
import { choosePalette } from "../utils/pictureColors";
import { normalizeRangeOption } from "../utils/filterOptions";
import { cloneCanvas, fillBufferPixel, getBufferIndex, logFilterBackend } from "../utils/index";
import { defineFilter } from "./types";

const REDUCE = {
  POPULARITY: "POPULARITY",
  MERGE: "MERGE",
};

/** How many leaves "Favor popular leaves" chooses from, per colour kept. */
const POPULARITY_CHOICE = 4;

/** The bits of a value from 0 to 255 with two free bits after each, for the bits of the others. */
const SPREAD = Uint32Array.from({ length: 256 }, (_, value) => {
  let spread = 0;
  for (let bit = 0; bit < 8; bit += 1) spread |= ((value >> bit) & 1) << (bit * 3);
  return spread;
});

/**
 * The nodes of one level of the octree, in the order in which their colors first appear. A key has
 * three bits for each step down from the root, so the key of the parent is `key >>> 3`.
 */
type OctreeLevel = {
  length: number;
  keys: Uint32Array;
  childCounts: Uint8Array;
  /** Pixels at or below each node, and the sums of their colors. */
  counts: Uint32Array;
  sums: Float64Array;
};

const createLevel = (size: number): OctreeLevel => ({
  length: 0,
  keys: new Uint32Array(size),
  childCounts: new Uint8Array(size),
  counts: new Uint32Array(size),
  sums: new Float64Array(size * 3),
});

/** The level above, where `depth` is how far that is from the root. */
const parentsOf = (nodes: OctreeLevel, depth: number): OctreeLevel => {
  const parents = createLevel(nodes.length);
  const places = new Uint32Array(8 ** depth);
  for (let i = 0; i < nodes.length; i += 1) {
    const key = nodes.keys[i] >>> 3;
    if (places[key] === 0) {
      parents.keys[parents.length] = key;
      places[key] = ++parents.length;
    }
    const place = places[key] - 1;
    parents.childCounts[place] += 1;
    parents.counts[place] += nodes.counts[i];
    for (let k = 0; k < 3; k += 1) parents.sums[place * 3 + k] += nodes.sums[i * 3 + k];
  }
  return parents;
};

type Leaf = { key: number; pixelCount: number; color: number[] };

/** Merges the least used branches, deepest first, until at most `target` leaves are left. */
const reduceOctree = (nodes: OctreeLevel, depth: number, target: number): Leaf[] => {
  let leafCount = nodes.length;
  const leaves: Leaf[] = [];
  const addLeaf = (level: OctreeLevel, index: number, key: number) => {
    const pixelCount = level.counts[index];
    const sums = level.sums.subarray(index * 3, index * 3 + 3);
    leaves.push({ key, pixelCount, color: Array.from(sums, (s) => Math.round(s / pixelCount)) });
  };

  while (leafCount > target && depth > 1) {
    depth -= 1;
    const branches = parentsOf(nodes, depth);
    // If even merging every sibling group leaves too many colours,
    // order cannot change the outcome of this level.
    if (branches.length > target) {
      nodes = branches;
      leafCount = nodes.length;
      continue;
    }
    // The count followed by the order of appearance, as plain numbers sort the fastest.
    const { length } = branches;
    const order = new Float64Array(length);
    for (let i = 0; i < length; i += 1) order[i] = branches.counts[i] * length + i;
    order.sort();
    const isMerged = new Set<number>();
    for (const item of order) {
      if (leafCount <= target) break;
      const index = item % length;
      leafCount -= branches.childCounts[index] - 1;
      isMerged.add(branches.keys[index]);
    }
    if (isMerged.size < length) {
      for (let i = 0; i < length; i += 1) {
        const key = branches.keys[i];
        if (isMerged.has(key)) addLeaf(branches, i, key << 3);
      }
      for (let i = 0; i < nodes.length; i += 1) {
        const key = nodes.keys[i];
        if (!isMerged.has(key >>> 3)) addLeaf(nodes, i, key);
      }
      return leaves.sort((a, b) => a.key - b.key);
    }
    nodes = branches;
  }
  for (let i = 0; i < nodes.length; i += 1) addLeaf(nodes, i, nodes.keys[i]);
  return leaves.sort((a, b) => a.key - b.key);
};

/**
 * The octree has up to eight branches at its root. To keep fewer, join the two leaves whose
 * average moves the picture least, until few enough are left.
 */
const joinLeaves = (leaves: Leaf[], target: number) => {
  while (leaves.length > target) {
    let least = Infinity,
      first = 0,
      second = 1;
    for (let i = 0; i < leaves.length; i += 1)
      for (let j = i + 1; j < leaves.length; j += 1) {
        const { pixelCount: m, color: p } = leaves[i],
          { pixelCount: n, color: q } = leaves[j];
        const cost =
          ((p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2) * ((m * n) / (m + n));
        if (cost < least) {
          least = cost;
          first = i;
          second = j;
        }
      }
    const a = leaves[first],
      b = leaves[second],
      pixelCount = a.pixelCount + b.pixelCount;
    leaves[first] = {
      key: a.key,
      pixelCount,
      color: a.color.map((v, k) => (v * a.pixelCount + b.color[k] * b.pixelCount) / pixelCount),
    };
    leaves.splice(second, 1);
  }
};

/**
 * If a coarse level already exceeds the target, every finer level must
 * collapse into it. Count the sampled pixels directly in that level in
 * first-appearance order, keeping the original RGB sums for the leaves.
 * Only a picture with few occupied cells needs a finer pass.
 */
export function buildOctreePalette(
  buf: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  maxColors: number,
  sampleRate: number,
  reduceMode: string,
) {
  // A picture that already fits keeps every color. Others leave this loop early.
  const fitting = new Set<number>();
  let last = -1;
  for (let i = 0; i < buf.length && fitting.size <= maxColors; i += 4) {
    const color = (buf[i] << 16) | (buf[i + 1] << 8) | buf[i + 2];
    if (color === last || !buf[i + 3]) continue;
    fitting.add(color);
    last = color;
  }
  if (fitting.size > 0 && fitting.size <= maxColors)
    return Array.from(fitting, (c) => [c >> 16, (c >> 8) & 255, c & 255]);

  const step = Math.max(1, Math.round(sampleRate) || 1);
  const popular = reduceMode === REDUCE.POPULARITY;
  const target = popular ? maxColors * POPULARITY_CHOICE : maxColors;
  const samples = Math.ceil(width / step) * Math.ceil(height / step);
  let capacity = 8 ** 3;
  let coarse: Uint32Array | undefined;
  let depth = 3;
  let nodes: OctreeLevel;
  while (true) {
    const places = new Uint32Array(coarse ? capacity : 8 ** depth);
    nodes = createLevel(Math.min(capacity, samples));
    const shift = 3 * (7 - depth);
    let finer = false;
    for (let y = 0; y < height; y += step) {
      for (let x = 0; x < width; x += step) {
        const i = (y * width + x) * 4;
        if (!buf[i + 3]) continue;
        const r = buf[i],
          g = buf[i + 1],
          b = buf[i + 2];
        // The original octree always merges the lowest bit of each channel.
        const leaf = ((SPREAD[r] << 2) | (SPREAD[g] << 1) | SPREAD[b]) >>> 3;
        // At depth seven use only the 64 children of each occupied
        // depth-five cell instead of a two-million-entry lookup table.
        const key = coarse ? (coarse[leaf >>> 6] - 1) * 64 + (leaf & 63) : leaf >>> shift;
        if (!places[key]) {
          nodes.keys[nodes.length] = leaf;
          places[key] = ++nodes.length;
        }
        const slot = places[key] - 1;
        if (nodes.keys[slot] !== leaf) finer = true;
        nodes.counts[slot]++;
        nodes.sums[slot * 3] += r;
        nodes.sums[slot * 3 + 1] += g;
        nodes.sums[slot * 3 + 2] += b;
      }
    }
    if (depth === 7 || !finer || nodes.length > target) {
      for (let i = 0; i < nodes.length; i++) nodes.keys[i] >>>= shift;
      break;
    }
    // Two more bits per channel yield at most 64 children per occupied cell.
    if (depth === 5) coarse = places;
    capacity = nodes.length * 64;
    depth += 2;
  }
  const leaves = reduceOctree(nodes, depth, target);
  if (popular) {
    leaves.sort((a, b) => b.pixelCount - a.pixelCount);
    leaves.length = Math.min(leaves.length, maxColors);
  }
  joinLeaves(leaves, maxColors);
  return leaves.length > 0 ? leaves.map((leaf) => leaf.color.map(Math.round)) : [[0, 0, 0]];
}

const nearestColor = (pixel: number[], palette: number[][]) => {
  let best = palette[0];
  let bestDist = Infinity;
  for (let i = 0; i < palette.length; i += 1) {
    const color = palette[i];
    const d = (pixel[0] - color[0]) ** 2 + (pixel[1] - color[1]) ** 2 + (pixel[2] - color[2]) ** 2;
    if (d < bestDist) {
      bestDist = d;
      best = color;
    }
  }
  return best;
};

export const optionTypes = {
  levels: {
    type: RANGE,
    range: [2, 64],
    step: 1,
    default: 12,
    desc: "Maximum number of colors kept after octree reduction",
  },
  sampleRate: {
    type: RANGE,
    range: [1, 16],
    step: 1,
    default: 2,
    desc: "Use every Nth source pixel while building the octree",
  },
  reduceMode: {
    type: ENUM,
    options: [
      {
        name: "Merge sparse leaves",
        value: REDUCE.MERGE,
        desc: "Blends rare colors together, so the palette covers the whole image.",
      },
      {
        name: "Favor popular leaves",
        value: REDUCE.POPULARITY,
        desc: "Keeps the most common colors and drops rare ones.",
      },
    ],
    default: REDUCE.MERGE,
    desc: "How the octree chooses which branches to collapse when shrinking the palette",
  },
};

export const defaults = {
  levels: optionTypes.levels.default,
  sampleRate: optionTypes.sampleRate.default,
  reduceMode: optionTypes.reduceMode.default,
};

const octreeQuantize = (input: any, options = defaults) => {
  const { reduceMode } = options;
  const maxColors = normalizeRangeOption(Number(options.levels), defaults.levels, 2, 64, true);
  const sampleRate = normalizeRangeOption(
    Number(options.sampleRate),
    defaults.sampleRate,
    1,
    16,
    true,
  );
  const inputCtx = input.getContext("2d");
  if (!inputCtx) return input;

  const width = input.width;
  const height = input.height;
  const buf = inputCtx.getImageData(0, 0, width, height).data;
  const resolvedPalette = choosePalette(options, () =>
    buildOctreePalette(buf, width, height, maxColors, sampleRate, reduceMode),
  );

  const matched =
    (options as { _webglAcceleration?: boolean })._webglAcceleration === false
      ? null
      : renderAdaptivePaletteGL(input, width, height, resolvedPalette);
  if (matched) {
    logFilterBackend("Octree Quantize", "WebGL2", `levels=${resolvedPalette.length}`);
    return matched;
  }

  const output = cloneCanvas(input, false);
  const outputCtx = output.getContext("2d");
  if (!outputCtx) return input;
  const outBuf = new Uint8ClampedArray(buf.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = getBufferIndex(x, y, width);
      const color = nearestColor([buf[i], buf[i + 1], buf[i + 2]], resolvedPalette);
      fillBufferPixel(outBuf, i, color[0], color[1], color[2], buf[i + 3]);
    }
  }

  outputCtx.putImageData(new ImageData(outBuf, width, height), 0, 0);
  return output;
};

export default defineFilter({
  name: "Octree Quantize",
  func: octreeQuantize,
  optionTypes,
  options: defaults,
  defaults,
  description:
    "Adaptive palette reduction using octree subdivision, with a different bias than median-cut",
  noWASM: "The CPU counts sampled colors in coarse octants and the GPU matches pixels.",
});
