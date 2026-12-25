import { createEntryState } from "../utils/entryState";
import { RANGE, ENUM } from "../constants/controlTypes";
import { defineFilter, type FilterOptionValues } from "./types";
import { cloneCanvas, getBufferIndex } from "../utils/index";

const PATTERN = {
  RANDOM: "RANDOM",
  CHECKERBOARD: "CHECKERBOARD",
  RADIAL: "RADIAL",
  GRADIENT: "GRADIENT",
};
const BEHAVIOR = { DELAY_MAP: "DELAY_MAP", STABILIZER: "STABILIZER" };

// Module-level ring buffer of full frames
type State = {
  ringBuf: Uint8ClampedArray[];
  ringHead: number;
  ringW: number;
  ringH: number;
  ringDepth: number;
  stabilizerFrame: Uint8ClampedArray | null;
  stabilizerAges: Uint16Array | null;
  stabilizerBlocksX: number;
  stabilizerBlocksY: number;
  stabilizerTileSize: number;
  stabilizerBehavior: string;
};
const createState = (): State => ({
  ringBuf: [],
  ringHead: 0,
  ringW: 0,
  ringH: 0,
  ringDepth: 0,
  stabilizerFrame: null,
  stabilizerAges: null,
  stabilizerBlocksX: 0,
  stabilizerBlocksY: 0,
  stabilizerTileSize: 0,
  stabilizerBehavior: "",
});
const stateOf = createEntryState(createState);
// That of the entry which is drawn now.
let state = createState();

const resetStabilizerState = (
  width: number,
  height: number,
  tileSize: number,
  behavior: string,
) => {
  state.stabilizerFrame = null;
  state.stabilizerBlocksX = Math.ceil(width / tileSize);
  state.stabilizerBlocksY = Math.ceil(height / tileSize);
  state.stabilizerAges = new Uint16Array(state.stabilizerBlocksX * state.stabilizerBlocksY);
  state.stabilizerTileSize = tileSize;
  state.stabilizerBehavior = behavior;
};

export const optionTypes = {
  behavior: {
    type: ENUM,
    options: [
      { name: "Delay map", value: BEHAVIOR.DELAY_MAP, desc: "Each tile shows a different moment." },
      {
        name: "Stabilizer",
        value: BEHAVIOR.STABILIZER,
        desc: "Each tile holds still until something in it moves or its hold time ends.",
      },
    ],
    default: BEHAVIOR.DELAY_MAP,
    desc: "Use a fixed per-tile delay map or hold tiles until motion forces them to refresh",
  },
  tileSize: {
    type: RANGE,
    range: [8, 64],
    step: 4,
    default: 24,
    desc: "Tile dimensions in pixels",
  },
  maxDelay: {
    type: RANGE,
    range: [2, 30],
    step: 1,
    default: 10,
    desc: "Maximum frame delay for any tile",
  },
  pattern: {
    type: ENUM,
    options: [
      { name: "Random", value: PATTERN.RANDOM },
      {
        name: "Checkerboard",
        value: PATTERN.CHECKERBOARD,
        desc: "Alternates live and delayed tiles.",
      },
      { name: "Radial (center live)", value: PATTERN.RADIAL },
      { name: "Gradient (left→right)", value: PATTERN.GRADIENT },
    ],
    default: PATTERN.RANDOM,
    desc: "How delays are distributed across tiles",
    visibleWhen: (options: TimeMosaicOptions) =>
      (options.behavior || BEHAVIOR.DELAY_MAP) === BEHAVIOR.DELAY_MAP,
  },
  motionThreshold: {
    type: RANGE,
    range: [0, 255],
    step: 1,
    default: 72,
    desc: "Tile difference needed before the stabilizer refreshes from the live frame",
    visibleWhen: (options: TimeMosaicOptions) => options.behavior === BEHAVIOR.STABILIZER,
  },
  holdFrames: {
    type: RANGE,
    range: [1, 30],
    step: 1,
    default: 8,
    desc: "Maximum number of quiet frames a stabilizer tile can hold before it refreshes",
    visibleWhen: (options: TimeMosaicOptions) => options.behavior === BEHAVIOR.STABILIZER,
  },
};

export const defaults = {
  behavior: optionTypes.behavior.default,
  tileSize: optionTypes.tileSize.default,
  maxDelay: optionTypes.maxDelay.default,
  pattern: optionTypes.pattern.default,
  motionThreshold: optionTypes.motionThreshold.default,
  holdFrames: optionTypes.holdFrames.default,
};

// Simple hash for deterministic per-tile delay
const tileHash = (tx: number, ty: number) => {
  let h = tx * 374761393 + ty * 668265263;
  h = (h ^ (h >> 13)) * 1274126177;
  return ((h ^ (h >> 16)) >>> 0) / 4294967296;
};

type TimeMosaicOptions = FilterOptionValues & {
  behavior?: string;
  tileSize?: number;
  maxDelay?: number;
  pattern?: string;
  motionThreshold?: number;
  holdFrames?: number;
  _prevInput?: Uint8ClampedArray | null;
  _frameIndex?: number;
};

const timeMosaic = (input: any, options: TimeMosaicOptions = defaults) => {
  state = stateOf(options);
  const {
    behavior = defaults.behavior,
    tileSize = defaults.tileSize,
    maxDelay = defaults.maxDelay,
    pattern = defaults.pattern,
    motionThreshold = defaults.motionThreshold,
    holdFrames = defaults.holdFrames,
  } = options;
  const prevInput = options._prevInput ?? null;
  const frameIndex = Number(options._frameIndex ?? 0);
  const output = cloneCanvas(input, false);
  const inputCtx = input.getContext("2d");
  const outputCtx = output.getContext("2d");
  if (!inputCtx || !outputCtx) return input;

  const W = input.width,
    H = input.height;
  const buf = inputCtx.getImageData(0, 0, W, H).data;
  // Another video or still may have the same size, and must not show the last one.
  const restarted = frameIndex === 0;

  if (behavior === BEHAVIOR.STABILIZER) {
    if (
      !state.stabilizerAges ||
      state.stabilizerTileSize !== tileSize ||
      state.stabilizerBlocksX !== Math.ceil(W / tileSize) ||
      state.stabilizerBlocksY !== Math.ceil(H / tileSize) ||
      state.stabilizerBehavior !== behavior ||
      restarted ||
      state.ringW !== W ||
      state.ringH !== H
    ) {
      resetStabilizerState(W, H, tileSize, behavior);
      state.stabilizerFrame = new Uint8ClampedArray(buf);
      state.ringW = W;
      state.ringH = H;
    }

    const outBuf = state.stabilizerFrame
      ? new Uint8ClampedArray(state.stabilizerFrame)
      : new Uint8ClampedArray(buf);
    const blocksX = Math.ceil(W / tileSize);
    const blocksY = Math.ceil(H / tileSize);

    for (let by = 0; by < blocksY; by++) {
      for (let bx = 0; bx < blocksX; bx++) {
        const blockIndex = by * blocksX + bx;
        const startX = bx * tileSize;
        const startY = by * tileSize;
        const endX = Math.min(startX + tileSize, W);
        const endY = Math.min(startY + tileSize, H);

        let motion = 0;
        let samples = 0;
        if (prevInput) {
          for (let y = startY; y < endY; y++) {
            for (let x = startX; x < endX; x++) {
              const i = getBufferIndex(x, y, W);
              motion +=
                (Math.abs(buf[i] - prevInput[i]) +
                  Math.abs(buf[i + 1] - prevInput[i + 1]) +
                  Math.abs(buf[i + 2] - prevInput[i + 2])) /
                3;
              samples++;
            }
          }
        }

        const avgMotion = samples > 0 ? motion / samples : 255;
        const shouldRefresh =
          !state.stabilizerFrame ||
          avgMotion > motionThreshold ||
          state.stabilizerAges![blockIndex] >= holdFrames;

        if (shouldRefresh) {
          for (let y = startY; y < endY; y++) {
            for (let x = startX; x < endX; x++) {
              const i = getBufferIndex(x, y, W);
              outBuf[i] = buf[i];
              outBuf[i + 1] = buf[i + 1];
              outBuf[i + 2] = buf[i + 2];
              outBuf[i + 3] = buf[i + 3];
            }
          }
          state.stabilizerAges![blockIndex] = 0;
        } else {
          state.stabilizerAges![blockIndex] += 1;
        }
      }
    }

    state.stabilizerFrame = new Uint8ClampedArray(outBuf);
    outputCtx.putImageData(new ImageData(outBuf, W, H), 0, 0);
    return output;
  }

  if (restarted || state.ringW !== W || state.ringH !== H || state.ringDepth !== maxDelay) {
    state.ringBuf = [];
    state.ringHead = 0;
    state.ringW = W;
    state.ringH = H;
    state.ringDepth = maxDelay;
  }

  state.ringBuf[state.ringHead % maxDelay] = new Uint8ClampedArray(buf);
  state.ringHead++;

  const filled = Math.min(state.ringHead, maxDelay);
  const outBuf = new Uint8ClampedArray(buf.length);
  const blocksX = Math.ceil(W / tileSize);
  const blocksY = Math.ceil(H / tileSize);
  const cx = blocksX / 2,
    cy = blocksY / 2;
  const maxDist = Math.sqrt(cx * cx + cy * cy);

  for (let by = 0; by < blocksY; by++) {
    for (let bx = 0; bx < blocksX; bx++) {
      let delay: number;
      if (pattern === PATTERN.CHECKERBOARD) {
        delay = (bx + by) % 2 === 0 ? 0 : maxDelay - 1;
      } else if (pattern === PATTERN.RADIAL) {
        const dist = Math.sqrt((bx - cx) ** 2 + (by - cy) ** 2) / maxDist;
        delay = Math.floor(dist * (maxDelay - 1));
      } else if (pattern === PATTERN.GRADIENT) {
        delay = Math.floor((bx / Math.max(1, blocksX - 1)) * (maxDelay - 1));
      } else {
        delay = Math.floor(tileHash(bx, by) * maxDelay);
      }
      delay = Math.min(delay, filled - 1);

      const frameData =
        state.ringBuf[(((state.ringHead - 1 - delay) % maxDelay) + maxDelay) % maxDelay];
      if (!frameData) continue;

      const startX = bx * tileSize,
        startY = by * tileSize;
      const endX = Math.min(startX + tileSize, W);
      const endY = Math.min(startY + tileSize, H);

      for (let y = startY; y < endY; y++) {
        for (let x = startX; x < endX; x++) {
          const i = getBufferIndex(x, y, W);
          outBuf[i] = frameData[i];
          outBuf[i + 1] = frameData[i + 1];
          outBuf[i + 2] = frameData[i + 2];
          outBuf[i + 3] = frameData[i + 3];
        }
      }
    }
  }

  outputCtx.putImageData(new ImageData(outBuf, W, H), 0, 0);
  return output;
};

export default defineFilter({
  history: { prevInput: true },
  name: "Time Mosaic",
  func: timeMosaic,
  optionTypes,
  options: defaults,
  defaults,
  description:
    "Use either fixed per-tile delays or motion-triggered tile holds for staggered, patchwork temporal views",
  temporal: true,
  noGL: "DELAY_MAP behavior is GL-portable (per-tile delay → sampler2DArray) but STABILIZER needs per-tile motion accumulators + age counters that would require a second small render target keyed by tile. Move once the stabilizer is split out or the tile-state pass lands.",
});
