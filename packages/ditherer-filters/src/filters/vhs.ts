import { ACTION, BOOL, RANGE, PALETTE } from "../constants/controlTypes";
import { defineFilter, type FilterOptionValues } from "./types";
import { nearest } from "../palettes/index";
import { cloneCanvas, fillBufferPixel, getBufferIndex, logFilterBackend } from "../utils/index";
import {
  applyPalettePassToCanvas,
  applyPaletteToBuffer,
  paletteIsIdentity,
} from "../palettes/backend";
import { vhsGLAvailable, renderVHSGL } from "./vhsGL";

import convolve, { GAUSSIAN_3X3_WEAK, defaults as convolveDefaults } from "./convolve";

export const optionTypes = {
  tracking: {
    type: RANGE,
    range: [0, 30],
    step: 1,
    default: 3,
    desc: "Random horizontal row shift per scanline",
  },
  trackingSpread: {
    type: RANGE,
    range: [0, 2],
    step: 0.05,
    default: 0.5,
    desc: "How much row drift carries over to the next line",
  },
  flagging: {
    type: RANGE,
    range: [0, 40],
    step: 1,
    default: 8,
    desc: "Horizontal bending at the top of the frame",
  },
  flaggingHeight: {
    type: RANGE,
    range: [0, 60],
    step: 1,
    default: 15,
    desc: "Number of rows affected by top-edge flagging",
  },
  verticalJitter: {
    type: RANGE,
    range: [0, 20],
    step: 1,
    default: 1,
    desc: "Whole-frame vertical bounce per frame",
  },
  chromaDelay: {
    type: RANGE,
    range: [0, 10],
    step: 1,
    default: 3,
    desc: "How far the color lags behind to the right, in pixels",
  },
  headSwitching: {
    type: RANGE,
    range: [0, 50],
    step: 1,
    default: 12,
    desc: "Distortion band intensity near the bottom edge",
  },
  headSwitchingHeight: {
    type: RANGE,
    range: [0, 80],
    step: 1,
    default: 20,
    desc: "Height of the bottom-edge head switching band",
  },
  dropout: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.1,
    desc: "Probability of white signal-loss streaks per frame",
  },
  tapeNoise: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.15,
    desc: "Per-row brightness noise and static bar frequency",
  },
  ghosting: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.3,
    desc: "Short RF echo plus previous-frame bleed-through",
  },
  brightness: {
    type: RANGE,
    range: [-100, 100],
    step: 1,
    default: -15,
    desc: "Overall brightness offset applied after VHS processing",
  },
  saturation: {
    type: RANGE,
    range: [0, 2],
    step: 0.05,
    default: 1.1,
    desc: "Chroma saturation multiplier",
  },
  chromaBandwidth: {
    type: RANGE,
    range: [0, 16],
    step: 1,
    default: 4,
    desc: "How far color smears along a line. 4 is right for VHS, and 0 turns it off",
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
      if (actions.isAnimating()) {
        actions.stopAnimLoop();
      } else {
        actions.startAnimLoop(inputCanvas, options.animSpeed || 12);
      }
    },
    desc: "Keeps running the filter, so that it moves on a still image too",
  },
  blur: {
    type: BOOL,
    default: true,
    desc: "Apply asymmetric luma smear and extra chroma softness",
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette and quantization" },
};

export const defaults = {
  tracking: optionTypes.tracking.default,
  trackingSpread: optionTypes.trackingSpread.default,
  flagging: optionTypes.flagging.default,
  flaggingHeight: optionTypes.flaggingHeight.default,
  verticalJitter: optionTypes.verticalJitter.default,
  chromaDelay: optionTypes.chromaDelay.default,
  headSwitching: optionTypes.headSwitching.default,
  headSwitchingHeight: optionTypes.headSwitchingHeight.default,
  dropout: optionTypes.dropout.default,
  tapeNoise: optionTypes.tapeNoise.default,
  ghosting: optionTypes.ghosting.default,
  brightness: optionTypes.brightness.default,
  saturation: optionTypes.saturation.default,
  chromaBandwidth: optionTypes.chromaBandwidth.default,
  animSpeed: optionTypes.animSpeed.default,
  blur: optionTypes.blur.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

type VhsPalette = {
  options?: FilterOptionValues;
} & Record<string, unknown>;

type VhsOptions = FilterOptionValues & {
  tracking?: number;
  trackingSpread?: number;
  flagging?: number;
  flaggingHeight?: number;
  verticalJitter?: number;
  chromaDelay?: number;
  headSwitching?: number;
  headSwitchingHeight?: number;
  dropout?: number;
  tapeNoise?: number;
  ghosting?: number;
  brightness?: number;
  saturation?: number;
  chromaBandwidth?: number;
  animSpeed?: number;
  blur?: boolean;
  palette?: VhsPalette;
  _prevOutput?: Uint8ClampedArray | null;
  _frameIndex?: number;
  _webglAcceleration?: boolean;
  _wasmAcceleration?: boolean;
};

// Simple seeded pseudo-random for deterministic per-frame noise
const mulberry32 = (seed: number) => {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

export const stochasticEventCount = (expected: number, roll: number): number => {
  const base = Math.max(0, Math.floor(expected));
  return base + (roll < expected - base ? 1 : 0);
};

export const buildTrackingRowShift = (
  height: number,
  tracking: number,
  trackingSpread: number,
  frameIndex: number,
): Int32Array => {
  const profileDuration = 8;
  const phase = Math.max(0, frameIndex) / profileDuration;
  const profileIndex = Math.floor(phase);
  const rawBlend = phase - profileIndex;
  const blend = rawBlend * rawBlend * (3 - 2 * rawBlend);
  const rngA = mulberry32(profileIndex * 7919 + 31337);
  const rngB = mulberry32((profileIndex + 1) * 7919 + 31337);
  const rowShift = new Int32Array(height);
  let driftA = 0;
  let driftB = 0;

  for (let y = 0; y < height; y++) {
    driftA = (driftA + (rngA() - 0.5) * tracking * 2) * trackingSpread;
    driftB = (driftB + (rngB() - 0.5) * tracking * 2) * trackingSpread;
    rowShift[y] = Math.round(driftA * (1 - blend) + driftB * blend);
  }

  return rowShift;
};

export function vhsRows(W: number, H: number, options: VhsOptions) {
  const {
    tracking = defaults.tracking,
    trackingSpread = defaults.trackingSpread,
    flagging = defaults.flagging,
    flaggingHeight = defaults.flaggingHeight,
    verticalJitter = defaults.verticalJitter,
    chromaDelay = defaults.chromaDelay,
    headSwitching = defaults.headSwitching,
    headSwitchingHeight = defaults.headSwitchingHeight,
    dropout = defaults.dropout,
    tapeNoise = defaults.tapeNoise,
    ghosting = defaults.ghosting,
    brightness = defaults.brightness,
    saturation = defaults.saturation,
    chromaBandwidth = defaults.chromaBandwidth,
    blur: doBlur = defaults.blur,
    palette = defaults.palette,
  } = options;

  const prevOutput = options._prevOutput ?? null;
  const frameIndex = Number(options._frameIndex ?? 0);

  // Per-frame seeded random for consistent-looking noise within a frame.
  const rng = mulberry32(frameIndex * 7919 + 31337);

  // Vertical jitter — whole frame shifts up/down per frame
  const vJitter =
    verticalJitter > 0
      ? Math.round(Math.sin(frameIndex * 3.7 + Math.cos(frameIndex * 1.3)) * verticalJitter)
      : 0;

  // Pre-compute horizontal tracking jitter per row. Profiles crossfade over
  // eight frames so tracking crawls instead of popping to unrelated geometry.
  const rowShift = buildTrackingRowShift(H, tracking, trackingSpread, frameIndex);

  // Flagging — top rows bend/hook horizontally, worse at very top
  if (flagging > 0 && flaggingHeight > 0) {
    const flagWobble = Math.sin(frameIndex * 0.9) * 0.5 + 0.5;
    for (let y = 0; y < Math.min(flaggingHeight, H); y++) {
      const t = 1 - y / flaggingHeight; // 1 at top, 0 at bottom of flag zone
      rowShift[y] += Math.round(
        flagging * t * t * (1 + flagWobble * 0.5) * Math.sin(frameIndex * 2.1 + t * 3),
      );
    }
  }

  // Head-switching: strong distortion band near bottom of frame
  const hsStart = H - headSwitchingHeight;
  const hsRng = mulberry32(frameIndex * 1013 + 7);
  for (let y = hsStart; y < H; y++) {
    const intensity = (y - hsStart) / headSwitchingHeight;
    // The next head starts a little early or late, and the set pulls the lines straight again. So
    // all lines lean the same way, and only the noise on the switch differs between them.
    rowShift[y] += Math.round(headSwitching * intensity * intensity * (0.6 + hsRng() * 0.2));
  }

  // Dropout: random horizontal streaks of signal loss
  const dropouts: Array<{ y: number; x: number; w: number }> = [];
  if (dropout > 0) {
    const dropRng = mulberry32(frameIndex * 4391 + 17);
    const dropCount = stochasticEventCount(8 * dropout, dropRng());
    for (let d = 0; d < dropCount; d++) {
      dropouts.push({
        y: Math.floor(dropRng() * H),
        x: Math.floor(dropRng() * W),
        w: 20 + Math.floor(dropRng() * W * 0.4),
      });
    }
  }

  // The color lags behind the detail and sinks below it, always the same way. Only timing errors
  // make it tremble.
  const chromaOffX = -Math.round((1 + Math.sin(frameIndex * 0.73) * 0.15) * chromaDelay);
  const chromaOffY = -Math.round(chromaDelay * 0.3);
  // A width of 4 is the 320 kHz of VHS, whatever the size of the picture.
  const chromaRadius =
    chromaBandwidth > 0 ? Math.max(1, Math.min(32, Math.round((chromaBandwidth * W) / 211))) : 0;

  // Per-row tape noise (brightness variation)
  const rowNoise = new Float32Array(H);
  for (let y = 0; y < H; y++) {
    rowNoise[y] = 1 + (rng() - 0.5) * tapeNoise * 2;
  }

  // Occasional horizontal noise bars (2-4px tall bands of static)
  const noiseBars: Array<{ y: number; h: number }> = [];
  if (tapeNoise > 0) {
    const barCount = stochasticEventCount(4 * tapeNoise, rng());
    for (let b = 0; b < barCount; b++) {
      noiseBars.push({
        y: Math.floor(rng() * H),
        h: 2 + Math.floor(rng() * 3),
      });
    }
  }

  const staticBar = new Uint8Array(H);
  const dropoutPacked = new Float32Array(H);
  for (const bar of noiseBars) {
    for (let dy = 0; dy < bar.h; dy++) {
      const row = bar.y + dy;
      if (row >= 0 && row < H) staticBar[row] = 1;
    }
  }
  for (const drop of dropouts) {
    // One packed streak per scanline: integer = start + 1, fraction = width.
    // Multiple generated streaks on one row coalesce to the latest one.
    dropoutPacked[drop.y] = drop.x + 1 + drop.w / (W + 1);
  }
  return {
    palette,
    rng,
    dropouts,
    params: {
      rowShift,
      rowNoise,
      staticBar,
      dropoutPacked,
      vJitter,
      chromaOffX,
      chromaOffY,
      chromaBandwidth: chromaRadius,
      saturation,
      brightness,
      ghosting,
      tapeNoise,
      frameIndex,
      prevOutput,
      doBlur,
    },
  };
}

const vhs = (input: any, options: VhsOptions = defaults) => {
  const W = input.width;
  const H = input.height;
  const { palette, rng, dropouts, params } = vhsRows(W, H, options);
  const {
    rowShift,
    rowNoise,
    staticBar,
    vJitter,
    chromaOffX,
    chromaOffY,
    chromaBandwidth,
    saturation,
    brightness,
    ghosting,
    prevOutput,
    doBlur,
  } = params;
  // GL fast path — hand the pre-computed row state to the shader. Ghosting
  // needs the previous output; we pass it along as a texture and the
  // shader does the final blend. Palette is applied post-readout.
  if (options._webglAcceleration !== false && vhsGLAvailable()) {
    const rendered = renderVHSGL(input, W, H, params);
    if (rendered) {
      const identity = paletteIsIdentity(palette);
      const out = identity ? rendered : applyPalettePassToCanvas(rendered, W, H, palette);
      if (out) {
        logFilterBackend(
          "VHS emulation",
          "WebGL2",
          `chromaBW=${chromaBandwidth}${identity ? "" : "+palettePass"}`,
        );
        return out;
      }
    }
  }

  let output = cloneCanvas(input, false);
  const inputCtx = input.getContext("2d");
  const outputCtx = output.getContext("2d");
  if (!inputCtx || !outputCtx) return input;

  const buf = inputCtx.getImageData(0, 0, W, H).data;
  const outBuf = new Uint8ClampedArray(buf.length);

  for (let y = 0; y < H; y++) {
    const shift = rowShift[y];
    const noise = rowNoise[y];

    const inNoiseBar = staticBar[y] === 1;

    for (let x = 0; x < W; x++) {
      const i = getBufferIndex(x, y, W);

      if (inNoiseBar) {
        // Static noise — random RGB
        const n = Math.floor(rng() * 256);
        fillBufferPixel(outBuf, i, n, n, n, 255);
        continue;
      }

      // Check if this pixel is in a dropout streak
      let inDropout = false;
      for (const drop of dropouts) {
        if (y === drop.y && x >= drop.x && x < drop.x + drop.w) {
          inDropout = true;
          break;
        }
      }
      if (inDropout) {
        // Dropout — white snow streak with some noise
        const n = 180 + Math.floor(rng() * 75);
        fillBufferPixel(outBuf, i, n, n, n, 255);
        continue;
      }

      // Luma from tracking-shifted + vertically jittered position
      const srcY = Math.max(0, Math.min(H - 1, y + vJitter));
      const lumaX = Math.max(0, Math.min(W - 1, x + shift));
      const lumaI = getBufferIndex(lumaX, srcY, W);

      // Chroma from delayed/offset position, optionally low-pass filtered
      // horizontally (VHS has ~1/4 the chroma bandwidth of luma).
      const chromaY = Math.max(0, Math.min(H - 1, srcY + chromaOffY));

      // Extract luma from shifted position
      const luma = buf[lumaI] * 0.2126 + buf[lumaI + 1] * 0.7152 + buf[lumaI + 2] * 0.0722;

      let cR = 0,
        cG = 0,
        cB = 0,
        chromaCount = 0;
      for (let k = -chromaBandwidth; k <= chromaBandwidth; k++) {
        const cx = Math.max(0, Math.min(W - 1, x + shift + chromaOffX + k));
        const ci = getBufferIndex(cx, chromaY, W);
        const chromaLum = buf[ci] * 0.2126 + buf[ci + 1] * 0.7152 + buf[ci + 2] * 0.0722;
        cR += buf[ci] - chromaLum;
        cG += buf[ci + 1] - chromaLum;
        cB += buf[ci + 2] - chromaLum;
        chromaCount++;
      }
      cR /= chromaCount;
      cG /= chromaCount;
      cB /= chromaCount;

      // Recombine luma + chroma with reduced saturation and brightness adjust
      let r = (luma + cR * saturation + brightness) * noise;
      let g = (luma + cG * saturation + brightness) * noise;
      let b = (luma + cB * saturation + brightness) * noise;

      r = Math.max(0, Math.min(255, r));
      g = Math.max(0, Math.min(255, g));
      b = Math.max(0, Math.min(255, b));

      fillBufferPixel(outBuf, i, r, g, b, buf[lumaI + 3]);
    }
  }

  // Ghosting: blend with previous frame (tape head smear)
  if (ghosting > 0 && prevOutput && prevOutput.length === outBuf.length) {
    const keep = ghosting;
    const fresh = 1 - keep;
    for (let j = 0; j < outBuf.length; j += 4) {
      outBuf[j] = Math.min(255, outBuf[j] * fresh + prevOutput[j] * keep);
      outBuf[j + 1] = Math.min(255, outBuf[j + 1] * fresh + prevOutput[j + 1] * keep);
      outBuf[j + 2] = Math.min(255, outBuf[j + 2] * fresh + prevOutput[j + 2] * keep);
    }
  }

  outputCtx.putImageData(new ImageData(outBuf, W, H), 0, 0);

  if (doBlur) {
    const maybeBlurred = convolve.func(output, {
      ...convolveDefaults,
      kernel: GAUSSIAN_3X3_WEAK,
      _webglAcceleration: options._webglAcceleration !== false,
    });
    // Duck-type check — HTMLCanvasElement is undefined in Worker scope,
    // so `instanceof HTMLCanvasElement` would ReferenceError there.
    if (
      maybeBlurred &&
      typeof (maybeBlurred as { getContext?: unknown }).getContext === "function"
    ) {
      output = maybeBlurred as HTMLCanvasElement;
    }
  }

  if (paletteIsIdentity(palette)) return output;
  const ctx = output.getContext("2d");
  if (!ctx) return output;
  const image = ctx.getImageData(0, 0, W, H);
  applyPaletteToBuffer(image.data, image.data, W, H, palette, options._wasmAcceleration !== false);
  ctx.putImageData(image, 0, 0);
  return output;
};

export default defineFilter({
  history: { prevOutput: true },
  name: "VHS emulation",
  func: vhs,
  options: defaults,
  optionTypes,
  defaults,
  temporal: true,
});
