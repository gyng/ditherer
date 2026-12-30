import { RANGE, BOOL, PALETTE } from "../constants/controlTypes";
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
import { ensureFloatTex, fft2dAvailable, forwardFFT2D, inverseFFT2D, nextPow2 } from "../gl/fft2d";

// Cepstrum: inverse FFT of log |FFT(x)|. Periodicities / echoes in the
// source show up as distinct peaks in the cepstrum — commonly used in
// speech analysis to find pitch and vocal-tract resonances. For images,
// it surfaces repeating patterns (weaves, periodic dots) as discrete
// bright points. Their distance from the origin is the pattern's spatial period,
// scaled like the plot, which fits the padded picture into the size of the picture.

const LOG_MAG_FS = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_input;
uniform vec2  u_padRes;

void main() {
  vec2 px = v_uv * u_padRes;
  int x = int(floor(px.x));
  int y = int(floor(px.y));
  vec4 c = texelFetch(u_input, ivec2(x, y), 0);
  float mag = length(c.rg);
  // log(1 + |X|) so zero-mag bins stay finite; cepstrum pipeline inputs
  // the real part so G stays 0 (real-valued input to IFFT).
  fragColor = vec4(log(1.0 + mag), 0.0, 0.0, 1.0);
}
`;

const PLOT_FS = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_cepstrum;
uniform vec2  u_padRes;
uniform vec2  u_outRes;
uniform float u_invN;
uniform float u_scale;
uniform int   u_shift;
uniform int   u_suppressDC;
uniform float u_levels;

vec3 magCmap(float t) {
  vec3 a = vec3(0.0, 0.0, 4.0);
  vec3 b = vec3(81.0, 18.0, 124.0);
  vec3 c = vec3(183.0, 55.0, 121.0);
  vec3 d = vec3(252.0, 137.0, 97.0);
  vec3 e = vec3(252.0, 253.0, 191.0);
  float tc = clamp(t, 0.0, 1.0) * 4.0;
  int idx = int(floor(tc));
  float frac = tc - float(idx);
  vec3 stops[5] = vec3[5](a, b, c, d, e);
  if (idx >= 4) return e;
  return stops[idx] + (stops[idx + 1] - stops[idx]) * frac;
}

void main() {
  vec2 px = v_uv * u_outRes;
  float ox = floor(px.x);
  float oy = u_outRes.y - 1.0 - floor(px.y);

  // An echo is a single point, so show the strongest of those a pixel covers.
  // There are up to two along a side that was padded.
  ivec2 pixel = ivec2(ox, oy);
  ivec2 size = ivec2(u_outRes);
  ivec2 pad = ivec2(u_padRes);
  ivec2 shift = u_shift == 1 ? pad / 2 : ivec2(0);
  ivec2 from = pixel * pad / size;
  ivec2 to = (pixel + 1) * pad / size;
  float cep = 0.0;
  for (int i = 0; i < 4; i++) {
    ivec2 k = from + ivec2(i % 2, i / 2);
    if (k.x >= to.x || k.y >= to.y) continue;
    k = (k + shift) % pad;
    float value = abs(texelFetch(u_cepstrum, k, 0).r * u_invN);
    // Suppress the DC / low-quefrency region so repeating-pattern peaks
    // stand out instead of the usual bright-centre glare. The origin is the
    // bin (0, 0), and the far half are negative periods.
    if (u_suppressDC == 1) value *= smoothstep(2.0, 10.0, length(vec2(min(k, pad - k))));
    cep = max(cep, value);
  }
  float t = log(1.0 + cep * u_scale) / log(1.0 + u_scale);
  vec3 rgb = magCmap(t) / 255.0;
  if (u_levels > 1.5) {
    float q = u_levels - 1.0;
    rgb = floor(rgb * q + 0.5) / q;
  }
  fragColor = vec4(rgb, 1.0);
}
`;

export const optionTypes = {
  scale: { type: RANGE, range: [1, 10000], step: 10, default: 3000, desc: "Brightness scale" },
  centred: {
    type: BOOL,
    default: true,
    desc: "Centre DC of the cepstrum (the origin = repeating-period 0). The plot spans the picture padded to powers of two",
  },
  suppressDC: {
    type: BOOL,
    default: true,
    desc: "Dim the DC region so pattern peaks dominate instead of the usual bright centre",
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette and quantization" },
};

export const defaults = {
  scale: optionTypes.scale.default,
  centred: optionTypes.centred.default,
  suppressDC: optionTypes.suppressDC.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

type Cache = {
  logMag: Program;
  plot: Program;
};
let _cache: Cache | null = null;
const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    logMag: linkProgram(gl, LOG_MAG_FS, ["u_input", "u_padRes"] as const),
    plot: linkProgram(gl, PLOT_FS, [
      "u_cepstrum",
      "u_padRes",
      "u_outRes",
      "u_invN",
      "u_scale",
      "u_shift",
      "u_suppressDC",
      "u_levels",
    ] as const),
  };
  return _cache;
};

const fftCepstrum = (input: any, options = defaults) => {
  const { scale, centred, suppressDC, palette } = options;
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
      const sourceTex = ensureTexture(gl, "fftCepstrum:source", W, H);
      uploadSourceTexture(gl, sourceTex, input);

      const fwd = forwardFFT2D(gl, sourceTex, W, H);
      if (fwd) {
        // Compute log|X| into a fresh float texture.
        const paddedW = nextPow2(W);
        const paddedH = nextPow2(H);
        const logTex = ensureFloatTex(gl, "fftCepstrum:logMag", paddedW, paddedH, "rg32f");
        if (logTex) {
          drawPass(
            gl,
            logTex,
            paddedW,
            paddedH,
            cache.logMag,
            () => {
              gl.activeTexture(gl.TEXTURE0);
              gl.bindTexture(gl.TEXTURE_2D, fwd.tex);
              gl.uniform1i(cache.logMag.uniforms.u_input, 0);
              gl.uniform2f(cache.logMag.uniforms.u_padRes, paddedW, paddedH);
            },
            vao,
          );

          // IFFT of log|X| — the cepstrum.
          const ceps = inverseFFT2D(gl, logTex, paddedW, paddedH);
          if (ceps) {
            const invN = 1 / (paddedW * paddedH);
            drawPass(
              gl,
              null,
              W,
              H,
              cache.plot,
              () => {
                gl.activeTexture(gl.TEXTURE0);
                gl.bindTexture(gl.TEXTURE_2D, ceps.tex);
                gl.uniform1i(cache.plot.uniforms.u_cepstrum, 0);
                gl.uniform2f(cache.plot.uniforms.u_padRes, paddedW, paddedH);
                gl.uniform2f(cache.plot.uniforms.u_outRes, W, H);
                gl.uniform1f(cache.plot.uniforms.u_invN, invN);
                gl.uniform1f(cache.plot.uniforms.u_scale, scale);
                gl.uniform1i(cache.plot.uniforms.u_shift, centred ? 1 : 0);
                gl.uniform1i(cache.plot.uniforms.u_suppressDC, suppressDC ? 1 : 0);
                const identity = paletteIsIdentity(palette);
                const pOpts = (palette as { options?: { levels?: number } }).options;
                const levels = identity ? (pOpts?.levels ?? 256) : 256;
                gl.uniform1f(cache.plot.uniforms.u_levels, levels);
              },
              vao,
            );
            const rendered = readoutToCanvas(canvas, W, H);
            if (rendered) {
              const identity = paletteIsIdentity(palette);
              const out = identity ? rendered : applyPalettePassToCanvas(rendered, W, H, palette);
              if (out) {
                logFilterBackend(
                  "FFT Cepstrum",
                  "WebGL2",
                  `scale=${scale} shift=${centred}${identity ? "" : "+palettePass"}`,
                );
                return out;
              }
            }
          }
        }
      }
    }
  }
  logFilterWasmStatus("FFT Cepstrum", false, "needs WebGL2 + EXT_color_buffer_float");
  return cloneCanvas(input, true);
};

export default defineFilter({
  name: "FFT Cepstrum",
  func: fftCepstrum,
  optionTypes,
  options: defaults,
  defaults,
  description:
    "Cepstrum = inverse FFT of log |FFT|. Repeating patterns / echoes show up as discrete bright points, farther from the centre the longer their spatial period",
  noWASM: "Needs GPU 2D FFT.",
});
