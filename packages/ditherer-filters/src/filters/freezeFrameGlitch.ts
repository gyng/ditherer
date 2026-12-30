import { createEntryState } from "../utils/entryState";
import { RANGE, BOOL, ACTION } from "../constants/controlTypes";
import { defineFilter, type FilterOptionValues } from "./types";
import { cloneCanvas, getBufferIndex, logFilterBackend } from "../utils/index";
import { freezeFrameGlitchGLAvailable, renderFreezeFrameGlitchGL } from "./freezeFrameGlitchGL";

const mulberry32 = (seed: number) => {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** What is frozen, for each place in the chain. */
const gridAt = createEntryState<{
  previous?: {
    cells: Uint8Array;
    // The grid this frame began with, so that drawing it again gives the same one.
    before: Uint8Array;
    size: string;
    frame: number;
    entry: string | undefined;
  };
}>(() => ({}));

export const optionTypes = {
  blockSize: {
    type: RANGE,
    range: [8, 64],
    step: 4,
    default: 24,
    desc: "Dimensions of freeze grid cells",
  },
  freezeChance: {
    type: RANGE,
    range: [0, 0.5],
    step: 0.01,
    default: 0.1,
    desc: "Probability per block per frame of freezing",
  },
  thawRate: {
    type: RANGE,
    range: [0.01, 0.2],
    step: 0.01,
    default: 0.05,
    desc: "Probability of a frozen block unfreezing each frame",
  },
  channelIndependent: {
    type: BOOL,
    default: false,
    desc: "Freeze R/G/B channels independently for color-split glitches",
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
    action: (actions: any, inputCanvas: any, _f: any, options: any) => {
      if (actions.isAnimating()) {
        actions.stopAnimLoop();
      } else {
        actions.startAnimLoop(inputCanvas, options.animSpeed || 12);
      }
    },
    desc: "Keeps running the filter, so that it moves on a still image too",
  },
};

export const defaults = {
  blockSize: optionTypes.blockSize.default,
  freezeChance: optionTypes.freezeChance.default,
  thawRate: optionTypes.thawRate.default,
  channelIndependent: optionTypes.channelIndependent.default,
  animSpeed: optionTypes.animSpeed.default,
};

type FreezeFrameGlitchOptions = FilterOptionValues & {
  blockSize?: number;
  freezeChance?: number;
  thawRate?: number;
  channelIndependent?: boolean;
  animSpeed?: number;
  _prevOutput?: Uint8ClampedArray | null;
  _frameIndex?: number;
  _chainIndex?: number;
  _chainEntryId?: string;
};

// The draw chooses the grid once. A later trial on that same frame reads
// its flags, while a failed primary submission leaves the old grid in place.
export function freezeBlocks(
  W: number,
  H: number,
  options: FreezeFrameGlitchOptions,
  frame: number,
  place: number,
  trial = false,
) {
  const blockSize = Number(options.blockSize ?? defaults.blockSize);
  const freezeChance = Number(options.freezeChance ?? defaults.freezeChance);
  const thawRate = Number(options.thawRate ?? defaults.thawRate);
  const channelIndependent = Boolean(options.channelIndependent ?? defaults.channelIndependent);
  const blocksX = Math.ceil(W / blockSize);
  const blocksY = Math.ceil(H / blockSize);
  const channels = channelIndependent ? 3 : 1;
  const gridSize = blocksX * blocksY * channels;
  const size = `${W}x${H}x${blockSize}x${channels}`;
  const state = gridAt({ _chainIndex: place });
  const entry = options._chainEntryId;
  const prior = state.previous;
  const previous = prior?.size === size && prior.entry === entry ? prior : undefined;
  const repeat = trial && previous?.frame === frame;
  const before =
    frame === 0 || !previous
      ? new Uint8Array(gridSize)
      : previous.frame === frame
        ? previous.before
        : previous.cells;
  const cells = repeat ? previous.cells : before.slice();
  if (!repeat) {
    const rng = mulberry32(frame * 7919 + 31337);
    for (let b = 0; b < gridSize; b++)
      if (rng() < (cells[b] ? thawRate : freezeChance)) cells[b] ^= 1;
  }
  const commit = () => {
    if (!trial) state.previous = { entry, size, frame, cells, before };
  };
  return { blockSize, freezeChance, thawRate, channelIndependent, blocksX, blocksY, cells, commit };
}

const freezeFrameGlitch = (input: any, options: FreezeFrameGlitchOptions = defaults) => {
  const prevOutput = options._prevOutput ?? null;
  const W = input.width,
    H = input.height;
  const {
    blockSize,
    freezeChance,
    thawRate,
    channelIndependent,
    blocksX,
    blocksY,
    cells: freezeGrid,
    commit,
  } = freezeBlocks(
    W,
    H,
    options,
    Number(options._frameIndex ?? 0),
    Number(options._chainIndex ?? 0),
  );
  // GL fast path: CPU keeps the mutable freeze/thaw grid (stateful across
  // frames, so must live on the main thread), uploads it as a tiny R8
  // texture along with prevOutput, and the shader does the per-pixel freeze
  // lookup + composite.
  if (
    freezeFrameGlitchGLAvailable() &&
    (options as { _webglAcceleration?: boolean })._webglAcceleration !== false
  ) {
    const rendered = renderFreezeFrameGlitchGL(
      input,
      W,
      H,
      blockSize,
      blocksX,
      blocksY,
      freezeGrid,
      channelIndependent,
      prevOutput ?? null,
    );
    if (rendered) {
      commit();
      logFilterBackend(
        "Freeze Frame Glitch",
        "WebGL2",
        `block=${blockSize} freeze=${freezeChance} thaw=${thawRate}${channelIndependent ? " channelIndep" : ""}`,
      );
      return rendered;
    }
  }

  const output = cloneCanvas(input, false);
  const inputCtx = input.getContext("2d");
  const outputCtx = output.getContext("2d");
  if (!inputCtx || !outputCtx) return input;
  const buf = inputCtx.getImageData(0, 0, W, H).data;
  const outBuf = new Uint8ClampedArray(buf.length);

  // Apply freeze/thaw per pixel
  for (let by = 0; by < blocksY; by++) {
    for (let bx = 0; bx < blocksX; bx++) {
      const blockIdx = by * blocksX + bx;
      const startX = bx * blockSize;
      const startY = by * blockSize;
      const endX = Math.min(startX + blockSize, W);
      const endY = Math.min(startY + blockSize, H);

      for (let y = startY; y < endY; y++) {
        for (let x = startX; x < endX; x++) {
          const i = getBufferIndex(x, y, W);
          if (channelIndependent && prevOutput) {
            outBuf[i] = freezeGrid[blockIdx * 3] ? prevOutput[i] : buf[i];
            outBuf[i + 1] = freezeGrid[blockIdx * 3 + 1] ? prevOutput[i + 1] : buf[i + 1];
            outBuf[i + 2] = freezeGrid[blockIdx * 3 + 2] ? prevOutput[i + 2] : buf[i + 2];
          } else if (freezeGrid[blockIdx] && prevOutput) {
            outBuf[i] = prevOutput[i];
            outBuf[i + 1] = prevOutput[i + 1];
            outBuf[i + 2] = prevOutput[i + 2];
          } else {
            outBuf[i] = buf[i];
            outBuf[i + 1] = buf[i + 1];
            outBuf[i + 2] = buf[i + 2];
          }
          outBuf[i + 3] = buf[i + 3];
        }
      }
    }
  }

  outputCtx.putImageData(new ImageData(outBuf, W, H), 0, 0);
  commit();
  return output;
};

export default defineFilter({
  history: { prevOutput: true },
  name: "Freeze Frame Glitch",
  func: freezeFrameGlitch,
  optionTypes,
  options: defaults,
  defaults,
  description: "Random blocks freeze in time while the rest continues — corrupted buffer aesthetic",
  temporal: true,
});
