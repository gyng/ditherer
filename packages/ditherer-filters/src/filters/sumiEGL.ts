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

const MAX_BLUR = 32;

// Separable gaussian — blurred copy drives the wash intensity so brushy
// regions read as continuous tone instead of noisy pixels.
const GAUSS_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_input;
uniform vec2  u_res;
uniform vec2  u_dir;
uniform float u_sigma;
uniform int   u_radius;
void main() {
  float twoSigmaSq = 2.0 * u_sigma * u_sigma + 1e-6;
  vec4 acc = vec4(0.0);
  float wsum = 0.0;
  for (int k = -u_radius; k <= ${MAX_BLUR}; k++) {
    if (k > u_radius) break;
    float fk = float(k);
    float w = exp(-(fk * fk) / twoSigmaSq);
    vec2 uv = clamp(v_uv + u_dir * fk,
                    vec2(0.5) / u_res,
                    vec2(1.0) - vec2(0.5) / u_res);
    acc += texture(u_input, uv) * w;
    wsum += w;
  }
  fragColor = acc / wsum;
}
`;

// Sumi-e composite: quantize the blurred luminance into N ink-wash bands
// (darker source → more ink), layer Sobel-derived brush-edge strokes on
// top, tint between paper and ink colors, add paper grain.
const SUMIE_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_source;
uniform sampler2D u_blurred;
uniform vec2  u_res;
uniform int   u_washLevels;
uniform float u_washStrength;
uniform float u_washSoftness;
uniform float u_edgeThreshold;
uniform float u_edgeStrength;
uniform vec3  u_inkColor;
uniform vec3  u_paperColor;
uniform float u_grain;
uniform float u_emptiness;
uniform float u_dryness;

float lum(vec3 c) { return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b; }

vec3 samplePx(float sx, float sy) {
  float cx = clamp(floor(sx), 0.0, u_res.x - 1.0);
  float cy = clamp(floor(sy), 0.0, u_res.y - 1.0);
  return texture(u_source, vec2((cx + 0.5) / u_res.x, 1.0 - (cy + 0.5) / u_res.y)).rgb;
}

float sobelMag(float x, float y) {
  float a = lum(samplePx(x-1.0,y-1.0)) * 255.0;
  float b = lum(samplePx(x,   y-1.0)) * 255.0;
  float c = lum(samplePx(x+1.0,y-1.0)) * 255.0;
  float d = lum(samplePx(x-1.0,y    )) * 255.0;
  float f = lum(samplePx(x+1.0,y    )) * 255.0;
  float g = lum(samplePx(x-1.0,y+1.0)) * 255.0;
  float h = lum(samplePx(x,   y+1.0)) * 255.0;
  float iv= lum(samplePx(x+1.0,y+1.0)) * 255.0;
  float gx = (c + 2.0*f + iv) - (a + 2.0*d + g);
  float gy = (g + 2.0*h + iv) - (a + 2.0*b + c);
  return sqrt(gx*gx + gy*gy);
}

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}

float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float washiFormation(vec2 px) {
  float longFiber = vnoise(vec2(px.x / 28.0, px.y / 3.5));
  float crossingFiber = vnoise(vec2(px.x / 5.5 + 31.0, px.y / 17.0 + 11.0));
  float fineFiber = vnoise(vec2(px.x / 12.0 + 23.0, px.y / 2.4 + 5.0));
  float sheet = vnoise(px / 42.0 + vec2(7.0, 19.0));
  return clamp((longFiber - 0.5) * 0.9
    + (crossingFiber - 0.5) * 0.55
    + (fineFiber - 0.5) * 0.35
    + (sheet - 0.5) * 0.2, -1.0, 1.0);
}

void main() {
  vec2 px = v_uv * u_res;
  float x = floor(px.x);
  float y = u_res.y - 1.0 - floor(px.y);

  // Wash from blurred luminance — inverted so dark source = more ink.
  float bl = lum(texture(u_blurred, v_uv).rgb);
  float inverted = clamp((1.0 - bl - u_emptiness) / max(0.92 - u_emptiness, 0.05), 0.0, 1.0);
  // Posterize with smoothstep transitions between bands (softness 0 = hard
  // bands, 1 = continuous). We quantize inverted into washLevels buckets,
  // then soft-step across each bucket boundary.
  float lvls = float(u_washLevels);
  float band = floor(inverted * lvls) / lvls;
  float frac = inverted * lvls - floor(inverted * lvls);
  float soft = max(u_washSoftness * 0.5, 0.001);
  float softEdge = smoothstep(0.5 - soft, 0.5 + soft, frac);
  float wash = band + softEdge / lvls;
  // The darkest wash is black ink, and each pools a little unevenly.
  wash = min(wash * lvls / (lvls - 0.6), 1.0);
  wash *= u_washStrength * mix(0.78, 1.12, vnoise(px / 46.0 + 3.0) * 0.6 + vnoise(px / 13.0) * 0.4);

  // Sobel brush edges — normalized against a 0-442 range (max Sobel for
  // 8-bit). Only strong edges contribute to keep strokes sparse.
  float edgeRaw = sobelMag(x, y) / 442.0;
  float strokeVariation = mix(0.78, 1.12, vnoise(vec2(px.x / 19.0, px.y / 4.5)));
  float edgeInk = smoothstep(u_edgeThreshold, min(1.0, u_edgeThreshold + 0.15), edgeRaw)
    * u_edgeStrength * strokeVariation;
  // A brush that runs dry leaves streaks of paper.
  edgeInk *= mix(1.0, smoothstep(0.25, 0.5, vnoise(vec2(px.x / 9.0, px.y / 1.6)) + 0.35 * vnoise(px / 60.0 + 9.0)), u_dryness);

  float ink = clamp(max(wash, edgeInk), 0.0, 1.0);

  // Bast-fibre paper varies over several spatial scales. Raised fibres resist
  // the wash slightly while the sheet formation also modulates paper tone.
  float fibre = washiFormation(vec2(x, y));
  float resistance = u_grain * (0.08 + 0.3 * (fibre * 0.5 + 0.5));
  ink = clamp(ink * (1.0 - resistance), 0.0, 1.0);

  vec3 paper = clamp(u_paperColor + fibre * u_grain * 0.06, 0.0, 1.0);
  vec3 color = mix(paper, u_inkColor, ink);
  float a = texture(u_source, v_uv).a;
  fragColor = vec4(color, a);
}
`;

type Cache = { gauss: Program; sumie: Program };
let _cache: Cache | null = null;
const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    gauss: linkProgram(gl, GAUSS_FS, ["u_input", "u_res", "u_dir", "u_sigma", "u_radius"] as const),
    sumie: linkProgram(gl, SUMIE_FS, [
      "u_source",
      "u_blurred",
      "u_res",
      "u_washLevels",
      "u_washStrength",
      "u_washSoftness",
      "u_edgeThreshold",
      "u_edgeStrength",
      "u_inkColor",
      "u_paperColor",
      "u_grain",
      "u_emptiness",
      "u_dryness",
    ] as const),
  };
  return _cache;
};

export const sumiEGLAvailable = (): boolean => glAvailable();

export const renderSumiEGL = (
  source: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  brushSoftness: number,
  washLevels: number,
  washStrength: number,
  washSoftness: number,
  edgeThreshold: number,
  edgeStrength: number,
  inkColor: number[],
  paperColor: number[],
  grain: number,
  emptiness: number,
  dryness: number,
): HTMLCanvasElement | OffscreenCanvas | null => {
  const ctx = getGLCtx();
  if (!ctx) return null;
  const { gl, canvas } = ctx;
  const cache = initCache(gl);
  const vao = getQuadVAO(gl);
  const sigma = Math.max(0.1, brushSoftness);
  const radius = Math.min(MAX_BLUR, Math.ceil(sigma * 3));

  resizeGLCanvas(canvas, width, height);
  const sourceTex = ensureTexture(gl, "sumie:source", width, height);
  uploadSourceTexture(gl, sourceTex, source);

  const tempH = ensureTexture(gl, "sumie:tempH", width, height);
  drawPass(
    gl,
    tempH,
    width,
    height,
    cache.gauss,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sourceTex.tex);
      gl.uniform1i(cache.gauss.uniforms.u_input, 0);
      gl.uniform2f(cache.gauss.uniforms.u_res, width, height);
      gl.uniform2f(cache.gauss.uniforms.u_dir, 1 / width, 0);
      gl.uniform1f(cache.gauss.uniforms.u_sigma, sigma);
      gl.uniform1i(cache.gauss.uniforms.u_radius, radius);
    },
    vao,
  );

  const blurTex = ensureTexture(gl, "sumie:blur", width, height);
  drawPass(
    gl,
    blurTex,
    width,
    height,
    cache.gauss,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tempH.tex);
      gl.uniform1i(cache.gauss.uniforms.u_input, 0);
      gl.uniform2f(cache.gauss.uniforms.u_res, width, height);
      gl.uniform2f(cache.gauss.uniforms.u_dir, 0, 1 / height);
      gl.uniform1f(cache.gauss.uniforms.u_sigma, sigma);
      gl.uniform1i(cache.gauss.uniforms.u_radius, radius);
    },
    vao,
  );

  drawPass(
    gl,
    null,
    width,
    height,
    cache.sumie,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sourceTex.tex);
      gl.uniform1i(cache.sumie.uniforms.u_source, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, blurTex.tex);
      gl.uniform1i(cache.sumie.uniforms.u_blurred, 1);
      gl.uniform2f(cache.sumie.uniforms.u_res, width, height);
      gl.uniform1i(
        cache.sumie.uniforms.u_washLevels,
        Math.max(2, Math.min(6, Math.round(washLevels))),
      );
      gl.uniform1f(cache.sumie.uniforms.u_washStrength, washStrength);
      gl.uniform1f(cache.sumie.uniforms.u_washSoftness, washSoftness);
      gl.uniform1f(cache.sumie.uniforms.u_edgeThreshold, edgeThreshold);
      gl.uniform1f(cache.sumie.uniforms.u_edgeStrength, edgeStrength);
      gl.uniform3f(
        cache.sumie.uniforms.u_inkColor,
        inkColor[0] / 255,
        inkColor[1] / 255,
        inkColor[2] / 255,
      );
      gl.uniform3f(
        cache.sumie.uniforms.u_paperColor,
        paperColor[0] / 255,
        paperColor[1] / 255,
        paperColor[2] / 255,
      );
      gl.uniform1f(cache.sumie.uniforms.u_grain, grain);
      gl.uniform1f(cache.sumie.uniforms.u_emptiness, emptiness);
      gl.uniform1f(cache.sumie.uniforms.u_dryness, dryness);
    },
    vao,
  );

  return readoutToCanvas(canvas, width, height);
};
