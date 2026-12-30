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

// Perlin / Simplex / Worley FBM noise generator mixed over the source.
// The hash uses exact uint32 wrap (vs JS float64 mid-multiply precision
// loss), which shifts the exact pattern but keeps the noise character.
export const FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform vec2  u_res;
uniform int   u_type;       // 0 gradient/perlin, 1 simplex, 2 worley
uniform float u_scale;
uniform int   u_octaves;
uniform int   u_seed;
uniform float u_turn;       // how far the field has evolved, in radians
uniform int   u_colorize;
uniform float u_mix;

uint hashU(int x, int y, int seed) {
  uint h = uint(seed) + uint(x) * 374761393u + uint(y) * 668265263u;
  h = (h ^ (h >> 13u)) * 1274126177u;
  return h ^ (h >> 16u);
}

float hashF(int x, int y, int seed) {
  return float(hashU(x, y, seed)) / 4294967296.0;
}

// A diagonal, which turns one way or the other while the field evolves.
vec2 gradientAt(int x, int y, int seed) {
  uint h = hashU(x, y, seed);
  vec2 g = vec2((h & 1u) == 0u ? 1.0 : -1.0, (h & 2u) == 0u ? 1.0 : -1.0);
  if (u_turn == 0.0) return g;
  float a = (h & 4u) == 0u ? u_turn : -u_turn;
  return vec2(g.x * cos(a) - g.y * sin(a), g.x * sin(a) + g.y * cos(a));
}

float gradientNoise(float px, float py, int seed) {
  int x0 = int(floor(px));
  int y0 = int(floor(py));
  float fx = px - float(x0);
  float fy = py - float(y0);
  float u = fx * fx * (3.0 - 2.0 * fx);
  float v = fy * fy * (3.0 - 2.0 * fy);

  vec2 g00 = gradientAt(x0,     y0,     seed);
  vec2 g10 = gradientAt(x0 + 1, y0,     seed);
  vec2 g01 = gradientAt(x0,     y0 + 1, seed);
  vec2 g11 = gradientAt(x0 + 1, y0 + 1, seed);
  float n00 = g00.x * (px - float(x0))     + g00.y * (py - float(y0));
  float n10 = g10.x * (px - float(x0 + 1)) + g10.y * (py - float(y0));
  float n01 = g01.x * (px - float(x0))     + g01.y * (py - float(y0 + 1));
  float n11 = g11.x * (px - float(x0 + 1)) + g11.y * (py - float(y0 + 1));
  float nx0 = n00 + u * (n10 - n00);
  float nx1 = n01 + u * (n11 - n01);
  return nx0 + v * (nx1 - nx0);
}

float simplexNoise(float px, float py, int seed) {
  float F2 = 0.5 * (sqrt(3.0) - 1.0);
  float G2 = (3.0 - sqrt(3.0)) / 6.0;
  float s = (px + py) * F2;
  int i = int(floor(px + s));
  int j = int(floor(py + s));
  float t = float(i + j) * G2;
  float x0 = px - (float(i) - t);
  float y0 = py - (float(j) - t);
  int i1 = x0 > y0 ? 1 : 0;
  int j1 = x0 > y0 ? 0 : 1;
  float x1 = x0 - float(i1) + G2;
  float y1 = y0 - float(j1) + G2;
  float x2 = x0 - 1.0 + 2.0 * G2;
  float y2 = y0 - 1.0 + 2.0 * G2;

  float result = 0.0;
  int ii[3]; int jj[3]; float xx[3]; float yy[3];
  ii[0] = i;       jj[0] = j;       xx[0] = x0; yy[0] = y0;
  ii[1] = i + i1;  jj[1] = j + j1;  xx[1] = x1; yy[1] = y1;
  ii[2] = i + 1;   jj[2] = j + 1;   xx[2] = x2; yy[2] = y2;
  for (int k = 0; k < 3; k++) {
    float tval = 0.5 - xx[k] * xx[k] - yy[k] * yy[k];
    if (tval < 0.0) continue;
    vec2 g = gradientAt(ii[k], jj[k], seed);
    result += tval * tval * tval * tval * (g.x * xx[k] + g.y * yy[k]);
  }
  return 70.0 * result;
}

float worleyNoise(float px, float py, int seed) {
  int ix = int(floor(px));
  int iy = int(floor(py));
  float minDist = 1e9;
  // While the field evolves, a point strays up to half a cell from its own, so
  // the nearest can come from two cells away.
  int reach = u_turn != 0.0 ? 2 : 1;
  for (int dy = -2; dy <= 2; dy++) {
    for (int dx = -2; dx <= 2; dx++) {
      if (abs(dx) > reach || abs(dy) > reach) continue;
      int cx = ix + dx;
      int cy = iy + dy;
      uint h = hashU(cx, cy, seed);
      float fpx = float(cx) + float(h & 0xffffu) / 65536.0;
      float fpy = float(cy) + float((h >> 16) & 0xffffu) / 65536.0;
      if (u_turn != 0.0) {
        float phase = float(h & 255u) * 0.0245437;
        fpx += 0.25 * (sin(phase + u_turn) - sin(phase));
        fpy += 0.25 * (cos(phase + u_turn) - cos(phase));
      }
      float ddx = px - fpx;
      float ddy = py - fpy;
      float d2 = ddx * ddx + ddy * ddy;
      if (d2 < minDist) minDist = d2;
    }
  }
  return sqrt(minDist);
}

float sampleNoise(float px, float py, int seed) {
  if (u_type == 0) return gradientNoise(px, py, seed);
  if (u_type == 1) return simplexNoise(px, py, seed);
  return worleyNoise(px, py, seed);
}

vec3 hslToRgb(float hue, float sat, float lit) {
  float c = (1.0 - abs(2.0 * lit - 1.0)) * sat;
  float hh = mod(mod(hue, 360.0) + 360.0, 360.0);
  float xc = c * (1.0 - abs(mod(hh / 60.0, 2.0) - 1.0));
  float m = lit - c * 0.5;
  vec3 rgb;
  if (hh < 60.0)       rgb = vec3(c, xc, 0.0);
  else if (hh < 120.0) rgb = vec3(xc, c, 0.0);
  else if (hh < 180.0) rgb = vec3(0.0, c, xc);
  else if (hh < 240.0) rgb = vec3(0.0, xc, c);
  else if (hh < 300.0) rgb = vec3(xc, 0.0, c);
  else                 rgb = vec3(c, 0.0, xc);
  return floor((rgb + vec3(m)) * 255.0 + 0.5);
}

void main() {
  vec2 px = v_uv * u_res;
  float jsX = floor(px.x);
  float jsY = u_res.y - 1.0 - floor(px.y);

  float value = 0.0;
  float amplitude = 1.0;
  float frequency = 1.0;
  float maxAmp = 0.0;
  for (int o = 0; o < 8; o++) {
    if (o >= u_octaves) break;
    float nx = (jsX / u_scale) * frequency;
    float ny = (jsY / u_scale) * frequency;
    value += sampleNoise(nx, ny, u_seed + o * 1000) * amplitude;
    maxAmp += amplitude;
    amplitude *= 0.5;
    frequency *= 2.0;
  }

  // Worley noise is a distance, from 0 up; the others lie around 0.
  value /= max(1e-6, maxAmp);
  float n = clamp(u_type == 2 ? value : (value + 1.0) * 0.5, 0.0, 1.0);

  vec3 noiseRgb;
  if (u_colorize == 1) {
    noiseRgb = hslToRgb(n * 360.0, 0.8, 0.5);
  } else {
    float v = floor(n * 255.0 + 0.5);
    noiseRgb = vec3(v);
  }

  vec4 src = texture(u_source, vec2((jsX + 0.5) / u_res.x, 1.0 - (jsY + 0.5) / u_res.y));
  vec3 srcRgb = src.rgb * 255.0;
  vec3 outRgb = floor(srcRgb * (1.0 - u_mix) + noiseRgb * u_mix + 0.5);
  fragColor = vec4(clamp(outRgb, 0.0, 255.0) / 255.0, src.a);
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
      "u_type",
      "u_scale",
      "u_octaves",
      "u_seed",
      "u_turn",
      "u_colorize",
      "u_mix",
    ] as const),
  };
  return _cache;
};

export const noiseGeneratorGLAvailable = (): boolean => glAvailable();

export type NoiseType = 0 | 1 | 2;

export const renderNoiseGeneratorGL = (
  source: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  type: NoiseType,
  scale: number,
  octaves: number,
  seed: number,
  frame: number,
  colorize: boolean,
  mix: number,
): HTMLCanvasElement | OffscreenCanvas | null => {
  const ctx = getGLCtx();
  if (!ctx) return null;
  const { gl, canvas } = ctx;
  const cache = initCache(gl);
  const vao = getQuadVAO(gl);
  resizeGLCanvas(canvas, width, height);
  const sourceTex = ensureTexture(gl, "noiseGenerator:source", width, height);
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
      gl.uniform1i(cache.prog.uniforms.u_type, type);
      gl.uniform1f(cache.prog.uniforms.u_scale, scale);
      gl.uniform1i(cache.prog.uniforms.u_octaves, Math.max(1, Math.min(8, Math.round(octaves))));
      gl.uniform1i(cache.prog.uniforms.u_seed, seed | 0);
      gl.uniform1f(cache.prog.uniforms.u_turn, (frame * 0.1) % (Math.PI * 2));
      gl.uniform1i(cache.prog.uniforms.u_colorize, colorize ? 1 : 0);
      gl.uniform1f(cache.prog.uniforms.u_mix, mix);
    },
    vao,
  );
  return readoutToCanvas(canvas, width, height);
};
