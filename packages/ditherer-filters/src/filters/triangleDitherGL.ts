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
import { SRGB_GLSL } from "./opticalConvolutionContracts";
import {
  DITHER_COLOR_UNIFORMS,
  DITHER_COLORS_GLSL,
  DITHER_LEVELS_GLSL,
  uploadDitherColors,
} from "./ditherLevelsContracts";

// Triangular noise dither + per-channel levels quantisation. A custom
// colour palette mixes the two colours that come closest to the source.
const FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform vec2  u_res;
uniform uint  u_seed;
uniform float u_levels;
uniform bool  u_linear;
${SRGB_GLSL}
${DITHER_LEVELS_GLSL}
${DITHER_COLORS_GLSL}

uint hash32(int x, int y, uint seed) {
  uint h = seed + uint(x) * 374761393u + uint(y) * 668265263u;
  h = (h ^ (h >> 13u)) * 1274126177u;
  return h ^ (h >> 16u);
}

float hashF01(int x, int y, uint seed) {
  return float(hash32(x, y, seed)) / 4294967296.0;
}

// The share of values v, triangular on 0..1, that lie below t.
vec3 triangularCdf(vec3 t) {
  return mix(2.0 * t * t, 1.0 - 2.0 * (1.0 - t) * (1.0 - t), step(0.5, t));
}

void main() {
  vec2 px = v_uv * u_res;
  int jsX = int(floor(px.x));
  int jsY = int(u_res.y - 1.0 - floor(px.y));

  vec4 c = texture(u_source, vec2((float(jsX) + 0.5) / u_res.x, 1.0 - (float(jsY) + 0.5) / u_res.y));

  // Triangular noise as wide as one step of the output gives each step an S-shaped
  // tone. That curve is applied to the value, which an even threshold then dithers,
  // so that gamma-correct mode shows the same tones.
  float noise = hashF01(jsX, jsY, u_seed);
  vec3 rgb;
  if (u_ditherCount > 0) {
    rgb = dl_pickColor(c.rgb, noise, u_linear);
  } else {
    float levels = max(u_levels, 2.0);
    vec3 position = c.rgb * (levels - 1.0);
    vec3 lower = min(floor(position), levels - 2.0);
    vec3 toned = (lower + triangularCdf(position - lower)) / (levels - 1.0);
    rgb = dl_pickLevel(toned, vec3(noise + 1e-6), vec3(levels), u_linear);
  }
  fragColor = vec4(rgb, c.a);
}
`;

type Cache = { prog: Program };
let _cache: Cache | null = null;
const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    prog: linkProgram(gl, FS, [
      "u_source",
      "u_res",
      "u_seed",
      "u_levels",
      "u_linear",
      ...DITHER_COLOR_UNIFORMS,
    ] as const),
  };
  return _cache;
};

export const triangleDitherGLAvailable = (): boolean => glAvailable();

export const renderTriangleDitherGL = (
  source: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  seed: number,
  levels: number,
  colors: number[][] | null,
  linear: boolean,
): HTMLCanvasElement | OffscreenCanvas | null => {
  const ctx = getGLCtx();
  if (!ctx) return null;
  const { gl, canvas } = ctx;
  const cache = initCache(gl);
  const vao = getQuadVAO(gl);
  resizeGLCanvas(canvas, width, height);
  const sourceTex = ensureTexture(gl, "triangleDither:source", width, height);
  uploadSourceTexture(gl, sourceTex, source);
  drawPass(
    gl,
    null,
    width,
    height,
    cache.prog,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sourceTex.tex);
      gl.uniform1i(cache.prog.uniforms.u_source, 0);
      gl.uniform2f(cache.prog.uniforms.u_res, width, height);
      gl.uniform1ui(cache.prog.uniforms.u_seed, seed >>> 0);
      gl.uniform1f(cache.prog.uniforms.u_levels, levels);
      uploadDitherColors(gl, cache.prog.uniforms, colors);
      gl.uniform1i(cache.prog.uniforms.u_linear, linear ? 1 : 0);
    },
    vao,
  );
  return readoutToCanvas(canvas, width, height);
};
