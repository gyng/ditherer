import { ACTION, RANGE, ENUM, PALETTE } from "../constants/controlTypes";
import { nearest } from "../palettes/index";
import { defineFilter } from "./types";
import { applyPaletteToBuffer, paletteIsIdentity } from "../palettes/backend";
import { cloneCanvas } from "../utils/index";
import { transpose } from "../utils/transpose";

const DRIFT_DIR = { DOWN: "DOWN", UP: "UP", LEFT: "LEFT", RIGHT: "RIGHT" };

export const optionTypes = {
  strength: {
    type: RANGE,
    range: [0, 50],
    step: 1,
    default: 15,
    desc: "How much drift each dark pixel adds, in pixels. It builds up along a dark run.",
  },
  direction: {
    type: ENUM,
    options: [
      { name: "Down (gravity)", value: DRIFT_DIR.DOWN },
      { name: "Up (rise)", value: DRIFT_DIR.UP },
      { name: "Left", value: DRIFT_DIR.LEFT },
      { name: "Right", value: DRIFT_DIR.RIGHT },
    ],
    default: DRIFT_DIR.DOWN,
    desc: "Direction pixels drift toward",
  },
  threshold: {
    type: RANGE,
    range: [0, 255],
    step: 1,
    default: 128,
    desc: "Pixels darker than this build up drift. Brighter ones slow it down.",
  },
  animSpeed: {
    type: RANGE,
    rate: true,
    range: [1, 30],
    step: 1,
    default: 10,
    desc: "Preview animation frame rate",
  },
  animate: {
    type: ACTION,
    label: "Animate",
    toggle: true,
    desc: "Start or stop frame-varying pixel drift",
    action: (actions: any, inputCanvas: any, _filterFunc: any, options: any) => {
      if (actions.isAnimating()) {
        actions.stopAnimLoop();
      } else {
        actions.startAnimLoop(inputCanvas, options.animSpeed || 10);
      }
    },
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette and quantization" },
};

export const defaults = {
  strength: optionTypes.strength.default,
  direction: optionTypes.direction.default,
  threshold: optionTypes.threshold.default,
  animSpeed: optionTypes.animSpeed.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

// The state is in an array, as a plain number that a function keeps takes up memory each time it
// changes.
const mulberry32 = (seed: number) => {
  const state = Int32Array.of(seed);
  return () => {
    const s = (state[0] += 0x6d2b79f5);
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const pixelDrift = (input: any, options = defaults) => {
  const { strength, direction, threshold, palette } = options;
  const frameIndex = (options as { _frameIndex?: number })._frameIndex || 0;

  const output = cloneCanvas(input, false);
  const inputCtx = input.getContext("2d");
  const outputCtx = output.getContext("2d");
  if (!inputCtx || !outputCtx) return input;

  const { width, height } = input;
  const frame = inputCtx.getImageData(0, 0, width, height);
  const buf = frame.data;
  const source = new Uint32Array(buf.buffer, buf.byteOffset, width * height);

  const rng = mulberry32(frameIndex * 7919 + 31337);
  const isVertical = direction === DRIFT_DIR.DOWN || direction === DRIFT_DIR.UP;
  const isPositive = direction === DRIFT_DIR.DOWN || direction === DRIFT_DIR.RIGHT;

  // The pixels as they arrive, in the colors of the palette.
  let arriving = source;
  if (!paletteIsIdentity(palette)) {
    const mapped = new Uint8ClampedArray(buf.length);
    const usesWasm = (options as { _wasmAcceleration?: boolean })._wasmAcceleration !== false;
    applyPaletteToBuffer(buf, mapped, width, height, palette, usesWasm);
    arriving = new Uint32Array(mapped.buffer);
  }

  // Going down the columns of a picture is slow, so turn it and follow its rows.
  const len = isVertical ? height : width;
  const lines = isVertical ? width : height;
  const turned = (pixels: Uint32Array) =>
    isVertical ? transpose(pixels, new Uint32Array(pixels.length), width, height) : pixels;
  const pixels = turned(source);
  const moved = arriving === source ? pixels : turned(arriving);
  const result = pixels.slice();

  const [red, green, blue] = [0.2126, 0.7152, 0.0722].map((share) =>
    Float64Array.from({ length: 256 }, (_, value) => share * value),
  );
  const start = isPositive ? len - 1 : 0;
  const end = isPositive ? -1 : len;
  const step = isPositive ? -1 : 1;

  for (let line = 0; line < lines; line += 1) {
    const first = line * len;
    // Accumulate drift per column/row
    let drift = 0;
    for (let place = start; place !== end; place += step) {
      const pixel = pixels[first + place];
      const lum = red[pixel & 255] + green[(pixel >>> 8) & 255] + blue[(pixel >>> 16) & 255];

      // Darker pixels drift more (heavier)
      if (lum < threshold) {
        drift += (1 - lum / 255) * strength * (0.5 + rng() * 0.5);
      } else {
        drift *= 0.9; // Light pixels slow the drift
      }

      const driftPx = Math.round(drift);
      if (driftPx === 0) continue;
      const target = isPositive ? Math.min(len - 1, place + driftPx) : Math.max(0, place - driftPx);
      result[first + target] = moved[first + place];
    }
  }

  if (isVertical) transpose(result, source, height, width);
  else source.set(result);
  outputCtx.putImageData(frame, 0, 0);
  return output;
};

export default defineFilter({
  name: "Pixel Drift",
  func: pixelDrift,
  optionTypes,
  options: defaults,
  defaults,
  temporal: true,
  noGL: "How far a pixel drifts builds up from the ones before it, with chances drawn one after another, and later pixels cover earlier ones.",
});
