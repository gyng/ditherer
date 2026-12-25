import { RANGE, ACTION, PALETTE } from "../constants/controlTypes";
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
  forwardFFT2D,
  inverseFFT2D,
} from "../gl/fft2d";

// Replace each frequency bin's phase with a pseudo-random angle (seeded so
// per-frame animation works). Magnitude is preserved, so the image keeps
// its frequency signature but geometry scrambles into textural noise.

const SCRAMBLE_FS = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_input;
uniform vec2  u_padRes;
uniform float u_amount;     // 0 = keep phase, 1 = fully random
uniform uint  u_seed;

uint pcg(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec2 c = texelFetch(u_input, p, 0).rg;
  // Bins k and -k of a real picture are conjugate, so they turn by opposite
  // angles. Otherwise half of the result is imaginary and lost. DC is its own
  // partner and stays, which keeps the brightness.
  ivec2 res = ivec2(u_padRes);
  ivec2 partner = (res - p) % res;
  int id = p.y * res.x + p.x;
  int partnerId = partner.y * res.x + partner.x;
  float side = sign(float(id - partnerId));
  float rand = float(pcg(uint(min(id, partnerId)) ^ pcg(u_seed)) >> 8u) / 16777216.0;
  float angle = side * (rand * 2.0 - 1.0) * 3.14159265 * u_amount;
  vec2 turn = vec2(cos(angle), sin(angle));
  fragColor = vec4(c.x * turn.x - c.y * turn.y, c.x * turn.y + c.y * turn.x, 0.0, 1.0);
}
`;

export const optionTypes = {
  amount: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 1,
    desc: "Phase randomisation strength (0 = passthrough, 1 = full scramble)",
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
    desc: "Start or stop frame-varying randomization of the frequency phases",
    action: (actions: any, inputCanvas: any, _f: any, options: any) => {
      if (actions.isAnimating()) actions.stopAnimLoop();
      else actions.startAnimLoop(inputCanvas, options.animSpeed || 10);
    },
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette and quantization" },
};

export const defaults = {
  amount: optionTypes.amount.default,
  animSpeed: optionTypes.animSpeed.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

type Cache = { scramble: Program };
let _cache: Cache | null = null;
const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    scramble: linkProgram(gl, SCRAMBLE_FS, ["u_input", "u_padRes", "u_amount", "u_seed"] as const),
  };
  return _cache;
};

const fftPhaseScramble = (input: any, options = defaults) => {
  const { amount, palette } = options;
  const frameIndex = (options as { _frameIndex?: number })._frameIndex || 0;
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
      const sourceTex = ensureTexture(gl, "fftPhaseScramble:source", W, H);
      uploadSourceTexture(gl, sourceTex, input);

      const fwd = forwardFFT2D(gl, sourceTex, W, H);
      if (fwd) {
        const scrambled = ensureFloatTex(
          gl,
          "fftPhaseScramble:masked",
          fwd.paddedW,
          fwd.paddedH,
          "rg32f",
        );
        if (scrambled) {
          drawPass(
            gl,
            scrambled,
            fwd.paddedW,
            fwd.paddedH,
            cache.scramble,
            () => {
              gl.activeTexture(gl.TEXTURE0);
              gl.bindTexture(gl.TEXTURE_2D, fwd.tex);
              gl.uniform1i(cache.scramble.uniforms.u_input, 0);
              gl.uniform2f(cache.scramble.uniforms.u_padRes, fwd.paddedW, fwd.paddedH);
              gl.uniform1f(cache.scramble.uniforms.u_amount, amount);
              gl.uniform1ui(cache.scramble.uniforms.u_seed, frameIndex);
            },
            vao,
          );

          const inv = inverseFFT2D(gl, scrambled, fwd.paddedW, fwd.paddedH, W, H);
          if (inv) {
            finaliseIFFT(gl, inv, sourceTex, W, H, fwd.paddedW, fwd.paddedH, W, H);
            const rendered = readoutToCanvas(canvas, W, H);
            if (rendered) {
              const identity = paletteIsIdentity(palette);
              const out = identity ? rendered : applyPalettePassToCanvas(rendered, W, H, palette);
              if (out) {
                logFilterBackend(
                  "FFT Phase Scramble",
                  "WebGL2",
                  `amount=${amount}${identity ? "" : "+palettePass"}`,
                );
                return out;
              }
            }
          }
        }
      }
    }
  }

  logFilterWasmStatus("FFT Phase Scramble", false, "needs WebGL2 + EXT_color_buffer_float");
  return cloneCanvas(input, true);
};

export default defineFilter({
  name: "FFT Phase Scramble",
  func: fftPhaseScramble,
  optionTypes,
  options: defaults,
  defaults,
  description:
    "Randomise the 2D FFT phase while keeping magnitude — same spectral energy, scrambled spatial structure",
  temporal: true,
  noWASM:
    "Real 2D FFT is only practical via GPU butterfly passes; WebGL2 + EXT_color_buffer_float required.",
});
