import { RANGE, ENUM } from "../constants/controlTypes";
import { cloneCanvas, fillBufferPixel, getBufferIndex, reducePaletteToCap } from "../utils/index";
import { defineFilter } from "./types";

const REDUCE = {
  POPULARITY: "POPULARITY",
  MERGE: "MERGE",
};

/** How many leaves "Favor popular leaves" chooses from, per colour kept. */
const POPULARITY_CHOICE = 4;

type OctreeNode = {
  children: Array<OctreeNode | undefined>;
  isLeaf: boolean;
  /** Pixels at or below this node. Only leaves hold colour sums. */
  pixelCount: number;
  rSum: number;
  gSum: number;
  bSum: number;
};

const createNode = (isLeaf: boolean): OctreeNode => ({
  children: [],
  isLeaf,
  pixelCount: 0,
  rSum: 0,
  gSum: 0,
  bSum: 0,
});

const colorIndexForLevel = (r: number, g: number, b: number, level: number) => {
  const shift = 7 - level;
  return (((r >> shift) & 1) << 2) | (((g >> shift) & 1) << 1) | ((b >> shift) & 1);
};

const collectLeaves = (node: OctreeNode, out: OctreeNode[]) => {
  if (node.isLeaf) out.push(node);
  else for (const child of node.children) if (child) collectLeaves(child, out);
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
  const outBuf = new Uint8ClampedArray(buf.length);
  const maxColors = Math.max(2, Math.round(levels));
  const leafLevel = 7;
  const branchesByLevel: OctreeNode[][] = Array.from({ length: leafLevel }, () => []);
  const root = createNode(false);
  let leafCount = 0;

  const insertColor = (r: number, g: number, b: number) => {
    let node = root;
    node.pixelCount += 1;
    for (let level = 0; level < leafLevel; level += 1) {
      const index = colorIndexForLevel(r, g, b, level);
      let child = node.children[index];
      if (!child) {
        child = createNode(level + 1 === leafLevel);
        node.children[index] = child;
        if (child.isLeaf) leafCount += 1;
        else branchesByLevel[level + 1].push(child);
      }
      child.pixelCount += 1;
      node = child;
    }
    node.rSum += r;
    node.gSum += g;
    node.bSum += b;
  };

  const absorb = (into: OctreeNode, node: OctreeNode): number => {
    if (node.isLeaf) {
      into.rSum += node.rSum;
      into.gSum += node.gSum;
      into.bSum += node.bSum;
      return 1;
    }
    return node.children.reduce((leaves, child) => leaves + (child ? absorb(into, child) : 0), 0);
  };

  /** Merges the least used branches, deepest first, until at most `target` leaves are left. */
  const mergeSparse = (target: number) => {
    for (let level = leafLevel - 1; level > 0 && leafCount > target; level -= 1) {
      const branches = branchesByLevel[level].sort((a, b) => a.pixelCount - b.pixelCount);
      for (const branch of branches) {
        if (leafCount <= target) return;
        leafCount -= branch.children.reduce(
          (leaves, child) => leaves + (child ? absorb(branch, child) : 0),
          -1,
        );
        branch.children = [];
        branch.isLeaf = true;
      }
    }
  };

  const step = Math.max(1, Math.round(sampleRate));
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = getBufferIndex(x, y, width);
      if (buf[i + 3] === 0) continue;
      insertColor(buf[i], buf[i + 1], buf[i + 2]);
    }
  }

  // Popular colours are picked from a finer tree, so that one busy area can
  // keep several of its own shades.
  const popular = reduceMode === REDUCE.POPULARITY;
  mergeSparse(popular ? maxColors * POPULARITY_CHOICE : maxColors);

  const paletteLeaves: OctreeNode[] = [];
  collectLeaves(root, paletteLeaves);
  if (popular) {
    paletteLeaves.sort((a, b) => b.pixelCount - a.pixelCount);
    paletteLeaves.length = Math.min(paletteLeaves.length, maxColors);
  }
  const palette = paletteLeaves.map((node) => [
    Math.round(node.rSum / node.pixelCount),
    Math.round(node.gSum / node.pixelCount),
    Math.round(node.bSum / node.pixelCount),
  ]);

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
    "Builds an octree by incrementally inserting every pixel and walking the reducible-node list — pointer-chasing across a shared tree is the inverse of what SIMD or threads accelerate.",
  noGL: "Octree construction is a serial insertion algorithm with a shared mutable tree; fragment shaders can't express it even with atomics.",
});
