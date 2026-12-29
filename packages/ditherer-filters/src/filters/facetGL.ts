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

// Jittered-grid Voronoi facets. Each fragment scans the 3×3 grid
// neighbourhood to find its nearest + second-nearest seed and either
// paints the seam (|d1−d2| < seamWidth) or samples the seed's colour
// from source.
//
// CENTER fill: samples raw source at the seed's exact position. Exact
// match of the JS reference's CENTER mode.
//
// AVERAGE fill: the JS averages the Voronoi cell. Without atomics we
// approximate this by pre-blurring source with a separable box filter
// of radius facetSize/2 before the facet pass — each blurred pixel
// is the mean of a facetSize×facetSize window, close to the true
// cell mean for low jitter. For extreme jitter the approximation
// drifts; document and accept.
//
// JS uses a stateful mulberry32 seeded once and iterated across all
// cells; we use a per-cell uint32 hash instead, so exact seed
// positions differ but the facet character is preserved.
const BLUR_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_input;
uniform vec2  u_res;
uniform vec2  u_dir;     // (1/W, 0) or (0, 1/H)
uniform int   u_radius;  // capped at 32
uniform int   u_inputPremultiplied;

void main() {
  vec4 acc = vec4(0.0);
  float cnt = 0.0;
  for (int k = 0; k <= 64; k++) {
    if (k > 2 * u_radius) break;
    vec2 uv = clamp(v_uv + u_dir * float(k - u_radius),
                    vec2(0.5) / u_res, vec2(1.0) - vec2(0.5) / u_res);
    vec4 sampleColor = texture(u_input, uv);
    if (u_inputPremultiplied == 0) sampleColor.rgb *= sampleColor.a;
    acc += sampleColor;
    cnt += 1.0;
  }
  fragColor = acc / max(1.0, cnt);
}
`;

const FACET_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform vec2  u_res;
uniform float u_facetSize;
uniform float u_jitter;
uniform float u_seamWidth;
uniform vec3  u_lineColor;   // 0..255
uniform uint  u_seed;
uniform int   u_sourcePremultiplied;

uint hashU(int x, int y, int axis) {
  uint h = u_seed
    + uint(x + 1024) * 374761393u
    + uint(y + 1024) * 668265263u
    + uint(axis) * 0xC2B2AE35u;
  h = (h ^ (h >> 13u)) * 1274126177u;
  return h ^ (h >> 16u);
}

float hashF01(int x, int y, int axis) {
  return float(hashU(x, y, axis)) / 4294967296.0;
}

vec2 seedPos(int gx, int gy) {
  float ox = (hashF01(gx, gy, 0) - 0.5) * u_facetSize * u_jitter;
  float oy = (hashF01(gx, gy, 1) - 0.5) * u_facetSize * u_jitter;
  return vec2((float(gx) + 0.5) * u_facetSize + ox,
              (float(gy) + 0.5) * u_facetSize + oy);
}

float distanceSquared(vec2 point, vec2 seed) {
  vec2 d = point - seed;
  return d.x * d.x + d.y * d.y;
}

void main() {
  // fwidth may use one row and column for a whole quad. Measure the two
  // neighbors of this pixel explicitly, sharing its seed calculations.
  ivec2 px = ivec2(v_uv * u_res);
  ivec2 adjacent = px ^ ivec2(1);
  vec2 here = vec2(px.x, u_res.y - 1.0 - float(px.y));
  vec2 pair = vec2(adjacent.x, u_res.y - 1.0 - float(adjacent.y));
  ivec2 cell = ivec2(floor(here / u_facetSize));
  ivec2 other = ivec2(floor(pair / u_facetSize));

  vec3 bestDist = vec3(1e30);
  vec3 secondDist = vec3(1e30);
  vec2  bestSeed = vec2(0.0);

  for (int dy = -1; dy <= 1; dy++) {
    for (int dx = -1; dx <= 1; dx++) {
      vec2 s = seedPos(cell.x + dx, cell.y + dy);
      vec3 dd = vec3(distanceSquared(here, s));
      if (u_seamWidth > 0.0) {
        vec2 sx = cell.x == other.x ? s : seedPos(other.x + dx, cell.y + dy);
        vec2 sy = cell.y == other.y ? s : seedPos(cell.x + dx, other.y + dy);
        dd.y = distanceSquared(vec2(pair.x, here.y), sx);
        dd.z = distanceSquared(vec2(here.x, pair.y), sy);
      }
      if (dd.x < bestDist.x) bestSeed = s;
      secondDist = min(secondDist, max(bestDist, dd));
      bestDist = min(bestDist, dd);
    }
  }

  vec3 border = (sqrt(secondDist) - sqrt(bestDist)) * 0.5;

  float sx = clamp(bestSeed.x, 0.0, u_res.x - 1.0);
  float sy = clamp(bestSeed.y, 0.0, u_res.y - 1.0);
  // Choose the texel before the sampler can round a near-boundary UV.
  vec2 uv = vec2((sx + 0.5) / u_res.x, 1.0 - (sy + 0.5) / u_res.y);
  vec4 sampled = texelFetch(u_source, ivec2(uv * u_res), 0);
  if (u_sourcePremultiplied == 1) {
    sampled.rgb = sampled.a > 0.00001 ? sampled.rgb / sampled.a : vec3(0.0);
  }

  float seam = 0.0;
  if (u_seamWidth > 0.0) {
    float aa = max(abs(border.x - border.y) + abs(border.x - border.z), 0.5);
    seam = 1.0 - smoothstep(u_seamWidth - aa, u_seamWidth + aa, border.x);
  }
  vec3 outRgb = mix(sampled.rgb, clamp(u_lineColor / 255.0, 0.0, 1.0), seam);
  fragColor = vec4(clamp(outRgb, 0.0, 1.0), sampled.a);
}
`;

type Cache = { facet: Program; blur: Program };
let _cache: Cache | null = null;
const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    facet: linkProgram(gl, FACET_FS, [
      "u_source",
      "u_res",
      "u_facetSize",
      "u_jitter",
      "u_seamWidth",
      "u_lineColor",
      "u_seed",
      "u_sourcePremultiplied",
    ] as const),
    blur: linkProgram(gl, BLUR_FS, [
      "u_input",
      "u_res",
      "u_dir",
      "u_radius",
      "u_inputPremultiplied",
    ] as const),
  };
  return _cache;
};

export const facetGLAvailable = (): boolean => glAvailable();

export const renderFacetGL = (
  source: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  facetSize: number,
  jitter: number,
  seamWidth: number,
  lineColor: [number, number, number],
  averageMode: boolean,
  seed: number,
): HTMLCanvasElement | OffscreenCanvas | null => {
  const ctx = getGLCtx();
  if (!ctx) return null;
  const { gl, canvas } = ctx;
  const cache = initCache(gl);
  const vao = getQuadVAO(gl);
  resizeGLCanvas(canvas, width, height);

  const sourceTex = ensureTexture(gl, "facet:source", width, height);
  uploadSourceTexture(gl, sourceTex, source);

  // AVERAGE mode: pre-blur source with a separable box filter, radius =
  // facetSize/2. The facet pass then samples the blurred texture at the
  // seed position, giving a cell-mean approximation.
  let sampleTex = sourceTex.tex;
  if (averageMode) {
    const blurR = Math.max(1, Math.min(32, Math.round(facetSize / 2)));
    const tempH = ensureTexture(gl, "facet:blurH", width, height);
    const tempV = ensureTexture(gl, "facet:blurV", width, height);
    drawPass(
      gl,
      tempH,
      width,
      height,
      cache.blur,
      () => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, sourceTex.tex);
        gl.uniform1i(cache.blur.uniforms.u_input, 0);
        gl.uniform2f(cache.blur.uniforms.u_res, width, height);
        gl.uniform2f(cache.blur.uniforms.u_dir, 1 / width, 0);
        gl.uniform1i(cache.blur.uniforms.u_radius, blurR);
        gl.uniform1i(cache.blur.uniforms.u_inputPremultiplied, 0);
      },
      vao,
    );
    drawPass(
      gl,
      tempV,
      width,
      height,
      cache.blur,
      () => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tempH.tex);
        gl.uniform1i(cache.blur.uniforms.u_input, 0);
        gl.uniform2f(cache.blur.uniforms.u_res, width, height);
        gl.uniform2f(cache.blur.uniforms.u_dir, 0, 1 / height);
        gl.uniform1i(cache.blur.uniforms.u_radius, blurR);
        gl.uniform1i(cache.blur.uniforms.u_inputPremultiplied, 1);
      },
      vao,
    );
    sampleTex = tempV.tex;
  }

  const normalizedSeed = Number.isFinite(seed) ? Math.max(0, Math.round(seed)) >>> 0 : 1;
  drawPass(
    gl,
    null,
    width,
    height,
    cache.facet,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sampleTex);
      gl.uniform1i(cache.facet.uniforms.u_source, 0);
      gl.uniform2f(cache.facet.uniforms.u_res, width, height);
      gl.uniform1f(cache.facet.uniforms.u_facetSize, facetSize);
      gl.uniform1f(cache.facet.uniforms.u_jitter, jitter);
      gl.uniform1f(cache.facet.uniforms.u_seamWidth, seamWidth);
      gl.uniform3f(cache.facet.uniforms.u_lineColor, lineColor[0], lineColor[1], lineColor[2]);
      gl.uniform1ui(cache.facet.uniforms.u_seed, normalizedSeed || 1);
      gl.uniform1i(cache.facet.uniforms.u_sourcePremultiplied, averageMode ? 1 : 0);
    },
    vao,
  );
  return readoutToCanvas(canvas, width, height);
};
