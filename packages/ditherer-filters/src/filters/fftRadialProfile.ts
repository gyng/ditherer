import { BOOL, PALETTE } from "../constants/controlTypes";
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
import { ensureFloatTex, fft2dAvailable, forwardFFT2D } from "../gl/fft2d";

// Radial power-spectrum profile as a 1D line graph. Column c stands for the
// frequency 0.5 * c / width, up to Nyquist, and shows the mean |X[kx,ky]|² of
// all FFT bins that round to it. Natural images typically show a ~1/f slope,
// patterned images show sharp peaks.
//
// One pass over a row of texels adds up the rings. Rings are told apart by the
// whole number (kx * step.x)² + (ky * step.y)², so that each bin up to Nyquist
// is in exactly one. Only half of the plane is read, as k and -k have the same
// power. A ring between the first bins can be empty and then takes in its
// neighbours: bins along an axis are at most two columns apart.
const RING_FS = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
out vec4 fragColor;

uniform sampler2D u_fft;
uniform ivec2 u_pad;
uniform int   u_columns;

// The first squared radius of a column. The last column includes Nyquist.
int edge(int column) {
  int longest = max(u_pad.x, u_pad.y);
  if (column <= 0) return 0;
  if (column >= u_columns) return (longest / 2) * (longest / 2) + 1;
  float r = (float(column) - 0.5) * float(longest) / float(2 * u_columns);
  return int(ceil(r * r));
}

// The smallest k with (k * stride)² >= square.
int firstBin(int square, int stride) {
  if (square <= 0) return 0;
  int k = max(0, int(sqrt(float(square)) / float(stride)) - 1);
  for (int i = 0; i < 4; i++) if (k * stride * k * stride < square) k++;
  return k;
}

vec2 ring(int low, int high) {
  ivec2 stride = max(u_pad.x, u_pad.y) / u_pad;
  ivec2 nyquist = u_pad / 2;
  float pixels = float(u_pad.x) * float(u_pad.y);
  vec2 sum = vec2(0.0);  // power, bins
  for (int ky = 0; ky <= 8192; ky++) {
    int row = ky * stride.y * ky * stride.y;
    if (ky > nyquist.y || row >= high) break;
    float both = ky == 0 || ky == nyquist.y ? 1.0 : 2.0;
    int end = min(firstBin(high - row, stride.x), nyquist.x + 1);
    for (int kx = firstBin(low - row, stride.x); kx < end; kx++) {
      vec2 value = texelFetch(u_fft, ivec2(kx, ky), 0).rg / pixels;
      sum += both * vec2(dot(value, value), 1.0);
      if (kx == 0 || kx == nyquist.x) continue;
      value = texelFetch(u_fft, ivec2(u_pad.x - kx, ky), 0).rg / pixels;
      sum += both * vec2(dot(value, value), 1.0);
    }
  }
  return sum;
}

void main() {
  int column = int(gl_FragCoord.x);
  vec2 sum = ring(edge(column), edge(column + 1));
  if (sum.y == 0.0) sum = ring(edge(column - 1), edge(column + 2));
  fragColor = vec4(sum.x / max(sum.y, 1.0), 0.0, 0.0, 1.0);
}
`;

const PLOT_FS = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_profile;
uniform vec2  u_outRes;
uniform float u_logScale;    // 0 = linear y-axis, 1 = log
uniform vec3  u_lineColor;
uniform vec3  u_bgColor;
uniform vec3  u_gridColor;
uniform int   u_showGrid;
uniform float u_levels;

void main() {
  vec2 px = v_uv * u_outRes;
  float ox = floor(px.x);
  float oy = floor(px.y);  // up from the bottom of the graph
  float power = texelFetch(u_profile, ivec2(ox, 0), 0).r;

  // Convert to [0, 1] y coordinate.
  float y01;
  if (u_logScale > 0.5) {
    y01 = clamp(1.0 + log(max(power, 1e-20)) / log(1e12), 0.0, 1.0);  // 12 decades
  } else {
    y01 = clamp(power * 1e3, 0.0, 1.0);
  }

  // Draw: line thickness 2 px; under-line shade; grid every 10% of height.
  float lineY = y01 * u_outRes.y;
  float distFromLine = abs(oy - lineY);
  float lineMask = 1.0 - smoothstep(0.0, 1.5, distFromLine);
  float underLine = oy < lineY ? 0.35 : 0.0;

  vec3 rgb = u_bgColor;
  // Grid
  if (u_showGrid == 1) {
    float gridY = mod(oy / u_outRes.y, 0.1);
    float gridX = mod(ox / u_outRes.x, 0.1);
    if (gridY < 0.005 || gridY > 0.095) rgb = mix(rgb, u_gridColor, 0.3);
    if (gridX < 0.005 || gridX > 0.095) rgb = mix(rgb, u_gridColor, 0.3);
  }
  rgb = mix(rgb, u_lineColor, underLine);
  rgb = mix(rgb, u_lineColor, lineMask);

  rgb = clamp(rgb, 0.0, 255.0) / 255.0;
  if (u_levels > 1.5) {
    float q = u_levels - 1.0;
    rgb = floor(rgb * q + 0.5) / q;
  }
  fragColor = vec4(rgb, 1.0);
}
`;

export const optionTypes = {
  logScale: {
    type: BOOL,
    default: true,
    desc: "Log y-axis over 12 decades, instead of a linear one that only shows the lowest frequencies",
  },
  showGrid: { type: BOOL, default: true, desc: "Show reference grid" },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette and quantization" },
};

export const defaults = {
  logScale: optionTypes.logScale.default,
  showGrid: optionTypes.showGrid.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

type Cache = { ring: Program; plot: Program };
let _cache: Cache | null = null;
const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    ring: linkProgram(gl, RING_FS, ["u_fft", "u_pad", "u_columns"] as const),
    plot: linkProgram(gl, PLOT_FS, [
      "u_profile",
      "u_outRes",
      "u_logScale",
      "u_lineColor",
      "u_bgColor",
      "u_gridColor",
      "u_showGrid",
      "u_levels",
    ] as const),
  };
  return _cache;
};

const fftRadialProfile = (input: any, options = defaults) => {
  const { logScale, showGrid, palette } = options;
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
      const sourceTex = ensureTexture(gl, "fftRadialProfile:source", W, H);
      uploadSourceTexture(gl, sourceTex, input);
      const fwd = forwardFFT2D(gl, sourceTex, W, H);
      const profile = fwd && ensureFloatTex(gl, "fftRadialProfile:power", W, 1, "rg32f");
      if (fwd && profile) {
        drawPass(
          gl,
          profile,
          W,
          1,
          cache.ring,
          () => {
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, fwd.tex);
            gl.uniform1i(cache.ring.uniforms.u_fft, 0);
            gl.uniform2i(cache.ring.uniforms.u_pad, fwd.paddedW, fwd.paddedH);
            gl.uniform1i(cache.ring.uniforms.u_columns, W);
          },
          vao,
        );
        drawPass(
          gl,
          null,
          W,
          H,
          cache.plot,
          () => {
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, profile.tex);
            gl.uniform1i(cache.plot.uniforms.u_profile, 0);
            gl.uniform2f(cache.plot.uniforms.u_outRes, W, H);
            gl.uniform1f(cache.plot.uniforms.u_logScale, logScale ? 1 : 0);
            gl.uniform3f(cache.plot.uniforms.u_lineColor, 120, 220, 120);
            gl.uniform3f(cache.plot.uniforms.u_bgColor, 20, 24, 28);
            gl.uniform3f(cache.plot.uniforms.u_gridColor, 60, 70, 80);
            gl.uniform1i(cache.plot.uniforms.u_showGrid, showGrid ? 1 : 0);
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
              "FFT Radial Profile",
              "WebGL2",
              `log=${logScale}${identity ? "" : "+palettePass"}`,
            );
            return out;
          }
        }
      }
    }
  }
  logFilterWasmStatus("FFT Radial Profile", false, "needs WebGL2 + EXT_color_buffer_float");
  return cloneCanvas(input, true);
};

export default defineFilter({
  name: "FFT Radial Profile",
  func: fftRadialProfile,
  optionTypes,
  options: defaults,
  defaults,
  description:
    "Graph of angular-averaged power spectrum vs spatial frequency — natural images show ~1/f slope, patterned sources show sharp peaks",
  noWASM: "Needs GPU 2D FFT.",
});
