import { createEntryState } from "../utils/entryState";
import { ACTION, BOOL, ENUM, PALETTE, RANGE } from "../constants/controlTypes";
import { defineFilter, type FilterOptionValues } from "./types";
import { nearest } from "../palettes/index";
import { applyPaletteToBuffer } from "../palettes/backend";
import { cloneCanvas } from "../utils/index";

const MODE = {
  DROP: "DROP",
  FREEZE: "FREEZE",
  FLIP: "FLIP",
};

/** The burst that is running, for each place in the chain. */
const burstAt = createEntryState<{
  entry: string | undefined;
  burst?: { framesLeft: number; mask: number };
  lastFrame?: number;
  active: number;
}>(() => ({ entry: undefined, active: 0 }));

const mulberry32 = (seed: number) => {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

export const optionTypes = {
  mode: {
    type: ENUM,
    default: MODE.DROP,
    options: [
      {
        name: "Drop bits",
        value: MODE.DROP,
        desc: "Clears the damaged bits, which darkens the image.",
      },
      {
        name: "Freeze from previous",
        value: MODE.FREEZE,
        desc: "Keeps those bits from the last frame.",
      },
      { name: "Flip bits", value: MODE.FLIP, desc: "Inverts the damaged bits, for harsher color." },
    ],
    desc: "How corrupted bitplanes are applied",
  },
  targetBits: {
    type: RANGE,
    range: [1, 255],
    step: 1,
    default: 7,
    desc: "Bit mask for the lowest (1) through highest (128) planes. Turn off Per channel to target these exact bits.",
  },
  perChannel: {
    type: BOOL,
    default: true,
    desc: "Rotate the mask each burst and shift it differently for red, green and blue. Off uses the exact same selected bits on all channels.",
  },
  burstChance: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.12,
    desc: "Chance that a corruption burst starts on this frame",
  },
  burstLength: {
    type: RANGE,
    range: [1, 180],
    step: 1,
    default: 24,
    desc: "Burst duration in frames before recovery",
  },
  recoverRate: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.08,
    desc: "Extra chance to shorten the active burst each frame",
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
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette and quantization" },
};

export const defaults = {
  mode: optionTypes.mode.default,
  targetBits: optionTypes.targetBits.default,
  perChannel: optionTypes.perChannel.default,
  burstChance: optionTypes.burstChance.default,
  burstLength: optionTypes.burstLength.default,
  recoverRate: optionTypes.recoverRate.default,
  animSpeed: optionTypes.animSpeed.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

type BitplaneDropoutOptions = FilterOptionValues & {
  mode?: string;
  targetBits?: number;
  perChannel?: boolean;
  burstChance?: number;
  burstLength?: number;
  recoverRate?: number;
  animSpeed?: number;
  palette?: {
    options?: FilterOptionValues;
  } & Record<string, unknown>;
  _frameIndex?: number;
  _chainIndex?: number;
  _chainEntryId?: string;
  _isAnimating?: boolean;
  _prevOutput?: Uint8ClampedArray | null;
  _wasmAcceleration?: boolean;
};

export function bitplaneBurst(options: BitplaneDropoutOptions, trial = false) {
  const frameIndex = Number(options._frameIndex ?? 0);
  const targetBits = Number(options.targetBits ?? defaults.targetBits);
  const perChannel = Boolean(options.perChannel ?? defaults.perChannel);
  const burstChance = Number(options.burstChance ?? defaults.burstChance);
  const burstLength = Number(options.burstLength ?? defaults.burstLength);
  const recoverRate = Number(options.recoverRate ?? defaults.recoverRate);
  const rng = mulberry32(frameIndex * 3571 + 9001);

  const place = options._chainIndex ?? 0;
  const state = burstAt({ _chainIndex: place });
  const entry = options._chainEntryId;
  const same = state.entry === entry;
  if (same && trial && state.lastFrame === frameIndex)
    return { mask: state.active, commit: () => {} };
  let burst = same && state.burst ? { ...state.burst } : undefined;
  if (!burst || frameIndex === 0) {
    burst = { framesLeft: 0, mask: 0 };
  }

  // A still picture, or a paused video, has no other frame to wait for, so it always shows a burst.
  const still = !options._isAnimating && burstChance > 0;
  const starts = rng() < burstChance;
  if ((starts && burst.framesLeft <= 0) || still) {
    burst.framesLeft = Math.max(1, Math.round(burstLength));
    const rotate = Math.floor(rng() * 8);
    burst.mask = ((targetBits << rotate) | (targetBits >>> (8 - rotate))) & 0xff;
    if (burst.mask === 0) burst.mask = targetBits;
  }

  const burstActive = burst.framesLeft > 0;
  if (burstActive) {
    burst.framesLeft -= 1;
    if (rng() < recoverRate) burst.framesLeft = Math.max(0, burst.framesLeft - 1);
  }

  const baseMask = burstActive ? (perChannel ? burst.mask : targetBits) : 0;

  let mask = 0;
  if (baseMask !== 0) {
    const mr = perChannel ? ((baseMask << 1) | (baseMask >>> 7)) & 0xff : baseMask;
    const mb = perChannel ? ((baseMask >>> 1) | (baseMask << 7)) & 0xff : baseMask;
    // Whole pixels at a time. The mask is laid out in memory as a pixel is.
    [mask] = new Uint32Array(new Uint8Array([mr, baseMask, mb, 0]).buffer);
  }
  return {
    mask,
    commit: () => {
      if (!trial) Object.assign(state, { entry, burst, active: mask, lastFrame: frameIndex });
    },
  };
}
const bitplaneDropout = (input: any, options: BitplaneDropoutOptions = defaults) => {
  const mode = String(options.mode ?? defaults.mode);
  const palette = options.palette ?? defaults.palette;
  const prevOutput = options._prevOutput ?? null;

  const output = cloneCanvas(input, false);
  const inputCtx = input.getContext("2d");
  const outputCtx = output.getContext("2d");
  if (!inputCtx || !outputCtx) return input;

  const w = input.width;
  const h = input.height;
  const src = inputCtx.getImageData(0, 0, w, h).data;
  const outBuf = new Uint8ClampedArray(src.length);

  const { mask, commit } = bitplaneBurst(options);
  if (mask !== 0) {
    const pixels = new Uint32Array(src.buffer, src.byteOffset, w * h);
    if (mode === MODE.FLIP) {
      for (let i = 0; i < pixels.length; i += 1) pixels[i] ^= mask;
    } else if (mode !== MODE.DROP && prevOutput && prevOutput.length === src.length) {
      const last = new Uint32Array(prevOutput.buffer, prevOutput.byteOffset, w * h);
      for (let i = 0; i < pixels.length; i += 1) {
        pixels[i] = (pixels[i] & ~mask) | (last[i] & mask);
      }
    } else {
      for (let i = 0; i < pixels.length; i += 1) pixels[i] &= ~mask;
    }
  }
  applyPaletteToBuffer(src, outBuf, w, h, palette, options._wasmAcceleration !== false);

  outputCtx.putImageData(new ImageData(outBuf, w, h), 0, 0);
  commit();
  return output;
};

export default defineFilter({
  history: { prevOutput: true },
  name: "Bitplane Dropout",
  func: bitplaneDropout,
  optionTypes,
  options: defaults,
  defaults,
  description:
    "Corrupt specific RGB bitplanes in bursts so significance levels drop, freeze, or flip like real digital faults",
  temporal: true,
});
