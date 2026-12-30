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
import { fft2dAvailable, forwardFFT2D } from "../gl/fft2d";

// Polar heatmap of FFT magnitude rendered on a disc. Each output pixel's
// (r, θ) in image coordinates maps to an FFT sample — so bright directional
// streaks in the source become bright radial spokes, periodic patterns
// become bright rings. A "radar" view of the spectrum.

const PLOT_FS = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_fft;
uniform vec2  u_padRes;
uniform vec2  u_outRes;
uniform float u_scale;
uniform int   u_logRadius;
uniform float u_levels;

vec3 magCmap(float t) {
  vec3 a = vec3(0.0, 0.0, 4.0);
  vec3 b = vec3(87.0, 16.0, 110.0);
  vec3 c = vec3(188.0, 55.0, 84.0);
  vec3 d = vec3(249.0, 142.0, 9.0);
  vec3 e = vec3(252.0, 255.0, 164.0);
  float tc = clamp(t, 0.0, 1.0) * 4.0;
  int idx = int(floor(tc));
  float frac = tc - float(idx);
  vec3 stops[5] = vec3[5](a, b, c, d, e);
  if (idx >= 4) return e;
  return stops[idx] + (stops[idx + 1] - stops[idx]) * frac;
}

// Whether bin k is drawn at this pixel. Every bin up to the rim has one pixel.
bool drawnAt(vec2 k, vec2 pixel, float rMax, float fftRMax) {
  vec2 f = k / u_padRes;
  float freq = length(f);
  if (freq > 0.500001) return false;
  float rNorm = u_logRadius == 1
    ? log(1.0 + 2.0 * freq * fftRMax) / log(fftRMax + 1.0)
    : 2.0 * freq;
  vec2 at = f / max(freq, 1e-9) * rNorm * rMax;
  return floor(at + u_outRes * 0.5 + 0.5) == pixel;
}

void main() {
  vec2 px = v_uv * u_outRes;
  float ox = floor(px.x);
  float oy = u_outRes.y - 1.0 - floor(px.y);

  // Centre the disc; make radius fill the shorter axis.
  float cx = u_outRes.x * 0.5;
  float cy = u_outRes.y * 0.5;
  float dx = ox - cx;
  float dy = oy - cy;
  float rPx = sqrt(dx * dx + dy * dy);
  float rMax = min(cx, cy);
  if (rPx > rMax + 0.5) {
    fragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  float theta = atan(dy, dx);
  // Disc radius → frequency in cycles per pixel, 0.5 at the rim (optionally
  // log-scaled so the low frequencies at the centre spread out).
  float rNorm = min(rPx / rMax, 1.0);
  float freq;
  float fftRMax = min(u_padRes.x, u_padRes.y) * 0.5;
  if (u_logRadius == 1) {
    freq = 0.5 * (exp(rNorm * log(fftRMax + 1.0)) - 1.0) / fftRMax;
  } else {
    freq = 0.5 * rNorm;
  }

  float kx = freq * u_padRes.x * cos(theta);
  float ky = freq * u_padRes.y * sin(theta);
  // The nearest bin. Cutting off the fraction would shift the disc by half a
  // bin, and opposite halves would no longer show the same conjugate pairs.
  float fx = mod(floor(kx + 0.5), u_padRes.x);
  float fy = mod(floor(ky + 0.5), u_padRes.y);

  float most = length(texelFetch(u_fft, ivec2(fx, fy), 0).rg);
  // Show the strongest of the bins that fall on this pixel. The box around them follows from how fast the
  // frequency climbs at the outer edge of the pixel.
  float climb = 0.5 / rMax;
  if (u_logRadius == 1) {
    float edge = min((rPx + 1.0) / rMax, 1.0);
    climb *= exp(edge * log(fftRMax + 1.0)) * log(fftRMax + 1.0) / fftRMax;
  }
  ivec2 reach = ivec2(ceil(0.75 * climb * u_padRes)) + 1;
  ivec2 middle = ivec2(floor(vec2(kx, ky) + 0.5));
  ivec2 pad = ivec2(u_padRes);
  bool found = false;
  for (int y = -512; y <= 512; y++) {
    if (y < -reach.y) y = -reach.y;
    if (y > reach.y) break;
    for (int x = -512; x <= 512; x++) {
      if (x < -reach.x) x = -reach.x;
      if (x > reach.x) break;
      ivec2 k = middle + ivec2(x, y);
      if (!drawnAt(vec2(k), vec2(ox, oy), rMax, fftRMax)) continue;
      float strength = length(texelFetch(u_fft, (k + pad) % pad, 0).rg);
      most = found ? max(most, strength) : strength;
      found = true;
    }
  }
  // Per pixel of the picture, so that the plot is the same at every size.
  float mag = most / (u_padRes.x * u_padRes.y);
  float range = u_scale * 1000.0;
  float t = log(1.0 + mag * range) / log(1.0 + range);
  vec3 rgb = magCmap(t) / 255.0 * clamp(rMax + 0.5 - rPx, 0.0, 1.0);
  if (u_levels > 1.5) {
    float q = u_levels - 1.0;
    rgb = floor(rgb * q + 0.5) / q;
  }
  fragColor = vec4(rgb, 1.0);
}
`;

export const optionTypes = {
  scale: { type: RANGE, range: [1, 10000], step: 10, default: 1000, desc: "Brightness scale" },
  logRadius: {
    type: BOOL,
    default: false,
    desc: "Log-scale radius — gives the low frequencies at the centre more room",
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette and quantization" },
};

export const defaults = {
  scale: optionTypes.scale.default,
  logRadius: optionTypes.logRadius.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

type Cache = { plot: Program };
let _cache: Cache | null = null;
const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    plot: linkProgram(gl, PLOT_FS, [
      "u_fft",
      "u_padRes",
      "u_outRes",
      "u_scale",
      "u_logRadius",
      "u_levels",
    ] as const),
  };
  return _cache;
};

const fftPolarHeatmap = (input: any, options = defaults) => {
  const { scale, logRadius, palette } = options;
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
      const sourceTex = ensureTexture(gl, "fftPolarHeatmap:source", W, H);
      uploadSourceTexture(gl, sourceTex, input);
      const fwd = forwardFFT2D(gl, sourceTex, W, H);
      if (fwd) {
        drawPass(
          gl,
          null,
          W,
          H,
          cache.plot,
          () => {
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, fwd.tex);
            gl.uniform1i(cache.plot.uniforms.u_fft, 0);
            gl.uniform2f(cache.plot.uniforms.u_padRes, fwd.paddedW, fwd.paddedH);
            gl.uniform2f(cache.plot.uniforms.u_outRes, W, H);
            gl.uniform1f(cache.plot.uniforms.u_scale, scale);
            gl.uniform1i(cache.plot.uniforms.u_logRadius, logRadius ? 1 : 0);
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
              "FFT Polar Heatmap",
              "WebGL2",
              `scale=${scale} log=${logRadius}${identity ? "" : "+palettePass"}`,
            );
            return out;
          }
        }
      }
    }
  }
  logFilterWasmStatus("FFT Polar Heatmap", false, "needs WebGL2 + EXT_color_buffer_float");
  return cloneCanvas(input, true);
};

export default defineFilter({
  name: "FFT Polar Heatmap",
  func: fftPolarHeatmap,
  optionTypes,
  options: defaults,
  defaults,
  description:
    "FFT magnitude rendered on a polar disc — directional streaks in the source become radial spokes, periodic patterns become rings",
  noWASM: "Needs GPU 2D FFT.",
});
