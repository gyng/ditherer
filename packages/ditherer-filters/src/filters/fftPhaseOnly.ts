import { RANGE, PALETTE } from "../constants/controlTypes";
import { nearest } from "../palettes/index";
import { defineFilter } from "./types";
import { cloneCanvas, logFilterBackend, logFilterWasmStatus } from "../utils/index";
import { applyPalettePassToCanvas, paletteIsIdentity } from "../palettes/backend";
import {
  drawPass,
  ensureTexture,
  getGLCtx,
  getQuadVAO,
  glAvailable,
  linkProgram,
  readoutToCanvas,
  resizeGLCanvas,
  uploadSourceTexture,
  type Program,
} from "../gl/index";
import {
  ensureFloatTex,
  fft2dAvailable,
  finaliseIFFT,
  forwardFFT2DToStage,
  inverseFFT2D,
} from "../gl/fft2d";

// The "phase only" reconstruction: give each nonzero bin a common
// magnitude and keep its phase. Classic Oppenheim demo — turns out most of
// the image's *structure* lives in the phase, so the inverse looks like
// a harsh, flattened version of the original with strong edges and no
// smooth tonal areas. DC is preserved so we don't black-out the image.

const PHASE_ONLY_FS = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_input;
uniform vec2  u_padRes;
uniform float u_gain;
uniform float u_amount;     // 0 = passthrough, 1 = pure phase-only

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec2 c = texelFetch(u_input, p, 0).rg;
  float mag = length(c);
  // An empty bin has no phase. Leave cancellation noise alone instead
  // of amplifying it to full contrast. Scale both the noise floor and
  // the target magnitude to the same unitary FFT normalization.
  float scale = sqrt(u_padRes.x * u_padRes.y);
  if (any(notEqual(p, ivec2(0))) && mag > 1e-6 * scale) {
    float flatMag = u_gain * 0.01 * scale;
    c *= mix(1.0, flatMag / mag, u_amount);
  }
  fragColor = vec4(c, 0.0, 1.0);
}
`;

export const optionTypes = {
  amount: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 1,
    desc: "Blend between original magnitudes (0) and uniform magnitude (1)",
  },
  gain: {
    type: RANGE,
    range: [0.1, 50],
    step: 0.1,
    default: 10,
    desc: "Contrast of the result, set by the magnitude given to each detected frequency",
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette and quantization" },
};

export const defaults = {
  amount: optionTypes.amount.default,
  gain: optionTypes.gain.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

type Cache = { phaseOnly: Program };
let _cache: Cache | null = null;
const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    phaseOnly: linkProgram(gl, PHASE_ONLY_FS, [
      "u_input",
      "u_padRes",
      "u_gain",
      "u_amount",
    ] as const),
  };
  return _cache;
};

const fftPhaseOnly = (input: any, options = defaults) => {
  const { amount, gain, palette } = options;
  const W = input.width;
  const H = input.height;

  if (
    glAvailable() &&
    fft2dAvailable() &&
    (options as { _webglAcceleration?: boolean })._webglAcceleration !== false
  ) {
    const ctx = getGLCtx();
    if (ctx) {
      const { gl, canvas } = ctx;
      const cache = initCache(gl);
      const vao = getQuadVAO(gl);
      resizeGLCanvas(canvas, W, H);
      const sourceTex = ensureTexture(gl, "fftPhaseOnly:source", W, H);
      uploadSourceTexture(gl, sourceTex, input);
      // Run every radix-2 butterfly. Equal samples cancel exactly before
      // normalization, including on GPUs with low-precision trig functions.
      const fwd = forwardFFT2DToStage(gl, sourceTex, W, H, Infinity);
      if (fwd) {
        const modified = ensureFloatTex(
          gl,
          "fftPhaseOnly:modified",
          fwd.paddedW,
          fwd.paddedH,
          "rg32f",
        );
        if (modified) {
          drawPass(
            gl,
            modified,
            fwd.paddedW,
            fwd.paddedH,
            cache.phaseOnly,
            () => {
              gl.activeTexture(gl.TEXTURE0);
              gl.bindTexture(gl.TEXTURE_2D, fwd.tex);
              gl.uniform1i(cache.phaseOnly.uniforms.u_input, 0);
              gl.uniform2f(cache.phaseOnly.uniforms.u_padRes, fwd.paddedW, fwd.paddedH);
              gl.uniform1f(cache.phaseOnly.uniforms.u_gain, gain);
              gl.uniform1f(cache.phaseOnly.uniforms.u_amount, amount);
            },
            vao,
          );
          const inv = inverseFFT2D(gl, modified, fwd.paddedW, fwd.paddedH, W, H);
          if (inv) {
            finaliseIFFT(gl, inv, sourceTex, W, H, fwd.paddedW, fwd.paddedH, W, H);
            const rendered = readoutToCanvas(canvas, W, H);
            if (rendered) {
              const identity = paletteIsIdentity(palette);
              const out = identity ? rendered : applyPalettePassToCanvas(rendered, W, H, palette);
              if (out) {
                logFilterBackend(
                  "FFT Phase Only",
                  "WebGL2",
                  `amount=${amount} gain=${gain}${identity ? "" : "+palettePass"}`,
                );
                return out;
              }
            }
          }
        }
      }
    }
  }
  logFilterWasmStatus("FFT Phase Only", false, "needs WebGL2 + EXT_color_buffer_float");
  return cloneCanvas(input, true);
};

export default defineFilter({
  name: "FFT Phase Only",
  func: fftPhaseOnly,
  optionTypes,
  options: defaults,
  defaults,
  description:
    "Keep the FFT phase, replace all magnitudes with a constant — classic demo that phase carries most of the image's structure",
  noWASM: "Needs GPU 2D FFT.",
});
