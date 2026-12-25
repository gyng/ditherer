import { ACTION, RANGE, PALETTE } from "../constants/controlTypes";
import { nearest } from "../palettes/index";
import { applyPaletteToBuffer } from "../palettes/backend";
import { cloneCanvas } from "../utils/index";
import { computeLuminance } from "../utils/edges";
import { defineFilter } from "./types";

export const optionTypes = {
  spread: {
    type: RANGE,
    range: [0, 50],
    step: 1,
    default: 15,
    desc: "Max random scatter distance in pixels",
  },
  threshold: {
    type: RANGE,
    range: [0, 200],
    step: 1,
    default: 50,
    desc: "Edge strength required to trigger scatter",
  },
  density: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.7,
    desc: "Fraction of edge pixels that scatter",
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
    desc: "Start or stop frame-varying edge-pixel scattering",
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
  spread: optionTypes.spread.default,
  threshold: optionTypes.threshold.default,
  density: optionTypes.density.default,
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

const pixelScatter = (input: any, options = defaults) => {
  const { spread, threshold, density, palette } = options;
  const frameIndex = (options as { _frameIndex?: number })._frameIndex || 0;
  const output = cloneCanvas(input, false);
  const inputCtx = input.getContext("2d");
  const outputCtx = output.getContext("2d");
  if (!inputCtx || !outputCtx) return input;

  const W = input.width,
    H = input.height;
  const frame = inputCtx.getImageData(0, 0, W, H);
  const buf = frame.data;
  const result = new Uint32Array(buf.buffer, buf.byteOffset, W * H);
  const rng = mulberry32(frameIndex * 7919 + 31337);
  const lum = computeLuminance(buf, W, H);

  // The pixels as they land, in the colors of the palette.
  const landing = new Uint8ClampedArray(buf.length);
  const usesWasm = (options as { _wasmAcceleration?: boolean })._wasmAcceleration !== false;
  applyPaletteToBuffer(buf, landing, W, H, palette, usesWasm);
  const landingPixels = new Uint32Array(landing.buffer);

  const squareThreshold = threshold * threshold;

  // Scatter pixels near edges outward
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const pi = y * W + x;
      // The Sobel gradient. Only where it is strong enough does its direction matter.
      const topLeft = lum[pi - W - 1];
      const topRight = lum[pi - W + 1];
      const bottomLeft = lum[pi + W - 1];
      const bottomRight = lum[pi + W + 1];
      const gx = topRight - topLeft + 2 * (lum[pi + 1] - lum[pi - 1]) + bottomRight - bottomLeft;
      const gy = bottomLeft - topLeft + 2 * (lum[pi + W] - lum[pi - W]) + bottomRight - topRight;
      const square = gx * gx + gy * gy;
      if (square < squareThreshold) continue;
      const edge = Math.sqrt(square);
      if (rng() > density) continue;

      // Scatter direction: away from edge (along gradient)
      const dist = spread * (edge / 255) * (0.5 + rng() * 0.5);
      if (edge === 0) {
        result[pi] = landingPixels[pi];
        continue;
      }
      const dx = Math.round((gx / edge) * dist);
      const dy = Math.round((gy / edge) * dist);
      const destX = Math.max(0, Math.min(W - 1, x + dx));
      const destY = Math.max(0, Math.min(H - 1, y + dy));
      result[destY * W + destX] = landingPixels[pi];
    }
  }

  outputCtx.putImageData(frame, 0, 0);
  return output;
};

export default defineFilter({
  name: "Pixel Scatter",
  func: pixelScatter,
  optionTypes,
  options: defaults,
  defaults,
  temporal: true,
  noGL: "Pixels land on others in turn, and the last one stays. A shader would have to look for the last of all the pixels around that could land on each one.",
});
