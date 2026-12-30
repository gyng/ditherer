import { frameTurn } from "./frameRing";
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

// The held pixels and one age per tile travel together when switching
// renderers. Keep the previous generation to replay a paused frame.
type Held = {
  entry: string | undefined;
  width: number;
  height: number;
  tileSize: number;
  frame: number;
  previous: ArrayBuffer | undefined;
  current: ArrayBuffer;
};
const stateOf = createEntryState<{ held?: Held }>(() => ({}));
export function tileTurn(
  width: number,
  height: number,
  tileSize: number,
  frame: number,
  slot: number,
  entry?: string,
) {
  const state = stateOf({ _chainIndex: slot });
  const last = state.held;
  const keep =
    last &&
    last.entry === entry &&
    last.width === width &&
    last.height === height &&
    last.tileSize === tileSize &&
    frame !== 0 &&
    frame >= last.frame;
  const previous = keep ? (last.frame === frame ? last.previous : last.current) : undefined;
  return {
    previous,
    commit(current: ArrayBuffer) {
      state.held = { entry, width, height, tileSize, frame, previous, current };
    },
  };
}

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

// Preserve JS arithmetic for the hash and floor at exact radial boundaries.
export function mosaicDelays(blocksX: number, blocksY: number, pattern: string, maxDelay: number) {
  const delays = new Uint8Array(blocksX * blocksY);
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
      delays[by * blocksX + bx] = delay;
    }
  }
  return delays;
}

type TimeMosaicOptions = FilterOptionValues & {
  behavior?: string;
  tileSize?: number;
  maxDelay?: number;
  pattern?: string;
  motionThreshold?: number;
  holdFrames?: number;
  _prevInput?: Uint8ClampedArray | null;
  _frameIndex?: number;
  _chainIndex?: number;
  _chainEntryId?: string;
};

const timeMosaic = (input: any, options: TimeMosaicOptions = defaults) => {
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
  if (behavior === BEHAVIOR.STABILIZER) {
    const blocksX = Math.ceil(W / tileSize),
      blocksY = Math.ceil(H / tileSize);
    const turn = tileTurn(
      W,
      H,
      tileSize,
      frameIndex,
      options._chainIndex ?? 0,
      options._chainEntryId,
    );
    const next = turn.previous?.slice(0) ?? new ArrayBuffer(buf.length + 4 * blocksX * blocksY);
    const outBuf = new Uint8ClampedArray(next, 0, buf.length);
    const ages = new Uint32Array(next, buf.length);
    if (!turn.previous) outBuf.set(buf);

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
        const shouldRefresh = avgMotion > motionThreshold || ages[blockIndex] >= holdFrames;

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
          ages[blockIndex] = 0;
        } else {
          ages[blockIndex] += 1;
        }
      }
    }

    outputCtx.putImageData(new ImageData(outBuf, W, H), 0, 0);
    turn.commit(next);
    return output;
  }

  const turn = frameTurn(
    "Time Mosaic",
    W,
    H,
    maxDelay,
    frameIndex,
    options._chainIndex ?? 0,
    1,
    options._chainEntryId,
  );
  const frames = [buf, ...(turn.read() ?? []).map(({ pixels }) => new Uint8ClampedArray(pixels))];
  const outBuf = new Uint8ClampedArray(buf.length);
  const blocksX = Math.ceil(W / tileSize),
    blocksY = Math.ceil(H / tileSize);
  const delays = mosaicDelays(blocksX, blocksY, pattern, maxDelay);
  for (let by = 0; by < blocksY; by++) {
    for (let bx = 0; bx < blocksX; bx++) {
      const frameData = frames[Math.min(delays[by * blocksX + bx], frames.length - 1)];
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
  turn.commit(buf.buffer);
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
