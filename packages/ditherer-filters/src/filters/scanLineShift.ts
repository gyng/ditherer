import { ACTION, RANGE, BOOL, PALETTE } from "../constants/controlTypes";
import { nearest } from "../palettes/index";
import { defineFilter } from "./types";
import {
  cloneCanvas,
  fillBufferPixel,
  getBufferIndex,
  rgba,
  paletteGetColor,
  logFilterBackend,
} from "../utils/index";
import { applyPalettePassToCanvas } from "../palettes/backend";
import { scanLineShiftGLAvailable, renderScanLineShiftGL } from "./scanLineShiftGL";

export const optionTypes = {
  maxShift: {
    type: RANGE,
    range: [0, 200],
    step: 1,
    default: 30,
    desc: "Maximum horizontal shift in pixels",
  },
  blockHeight: {
    type: RANGE,
    range: [1, 50],
    step: 1,
    default: 4,
    desc: "Height of each shifted block",
  },
  chance: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.3,
    desc: "Probability of shifting each block",
  },
  colorShift: { type: BOOL, default: true, desc: "Shift the red channel by its own amount" },
  wrap: { type: BOOL, default: true, desc: "Wrap shifted pixels around edges" },
  animSpeed: {
    type: RANGE,
    rate: true,
    range: [1, 30],
    step: 1,
    default: 8,
    desc: "Preview animation frame rate",
  },
  animate: {
    type: ACTION,
    label: "Animate",
    toggle: true,
    desc: "Shift other blocks on every frame",
    action: (actions: any, inputCanvas: any, _filterFunc: any, options: any) => {
      if (actions.isAnimating()) {
        actions.stopAnimLoop();
      } else {
        actions.startAnimLoop(inputCanvas, options.animSpeed || 8);
      }
    },
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette and quantization" },
};

export const defaults = {
  maxShift: optionTypes.maxShift.default,
  blockHeight: optionTypes.blockHeight.default,
  chance: optionTypes.chance.default,
  colorShift: optionTypes.colorShift.default,
  wrap: optionTypes.wrap.default,
  animSpeed: optionTypes.animSpeed.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

const mulberry32 = (seed: number) => {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

// Evaluate the same seeded draw once per band on every renderer. Shader
// sin hashes used to vary with the GPU and change where the picture tore.
export function scanOffsets(
  height: number,
  options: { maxShift: number; blockHeight: number; chance: number; colorShift: boolean },
  frameIndex: number,
) {
  const blockHeight = Math.max(1, Math.round(options.blockHeight) || 1);
  const maxShift = Math.max(0, Math.round(options.maxShift) || 0);
  const rng = mulberry32(frameIndex * 7919 + 31337);
  const offsets = new Int32Array(4 * Math.ceil(height / blockHeight));
  for (let i = 0; i < offsets.length; i += 4) {
    if (rng() >= options.chance) continue;
    offsets[i] = Math.round((rng() * 2 - 1) * maxShift);
    if (options.colorShift) offsets[i + 1] = Math.round((rng() * 2 - 1) * Math.min(maxShift, 10));
  }
  return { blockHeight, offsets };
}

const scanLineShift = (input: any, options = defaults) => {
  const { maxShift, chance, colorShift, wrap, palette } = options;
  const frameIndex = (options as { _frameIndex?: number })._frameIndex || 0;
  const W = input.width;
  const H = input.height;
  const { blockHeight, offsets } = scanOffsets(H, options, frameIndex);

  if (
    scanLineShiftGLAvailable() &&
    (options as { _webglAcceleration?: boolean })._webglAcceleration !== false
  ) {
    const isNearest = (palette as { name?: string }).name === "nearest";
    const levels = isNearest
      ? ((palette as { options?: { levels?: number } }).options?.levels ?? 256)
      : 256;
    const rendered = renderScanLineShiftGL(input, W, H, blockHeight, offsets, wrap, levels);
    if (rendered) {
      const out = isNearest ? rendered : applyPalettePassToCanvas(rendered, W, H, palette);
      if (out) {
        logFilterBackend(
          "Scan Line Shift",
          "WebGL2",
          `block=${blockHeight} max=${maxShift} chance=${chance}${isNearest ? "" : "+palettePass"}`,
        );
        return out;
      }
    }
  }

  const output = cloneCanvas(input, false);
  const inputCtx = input.getContext("2d");
  const outputCtx = output.getContext("2d");
  if (!inputCtx || !outputCtx) return input;

  const buf = inputCtx.getImageData(0, 0, W, H).data;
  const outBuf = new Uint8ClampedArray(buf.length);

  for (let blockY = 0, i = 0; blockY < H; blockY += blockHeight, i += 4) {
    const shift = offsets[i];
    const rShift = offsets[i + 1];
    for (let dy = 0; dy < blockHeight && blockY + dy < H; dy++) {
      const y = blockY + dy;
      for (let x = 0; x < W; x++) {
        const dstIdx = getBufferIndex(x, y, W);

        let srcX = x - shift;
        let srcXR = x - shift - rShift;

        if (wrap) {
          srcX = ((srcX % W) + W) % W;
          srcXR = ((srcXR % W) + W) % W;
        } else if (srcX < 0 || srcX >= W) {
          fillBufferPixel(outBuf, dstIdx, 0, 0, 0, 255);
          continue;
        }

        const srcIdx = getBufferIndex(srcX, y, W);
        let r = buf[srcIdx];

        if (colorShift && rShift !== 0 && srcXR >= 0 && srcXR < W) {
          r = buf[getBufferIndex(srcXR, y, W)];
        }

        const g = buf[srcIdx + 1];
        const b = buf[srcIdx + 2];
        const a = buf[srcIdx + 3];

        const color = paletteGetColor(palette, rgba(r, g, b, a), palette.options, false);
        fillBufferPixel(outBuf, dstIdx, color[0], color[1], color[2], a);
      }
    }
  }

  outputCtx.putImageData(new ImageData(outBuf, W, H), 0, 0);
  return output;
};

export default defineFilter({
  name: "Scan Line Shift",
  func: scanLineShift,
  optionTypes,
  options: defaults,
  defaults,
  temporal: true,
});
