import { RANGE, ENUM } from "../constants/controlTypes";
import { RGB_NEAREST } from "../constants/color";
import { renderColorsGL } from "../palettes/paletteGL";
import {
  cloneCanvas,
  fillBufferPixel,
  getBufferIndex,
  logFilterBackend,
  reducePaletteToCap,
} from "../utils/index";
import { pictureColors } from "../utils/pictureColors";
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
const reduceOctree = (colors: OctreeLevel, target: number): Leaf[] => {
  let depth = 7;
  let nodes = parentsOf(colors, depth);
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
  const { levels, sampleRate, reduceMode } = options;
  const output = cloneCanvas(input, false);
  const inputCtx = input.getContext("2d");
  const outputCtx = output.getContext("2d");
  if (!inputCtx || !outputCtx) return input;

  const width = input.width;
  const height = input.height;
  const buf = inputCtx.getImageData(0, 0, width, height).data;
  const maxColors = Math.max(2, Math.round(levels));
  const step = Math.max(1, Math.round(sampleRate));

  // Each color goes in once, however many pixels have it.
  const { colors, samples } = pictureColors(buf, width, height, step);
  const bottom = createLevel(colors.length);
  bottom.length = colors.length;
  for (let i = 0; i < samples.length; i += 1) bottom.counts[samples[i]] += 1;
  for (let i = 0; i < colors.length; i += 1) {
    const [r, g, b] = [colors[i] >>> 16, (colors[i] >>> 8) & 255, colors[i] & 255];
    bottom.keys[i] = (SPREAD[r] << 2) | (SPREAD[g] << 1) | SPREAD[b];
    bottom.sums[i * 3] = r * bottom.counts[i];
    bottom.sums[i * 3 + 1] = g * bottom.counts[i];
    bottom.sums[i * 3 + 2] = b * bottom.counts[i];
  }

  // Popular colours are picked from a finer tree, so that one busy area can
  // keep several of its own shades.
  const popular = reduceMode === REDUCE.POPULARITY;
  const leaves = reduceOctree(bottom, popular ? maxColors * POPULARITY_CHOICE : maxColors);
  if (popular) {
    leaves.sort((a, b) => b.pixelCount - a.pixelCount);
    leaves.length = Math.min(leaves.length, maxColors);
  }
  const palette = leaves.map((leaf) => leaf.color);

  // The octree cannot merge below its top-level octants, so for small
  // maxColors it stops short of what was asked. Finish on the palette itself
  // rather than returning more colours than requested.
  const capped =
    palette.length > maxColors
      ? reducePaletteToCap(
          palette.map((c) => [c[0], c[1], c[2], 255]),
          maxColors,
        )
      : palette;

  const resolvedPalette = capped.length > 0 ? capped : [[0, 0, 0]];

  const matched =
    (options as { _webglAcceleration?: boolean })._webglAcceleration === false
      ? null
      : renderColorsGL(input, width, height, resolvedPalette, RGB_NEAREST);
  if (matched) {
    logFilterBackend("Octree Quantize", "WebGL2", `levels=${resolvedPalette.length}`);
    return matched;
  }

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
  noWASM:
    "Each color goes into the tree only once, and the GPU matches the pixels, so native code has little left to save.",
});
