// Palette as a backend primitive.
//
// Historically each filter called `paletteGetColor(...)` inside its per-pixel
// inner loop — a JS function callback that blocked every ported filter from
// going full-WASM (or full-GL) because the shader/WASM kernel couldn't call
// back into JS per pixel. See the reverted rgbStripe WASM port for the
// concrete cost: ~0.8–0.95x at 1280×720 vs the JS baseline because the
// split/rejoin around the palette pass ate the gains.
//
// This module exposes palette quantization as batch primitives:
//
//   - `paletteIsIdentity(palette)` — shared helper, replaces the ad-hoc
//     `(opts?.levels ?? 256) >= 256 && !opts?.colors` sprinkled across filters.
//   - `buildNearestLUT(levels)` — 256-entry per-channel LUT for `nearest`.
//   - `applyPaletteToBuffer(input, output, w, h, palette, wasmAcceleration)`
//     — one tight pass over the buffer. Uses WASM `apply_channel_lut` when
//     the palette reduces to a per-channel LUT; falls back to a JS loop
//     over `palette.getColor` for color-distance palettes (User/Adaptive).
//   - `PALETTE_NEAREST_GLSL` — a GLSL snippet GL filters inline when they
//     want to quantize in the shader instead of post-pass.
//
// The intended usage pattern: filters stop calling `paletteGetColor` in
// their per-pixel loop and instead apply the palette ONCE at the right
// point in the pipeline (usually the end, sometimes between main and
// post-passes as in rgbStripe). That keeps the hot loop shader-/WASM-pure.

import {
  fillBufferPixel,
  paletteGetColor,
  resolvePaletteColorAlgorithm,
  rgba,
  wasmApplyChannelLut,
  wasmIsLoaded,
  wasmQuantizeBufferHsv,
  wasmQuantizeBufferLab,
  wasmQuantizeBufferOklab,
  wasmQuantizeBufferRgbApprox,
  wasmQuantizeBufferRgb,
  srgbBufToLinearFloat,
  linearFloatToSrgbBuf,
  linearPaletteGetColor,
} from "../utils/index";
import {
  HSV_NEAREST,
  LAB_NEAREST,
  OKLAB_NEAREST,
  RGB_APPROX,
  RGB_NEAREST,
} from "../constants/color";

import { renderColorsGL } from "./paletteGL";

// Bivariant hack on getColor so we accept specialized palette definitions
// (e.g., `nearest` with `{ levels: number }`) without callers needing to
// cast. Palettes in this codebase set various narrower options shapes.
type PaletteLike = {
  name?: string;
  options?: Record<string, unknown> & { levels?: number; colors?: unknown };
  getColor?: {
    bivarianceHack(color: number[], options?: unknown): number[];
  }["bivarianceHack"];
};

// Shared identity check — a palette with levels ≥ 256 and no custom color
// table is a no-op, so callers should skip the pass entirely.
export const paletteIsIdentity = (palette: PaletteLike | undefined): boolean => {
  if (!palette) return true;
  const opts = palette.options;
  if (!opts) return true;
  const hasColors = Array.isArray(opts.colors) && (opts.colors as unknown[]).length > 0;
  const levels = typeof opts.levels === "number" ? opts.levels : 256;
  return levels >= 256 && !hasColors;
};

// Per-channel quantization LUT for the `nearest` palette — levels ∈ [1, 256].
// Matches `palettes/nearest.ts` bit-exactly: round(round(c/step)*step).
export const buildNearestLUT = (levels: number): Uint8Array => {
  const lut = new Uint8Array(256);
  if (levels >= 256) {
    for (let i = 0; i < 256; i += 1) lut[i] = i;
    return lut;
  }
  const lv = Math.max(1, Math.min(256, Math.round(levels)));
  if (lv === 1) {
    // step=Infinity in JS; Math.round(0) * Infinity = NaN → 0. Match.
    for (let i = 0; i < 256; i += 1) lut[i] = 0;
    return lut;
  }
  const step = 255 / (lv - 1);
  for (let i = 0; i < 256; i += 1) {
    lut[i] = Math.round(Math.round(i / step) * step);
  }
  return lut;
};

// Apply a palette to an RGBA u8 buffer. `input` and `output` may be the
// same buffer — each output pixel depends only on the corresponding input
// pixel, so in-place is safe. When the palette is LUT-able and WASM is
// loaded, this goes through `apply_channel_lut` (single SIMD pass over
// the buffer). Otherwise we loop in JS — same cost as the old per-filter
// callback, just no longer nested inside each filter's hot path.
export const applyPaletteToBuffer = (
  input: Uint8ClampedArray | Uint8Array,
  output: Uint8ClampedArray | Uint8Array,
  _width: number,
  _height: number,
  palette: PaletteLike | undefined,
  wasmAcceleration = true,
): void => {
  if (!palette || paletteIsIdentity(palette)) {
    if (input !== output) (output as Uint8ClampedArray).set(input);
    return;
  }

  const opts = palette.options ?? {};
  const hasColors = Array.isArray(opts.colors) && (opts.colors as unknown[]).length > 0;
  const isNearest = palette.name === "nearest" && !hasColors;

  if (isNearest && wasmAcceleration && wasmIsLoaded()) {
    const levels = typeof opts.levels === "number" ? opts.levels : 256;
    const lut = buildNearestLUT(levels);
    wasmApplyChannelLut(input, output, lut, lut, lut);
    return;
  }

  // Custom-colour palettes with plain RGB distance: one WASM call for the whole
  // buffer. `quantize_buffer_rgb` already existed, bound and tested, and was
  // called from nowhere — every real palette (CGA, PICO-8, any User/Adaptive
  // one) fell through to the per-pixel JS loop below.
  //
  // Semantically identical, not approximately: the Rust scores
  // dr*dr + dg*dg + db*db and copies the source alpha through, which is exactly
  // what colorDistance(RGB_NEAREST) and the loop below do — neither weighs
  // alpha in the distance. Parity is asserted in
  // test/palettes/quantizeBufferParity.test.ts.
  //
  // Measured 1920x1080 with a 16-colour palette: 1348ms -> 83ms (16x). The win
  // is amortising the JS<->WASM boundary over the whole buffer rather than
  // paying it per pixel — per-pixel WASM is actually SLOWER than plain JS here
  // (see test/perf/colorDistanceBench.bench.ts).
  const algo =
    hasColors && wasmAcceleration && wasmIsLoaded() ? resolvePaletteColorAlgorithm(palette) : null;
  // Every colour-distance algorithm now has a whole-buffer Rust counterpart, so
  // nothing custom-palette falls to the per-pixel JS loop when WASM is up.
  const WHOLE_BUFFER: Record<
    string,
    (b: Uint8ClampedArray | Uint8Array, c: number[][]) => Uint8Array
  > = {
    [RGB_NEAREST]: wasmQuantizeBufferRgb,
    // Lab was the biggest win: the slowest path by far (5.9s vs 1.3s at
    // 1920x1080) precisely because it already used WASM — per pixel, paying
    // ~2M boundary crossings.
    [LAB_NEAREST]: wasmQuantizeBufferLab,
    [RGB_APPROX]: wasmQuantizeBufferRgbApprox,
    [HSV_NEAREST]: wasmQuantizeBufferHsv,
    [OKLAB_NEAREST]: wasmQuantizeBufferOklab,
  };
  const quantizer = algo ? WHOLE_BUFFER[algo] : undefined;
  if (quantizer) {
    const quantized = quantizer(input, opts.colors as number[][]);
    // May be an in-place call (input === output); set() handles both.
    (output as Uint8ClampedArray).set(quantized);
    return;
  }

  // JS fallback: color-distance palettes (User/Adaptive) and anything else.
  // Callers that hit this path don't pay *more* than they did with the old
  // per-pixel callback, they just pay it once outside their main loop.
  if (!palette.getColor) {
    if (input !== output) (output as Uint8ClampedArray).set(input);
    return;
  }
  const pOpts = palette.options as Record<string, unknown>;
  for (let i = 0; i < input.length; i += 4) {
    const col = paletteGetColor(
      palette as Parameters<typeof paletteGetColor>[0],
      rgba(input[i], input[i + 1], input[i + 2], input[i + 3]),
      pOpts,
      false,
    );
    fillBufferPixel(output, i, col[0], col[1], col[2], input[i + 3]);
  }
};

// Applies a palette to a rendered canvas. A list of colors is matched on the GPU, as
// reading the picture back takes longer than most filters. Without a GPU, and for
// plain levels, the buffer is read back and goes through `applyPaletteToBuffer`.
export const applyPalettePassToCanvas = (
  canvas: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  palette: PaletteLike | undefined,
  wasmAcceleration = true,
): HTMLCanvasElement | OffscreenCanvas | null => {
  if (!palette || paletteIsIdentity(palette)) return canvas;
  const colors = palette.options?.colors;
  if (wasmAcceleration && Array.isArray(colors) && colors.length > 0) {
    const algorithm = resolvePaletteColorAlgorithm(palette);
    const matched = algorithm
      ? renderColorsGL(canvas, width, height, colors as number[][], algorithm)
      : null;
    if (matched) return matched;
  }
  const ctx = canvas.getContext("2d", { willReadFrequently: true }) as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null;
  if (!ctx) return null;
  const pixels = ctx.getImageData(0, 0, width, height).data;
  applyPaletteToBuffer(pixels, pixels, width, height, palette, wasmAcceleration);
  ctx.putImageData(new ImageData(pixels, width, height), 0, 0);
  return canvas;
};

// Linear-light palette pass: reads canvas bytes as sRGB, linearises to
// float, applies the palette in linear space, then back to sRGB. Used by
// GL filter ports whose JS reference applied its palette in linear space
// (e.g., pixelate's `_linearize` mode).
export const applyLinearPalettePassToCanvas = (
  canvas: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  palette: PaletteLike | undefined,
): HTMLCanvasElement | OffscreenCanvas | null => {
  if (!palette || paletteIsIdentity(palette)) return canvas;
  const ctx = canvas.getContext("2d", { willReadFrequently: true }) as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null;
  if (!ctx) return null;
  const pixels = ctx.getImageData(0, 0, width, height).data;
  const floatBuf = srgbBufToLinearFloat(pixels);
  for (let i = 0; i < floatBuf.length; i += 4) {
    const pixel: [number, number, number, number] = [
      floatBuf[i],
      floatBuf[i + 1],
      floatBuf[i + 2],
      floatBuf[i + 3],
    ];
    const col = linearPaletteGetColor(
      palette as Parameters<typeof linearPaletteGetColor>[0],
      pixel,
      palette.options,
    );
    floatBuf[i] = col[0];
    floatBuf[i + 1] = col[1];
    floatBuf[i + 2] = col[2];
    // alpha preserved by linearPaletteGetColor via options
  }
  linearFloatToSrgbBuf(floatBuf, pixels);
  ctx.putImageData(new ImageData(pixels, width, height), 0, 0);
  return canvas;
};

// GLSL snippet: call `applyNearestLevels(v, levels)` per channel in a
// fragment shader to apply the `nearest` palette quantization. Matches JS
// semantics for levels ∈ [1, 255]; 256 is the identity and callers should
// skip the call entirely when `u_paletteLevels >= 256`.
export const PALETTE_NEAREST_GLSL = `
float applyNearestLevels(float v, int levels) {
  if (levels >= 2 && levels < 256) {
    float step_v = 255.0 / float(levels - 1);
    return floor(floor(v / step_v + 0.5) * step_v + 0.5);
  }
  return v;
}
vec3 applyNearestLevelsRGB(vec3 c, int levels) {
  return vec3(
    applyNearestLevels(c.r, levels),
    applyNearestLevels(c.g, levels),
    applyNearestLevels(c.b, levels)
  );
}
`;
