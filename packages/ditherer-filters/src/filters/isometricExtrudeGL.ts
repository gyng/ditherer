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

// Each output pixel belongs to the nearest slab along the way back to where it was
// extruded from: distance 0 is the slab's own face, anything further is its side wall.
// Pixels that no slab covers keep the picture behind.
export const IE_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_source;
uniform vec2  u_res;
uniform int   u_depth;
uniform vec2  u_step;          // (stepX, stepY) in JS-y: stepY>0 is down
uniform float u_threshold;     // 0..255
uniform vec3  u_shadowColor;   // 0..1
uniform float u_shadeFalloff;

vec4 sampleJS(float jx, float jy) {
  if (jx < 0.0 || jx >= u_res.x || jy < 0.0 || jy >= u_res.y) return vec4(0.0);
  return texture(u_source, vec2((jx + 0.5) / u_res.x, 1.0 - (jy + 0.5) / u_res.y));
}

void main() {
  vec2 px = v_uv * u_res;
  float ox = floor(px.x);
  float oy = u_res.y - 1.0 - floor(px.y);

  vec4 outCol = sampleJS(ox, oy);
  float depthF = float(u_depth);

  for (int d = 0; d <= 24; d++) {
    if (d > u_depth) break;
    float fd = float(d);
    float sx = ox - u_step.x * fd;
    float sy = oy - u_step.y * fd;
    vec4 srcCol = sampleJS(sx, sy);
    if (srcCol.a == 0.0) continue;
    float lum = (0.2126 * srcCol.r + 0.7152 * srcCol.g + 0.0722 * srcCol.b) * 255.0;
    // A gray right at the threshold may come out a rounding error below it.
    if (lum < u_threshold - 0.01) continue;

    if (d == 0) {
      outCol = srcCol;
    } else {
      float shade = pow(1.0 - fd / (depthF + 1.0), 1.0 - u_shadeFalloff);
      vec3 wall = u_shadowColor * (0.4 + shade * 0.6);
      outCol = vec4(wall, srcCol.a);
    }
    break;
  }

  fragColor = outCol;
}
`;

type Cache = { ie: Program };
let _cache: Cache | null = null;
const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    ie: linkProgram(gl, IE_FS, [
      "u_source",
      "u_res",
      "u_depth",
      "u_step",
      "u_threshold",
      "u_shadowColor",
      "u_shadeFalloff",
    ] as const),
  };
  return _cache;
};

export const isometricExtrudeGLAvailable = (): boolean => glAvailable();

export const renderIsometricExtrudeGL = (
  source: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  depth: number,
  stepX: number,
  stepY: number,
  threshold: number,
  shadowColor: number[],
  shadeFalloff: number,
): HTMLCanvasElement | OffscreenCanvas | null => {
  const ctx = getGLCtx();
  if (!ctx) return null;
  const { gl, canvas } = ctx;
  const cache = initCache(gl);
  const vao = getQuadVAO(gl);

  resizeGLCanvas(canvas, width, height);
  const sourceTex = ensureTexture(gl, "isoExtrude:source", width, height);
  uploadSourceTexture(gl, sourceTex, source);

  drawPass(
    gl,
    null,
    width,
    height,
    cache.ie,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sourceTex.tex);
      gl.uniform1i(cache.ie.uniforms.u_source, 0);
      gl.uniform2f(cache.ie.uniforms.u_res, width, height);
      gl.uniform1i(cache.ie.uniforms.u_depth, Math.min(24, Math.max(0, depth)));
      gl.uniform2f(cache.ie.uniforms.u_step, stepX, stepY);
      gl.uniform1f(cache.ie.uniforms.u_threshold, threshold);
      gl.uniform3f(
        cache.ie.uniforms.u_shadowColor,
        shadowColor[0] / 255,
        shadowColor[1] / 255,
        shadowColor[2] / 255,
      );
      gl.uniform1f(cache.ie.uniforms.u_shadeFalloff, shadeFalloff);
    },
    vao,
  );

  return readoutToCanvas(canvas, width, height);
};
