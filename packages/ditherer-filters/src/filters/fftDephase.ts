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
  forwardFFT2D,
  inverseFFT2D,
} from "../gl/fft2d";

// Centre the inverse transform of the magnitudes. An autocorrelation
// would instead require the squared magnitudes.

const DEPHASE_FS = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_input;
uniform vec2  u_padRes;
uniform vec2  u_centre;    // origin of the dephased image
uniform float u_amount;    // 0 = passthrough, 1 = fully dephased

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec2 c = texelFetch(u_input, p, 0).rg;
  if (u_amount > 0.0 && any(notEqual(c, vec2(0.0)))) {
    const float tau = 6.283185307179586;
    ivec2 size = ivec2(u_padRes);
    // Wrap each shift before computing the angle, even for large frames.
    vec2 shift = vec2((p * ivec2(u_centre)) % size) / u_padRes;
    float angle = -tau * fract(shift.x + shift.y);
    if (u_amount < 1.0) {
      float off = atan(c.y, c.x) - angle;
      off -= tau * floor(off / tau + 0.5);
      // At a half turn either rotation is valid, but conjugate bins
      // must turn in opposite directions or the real wave disappears.
      if (abs(abs(off) - tau * 0.5) < 1e-5) {
        ivec2 pair = (size - p) % size;
        bool first = p.y < pair.y || (p.y == pair.y && p.x < pair.x);
        off = first ? tau * 0.5 : -tau * 0.5;
      }
      angle += off * (1.0 - u_amount);
    }
    c = length(c) * vec2(cos(angle), sin(angle));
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
    desc: "How strongly to align the phases (0 keeps the picture, 1 gives a centered halo)",
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette and quantization" },
};

export const defaults = {
  amount: optionTypes.amount.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

type Cache = { dephase: Program };
let _cache: Cache | null = null;
const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    dephase: linkProgram(gl, DEPHASE_FS, ["u_input", "u_padRes", "u_centre", "u_amount"] as const),
  };
  return _cache;
};

const fftDephase = (input: any, options = defaults) => {
  const { amount, palette } = options;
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
      const sourceTex = ensureTexture(gl, "fftDephase:source", W, H);
      uploadSourceTexture(gl, sourceTex, input);
      const fwd = forwardFFT2D(gl, sourceTex, W, H);
      if (fwd) {
        const modified = ensureFloatTex(
          gl,
          "fftDephase:modified",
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
            cache.dephase,
            () => {
              gl.activeTexture(gl.TEXTURE0);
              gl.bindTexture(gl.TEXTURE_2D, fwd.tex);
              gl.uniform1i(cache.dephase.uniforms.u_input, 0);
              gl.uniform2f(cache.dephase.uniforms.u_padRes, fwd.paddedW, fwd.paddedH);
              gl.uniform2f(cache.dephase.uniforms.u_centre, Math.floor(W / 2), Math.floor(H / 2));
              gl.uniform1f(cache.dephase.uniforms.u_amount, amount);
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
                  "FFT Dephase",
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
  logFilterWasmStatus("FFT Dephase", false, "needs WebGL2 + EXT_color_buffer_float");
  return cloneCanvas(input, true);
};

export default defineFilter({
  name: "FFT Dephase",
  func: fftDephase,
  optionTypes,
  options: defaults,
  defaults,
  description:
    "Align the phases of the image frequencies to form a centered, symmetric halo while keeping their magnitudes",
  noWASM: "Needs GPU 2D FFT.",
});
