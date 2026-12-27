import { resetWithGL } from "../gl/lifetime";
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
  COLORS_GLSL,
  COLOR_UNIFORMS,
  MAX_COLORS,
  canMatchColors,
  setColorUniforms,
} from "../palettes/paletteGL";

/**
 * Two ways to spread a pattern over a picture.
 *
 * With plain levels, the pattern shifts each channel by up to half a level before it is rounded.
 * With a list of colors, each pixel lies between two of them, and the pattern decides which of the
 * two is shown: as often as it is close to that one. So the light and hue of an area stay right,
 * however uneven the steps between the colors are.
 */
const ORDERED_FS = `#version 300 es
precision highp float;
precision highp int;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_source;
uniform sampler2D u_threshold;
uniform vec2  u_res;
uniform ivec2 u_mapBaseSize;        // unscaled threshold-map dimensions
uniform ivec2 u_mapScale;           // thresholdMapScaleX, thresholdMapScaleY
uniform ivec2 u_tempOffset;         // temporalOffsetX, temporalOffsetY
uniform int   u_paletteLevels;      // levels of each channel, without a list of colors
uniform int   u_invertThreshold;    // 1 = 1.0 - threshold before bias
uniform int   u_linearize;          // 0 = sRGB, 1 = linear
uniform int   u_byColor;            // 1 = a list of colors
${COLORS_GLSL}
vec3 toScreen(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(max(c, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
vec3 jsRound(vec3 v) { return floor(v + 0.5); }

/** Where colors are mixed. */
vec3 mixing(vec3 c) { return u_linearize == 1 ? toLight(c) : c; }

vec3 byColor(vec3 color, float threshold) {
  int first = nearestColor(color);
  vec3 here = mixing(color), a = mixing(u_colors[first]);
  int second = first;
  float least = dot(here - a, here - a), share = 0.0;
  for (int i = 0; i < ${MAX_COLORS}; i++) {
    if (i >= u_count) break;
    vec3 line = mixing(u_colors[i]) - a;
    float size = dot(line, line);
    if (size < 1e-6) continue;
    float t = clamp(dot(here - a, line) / size, 0.0, 1.0);
    vec3 miss = here - a - line * t;
    // Colors far apart make a rough pattern, so they need to fit better.
    float cost = dot(miss, miss) + size * 0.02 * t * (1.0 - t);
    if (cost < least) { least = cost; second = i; share = t; }
  }
  if (second == first) return u_colors[first];
  // The same way round for both orders of the pair, or the pattern breaks halfway between them.
  vec3 luma = vec3(0.2126, 0.7152, 0.0722);
  bool rises = dot(u_colors[second], luma) >= dot(u_colors[first], luma);
  float light = rises ? share : 1.0 - share;
  bool lighter = light > mix(0.999, 0.001, threshold);
  return u_colors[lighter == rises ? second : first];
}

vec3 byLevel(vec3 color, float threshold) {
  if (u_paletteLevels <= 1) return vec3(0.0);
  float count = float(u_paletteLevels - 1);
  float bias = (threshold - 0.5) / count;
  if (u_linearize == 1) {
    vec3 stepped = jsRound((toLight(color) + bias) * count) / count;
    // Rounded as the CPU did it, so that borders fall on the same pixels.
    stepped = clamp(floor(stepped * 1e6 + 0.5) / 1e6, 0.0, 1.0);
    vec3 shown = clamp(toScreen(stepped), 0.0, 1.0);
    if (u_paletteLevels >= 256) return shown;
    return jsRound(jsRound(shown * count) / count * 255.0) / 255.0;
  }
  return clamp(jsRound(jsRound((color + bias) * count) / count * 255.0) / 255.0, 0.0, 1.0);
}

void main() {
  vec2 px = floor(v_uv * u_res);
  // Counted from the top, like the maps.
  px.y = u_res.y - 1.0 - px.y;
  vec4 source = texture(u_source, v_uv);

  ivec2 cell = ivec2(mod(px + vec2(u_tempOffset), vec2(u_mapBaseSize * u_mapScale))) / u_mapScale;
  float threshold = texelFetch(u_threshold, cell, 0).r;
  if (u_invertThreshold == 1) threshold = 1.0 - threshold;

  vec3 color = u_byColor == 1 ? byColor(source.rgb, threshold) : byLevel(source.rgb, threshold);
  fragColor = vec4(color, source.a);
}
`;

type Cache = { prog: Program };
let _cache: Cache | null = null;

const uniformNames = [
  "u_source",
  "u_threshold",
  "u_res",
  "u_mapBaseSize",
  "u_mapScale",
  "u_tempOffset",
  "u_paletteLevels",
  "u_invertThreshold",
  "u_linearize",
  "u_byColor",
  ...COLOR_UNIFORMS,
] as const;

const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = { prog: linkProgram(gl, ORDERED_FS, uniformNames) };
  return _cache;
};

export const orderedGLAvailable = (): boolean => glAvailable();

// Threshold map texture cache — keyed by map identity (baseW|baseH|first-cell
// hash). The CPU-side thresholdMaps object holds fixed arrays per name so a
// simple name-key is enough in practice, but hashing the first row keeps us
// safe against future variants.
const _thresholdTexCache = new Map<
  string,
  { tex: WebGLTexture; w: number; h: number; mapRef: number[][] }
>();

const uploadThresholdMap = (
  gl: WebGL2RenderingContext,
  map: number[][],
  cacheKey: string,
): { tex: WebGLTexture; w: number; h: number } | null => {
  const cached = _thresholdTexCache.get(cacheKey);
  if (cached && cached.mapRef === map) return { tex: cached.tex, w: cached.w, h: cached.h };
  const h = map.length;
  const w = map[0]?.length ?? 0;
  if (w === 0 || h === 0) return null;
  const tex = cached?.tex ?? gl.createTexture();
  if (!tex) return null;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  // R32F gives us the native float threshold values without the 8-bit
  // quantisation that would creep in with R8.
  const data = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) data[y * w + x] = map[y][x] ?? 0;
  }
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, w, h, 0, gl.RED, gl.FLOAT, data);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  _thresholdTexCache.set(cacheKey, { tex, w, h, mapRef: map });
  return { tex, w, h };
};

export const renderOrderedGL = (
  source: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  opts: {
    thresholdMap: number[][];
    thresholdMapKey: string;
    mapScaleX: number;
    mapScaleY: number;
    tempOffsetX: number;
    tempOffsetY: number;
    paletteLevels: number;
    invertThreshold: boolean;
    linearize: boolean;
    /** 0 to 255, or null for plain levels. */
    colors: number[][] | null;
    algorithm: string | null;
  },
): HTMLCanvasElement | OffscreenCanvas | null => {
  const ctx = getGLCtx();
  if (!ctx) return null;
  const { gl, canvas } = ctx;
  const cache = initCache(gl);
  const vao = getQuadVAO(gl);

  const threshTex = uploadThresholdMap(gl, opts.thresholdMap, opts.thresholdMapKey);
  if (!threshTex) return null;

  const { colors, algorithm } = opts;
  const byColor = colors && algorithm && canMatchColors(colors, algorithm);
  resizeGLCanvas(canvas, width, height);
  const sourceTex = ensureTexture(gl, "ordered:source", width, height);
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
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, threshTex.tex);
      gl.uniform1i(cache.prog.uniforms.u_threshold, 1);
      gl.uniform2f(cache.prog.uniforms.u_res, width, height);
      gl.uniform2i(cache.prog.uniforms.u_mapBaseSize, threshTex.w, threshTex.h);
      gl.uniform2i(cache.prog.uniforms.u_mapScale, opts.mapScaleX, opts.mapScaleY);
      gl.uniform2i(cache.prog.uniforms.u_tempOffset, opts.tempOffsetX, opts.tempOffsetY);
      gl.uniform1i(cache.prog.uniforms.u_paletteLevels, opts.paletteLevels);
      gl.uniform1i(cache.prog.uniforms.u_invertThreshold, opts.invertThreshold ? 1 : 0);
      gl.uniform1i(cache.prog.uniforms.u_linearize, opts.linearize ? 1 : 0);
      gl.uniform1i(cache.prog.uniforms.u_byColor, byColor ? 1 : 0);
      if (byColor) setColorUniforms(gl, cache.prog.uniforms, colors, algorithm);
    },
    vao,
  );

  return readoutToCanvas(canvas, width, height);
};

resetWithGL(() => {
  _thresholdTexCache.clear();
});
