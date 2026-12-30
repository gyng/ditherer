import { sourcePixels } from "../utils/sourcePixels";
import { hilbertOrder } from "../utils/hilbertOrder";
import { matchInk } from "../utils/matchInk";
import { PALETTE, RANGE } from "../constants/controlTypes";
import { defineFilter, type FilterOptionValues } from "./types";
import { nearest, user, type PaletteDefinition } from "../palettes/index";
import { nearestByte } from "../palettes/nearest";
import {
  cloneCanvas,
  colorAlgorithmToWasmMode,
  linearFloatToSrgb,
  logFilterBackend,
  logFilterWasmStatus,
  resolvePaletteColorAlgorithm,
  srgbToLinearF,
  WASM_PALETTE_MODE,
  wasmIsLoaded,
  wasmRiemersmaDither,
} from "../utils/index";

export const optionTypes = {
  memoryLength: {
    type: RANGE,
    range: [4, 96],
    step: 1,
    default: 32,
    desc: "Number of recent quantization errors carried along the Hilbert curve",
  },
  falloffRatio: {
    type: RANGE,
    range: [0.01, 0.5],
    step: 0.01,
    default: 0.125,
    desc: "Oldest error weight relative to the newest error",
  },
  errorStrength: {
    type: RANGE,
    range: [0, 2],
    step: 0.05,
    default: 1,
    desc: "How strongly recent errors influence the next pixel",
  },
  palette: { type: PALETTE, default: nearest, desc: "The colors to dither with" },
};

export const defaults = {
  memoryLength: optionTypes.memoryLength.default,
  falloffRatio: optionTypes.falloffRatio.default,
  errorStrength: optionTypes.errorStrength.default,
  palette: { ...optionTypes.palette.default, options: { levels: 2 } },
};

type RiemersmaOptions = FilterOptionValues &
  Omit<typeof defaults, "palette"> & {
    palette: PaletteDefinition;
    _linearize?: boolean;
    _wasmAcceleration?: boolean;
  };

// Each pixel is read exactly once. Store the chosen ink in place, leaving
// alpha alone. Only the bounded queue of signed errors feeds later pixels.
function scan(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  memory: number,
  falloff: number,
  strength: number,
  linear: boolean,
  steps: number,
  pick?: (rgb: number[]) => number[],
) {
  const f = Math.fround;
  const ratio = f(Math.max(0.0001, Math.min(1, falloff)));
  const weights = new Float32Array(memory);
  let total = 0;
  for (let age = 0; age < memory; age++) {
    weights[age] = ratio ** f(age / Math.max(1, memory - 1));
    total = f(total + weights[age]);
  }
  for (let i = 0; i < memory; i++) weights[i] /= total;
  const gain = f(strength);
  const max = linear ? 1 : 255;
  const binary = !pick && steps === 1;
  const threshold = linear ? f(srgbToLinearF(127.5)) : 127.5;
  const values = Float32Array.from({ length: 256 }, (_, i) => (linear ? srgbToLinearF(i) : i));
  const errors = new Float32Array(memory * 3);
  const wanted = new Float32Array(3);
  const query = [0, 0, 0, 255];
  let newest = 0;
  for (const pixel of hilbertOrder(width, height)) {
    const at = pixel * 4;
    // Sum from newest to oldest at the same precision as the WASM scan.
    // A rounded tie can otherwise change the rest of the curve.
    let r = 0,
      g = 0,
      b = 0,
      slot = newest;
    for (let age = 0; age < memory; age++) {
      const weight = weights[age];
      r = f(r + f(errors[slot++] * weight));
      g = f(g + f(errors[slot++] * weight));
      b = f(b + f(errors[slot++] * weight));
      if (slot === errors.length) slot = 0;
    }
    wanted[0] = values[pixels[at]] + f(gain * r);
    wanted[1] = values[pixels[at + 1]] + f(gain * g);
    wanted[2] = values[pixels[at + 2]] + f(gain * b);
    for (let c = 0; c < 3; c++) {
      const v = Math.max(0, Math.min(max, wanted[c]));
      wanted[c] = v;
      query[c] = binary ? (v >= threshold ? 255 : 0) : linear ? linearFloatToSrgb(v) : v;
    }
    query[3] = pixels[at + 3];
    const ink = pick?.(query);
    newest = (newest || errors.length) - 3;
    for (let c = 0; c < 3; c++) {
      pixels[at + c] = ink ? ink[c] : binary ? query[c] : nearestByte(query[c], steps);
      errors[newest + c] = wanted[c] - values[pixels[at + c]];
    }
  }
}

const riemersma = (
  input: HTMLCanvasElement | OffscreenCanvas,
  options: RiemersmaOptions = defaults,
) => {
  const palette = options.palette ?? defaults.palette;
  const paletteOptions = palette.options as
    | { levels?: number; colors?: number[][]; colorDistanceAlgorithm?: string }
    | undefined;
  const paletteColors = paletteOptions?.colors;
  const paletteAlgorithm = resolvePaletteColorAlgorithm(palette) ?? undefined;
  const custom =
    typeof palette.getColor === "function" &&
    palette.getColor !== user.getColor &&
    palette.getColor !== nearest.getColor;
  const paletteMode = custom
    ? null
    : paletteColors
      ? colorAlgorithmToWasmMode(paletteAlgorithm)
      : WASM_PALETTE_MODE.LEVELS;

  const output = cloneCanvas(input, false);
  const outputCtx = output.getContext("2d");
  const buf = sourcePixels(input, output);
  if (!buf || !outputCtx) return input;

  const { width, height } = input;
  const memoryLength = Number.isFinite(options.memoryLength)
    ? Math.min(optionTypes.memoryLength.range[1], Math.max(1, Math.round(options.memoryLength)))
    : defaults.memoryLength;
  const errorStrength = Number.isFinite(options.errorStrength)
    ? options.errorStrength
    : defaults.errorStrength;
  const falloffRatio = Number.isFinite(options.falloffRatio)
    ? options.falloffRatio
    : defaults.falloffRatio;
  const linearize = options._linearize === true;
  const levels = paletteOptions?.levels ?? 2;
  if (options._wasmAcceleration !== false && wasmIsLoaded() && paletteMode !== null) {
    wasmRiemersmaDither(
      buf,
      buf,
      width,
      height,
      memoryLength,
      falloffRatio,
      errorStrength,
      linearize,
      paletteMode,
      levels,
      paletteColors ?? null,
    );
    logFilterBackend(
      "Riemersma",
      "WASM",
      `hilbert memory=${memoryLength} falloff=${falloffRatio}${linearize ? " linear" : ""}`,
    );
  } else {
    if (custom || paletteColors?.length !== 0) {
      const pick = custom
        ? (rgb: number[]) => palette.getColor(rgb, palette.options)
        : paletteColors
          ? matchInk(paletteColors, paletteMode === null ? undefined : paletteAlgorithm)
          : undefined;
      scan(
        buf,
        width,
        height,
        memoryLength,
        falloffRatio,
        errorStrength,
        linearize,
        Math.max(1, Math.min(256, Math.trunc(levels))) - 1,
        pick,
      );
    }
    logFilterWasmStatus(
      "Riemersma",
      false,
      options._wasmAcceleration === false
        ? "_wasmAcceleration off"
        : paletteMode === null
          ? "unsupported palette algorithm"
          : "WASM not loaded",
    );
  }
  outputCtx.putImageData(new ImageData(buf, width, height), 0, 0);
  return output;
};

export default defineFilter<RiemersmaOptions>({
  name: "Riemersma",
  func: riemersma,
  optionTypes,
  options: defaults,
  defaults,
  description: "Hilbert-curve error diffusion with rolling exponential error memory",
  noGL: "Riemersma diffusion depends on prior pixels along a Hilbert traversal; fragment shaders cannot express that serial state.",
});
