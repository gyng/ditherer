import { PALETTE_NEAREST_GLSL } from "../palettes/backend";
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

// Brown-Conrady radial lens distortion. For each output pixel we invert the
// forward distortion model r_dst = r_src * (1 + k1·r² + k2·r⁴) and sample the
// source at the inverted radius.
export const LENS_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_source;
uniform vec2  u_res;
uniform float u_k1;
uniform float u_k2;
uniform float u_zoom;
uniform float u_levels;
${PALETTE_NEAREST_GLSL}
uniform float u_rFold;   // where the lens folds the picture back on itself

// Newton steps, with a bracket for when one would leave the part before the fold.
float invertRadius(float rDst) {
  float lo = 0.0;
  float hi = u_rFold;
  float r = min(rDst, 0.5 * u_rFold);
  for (int n = 0; n < 12; n++) {
    float r2 = r * r;
    float r4 = r2 * r2;
    float f = r * (1.0 + u_k1 * r2 + u_k2 * r4) - rDst;
    if (abs(f) < 1e-6) break;
    if (f > 0.0) hi = r;
    else lo = r;
    float next = r - f / (1.0 + 3.0 * u_k1 * r2 + 5.0 * u_k2 * r4);
    r = next > lo && next < hi ? next : 0.5 * (lo + hi);
  }
  return r;
}

void main() {
  vec2 px = v_uv * u_res;
  float x = floor(px.x);
  float y = u_res.y - 1.0 - floor(px.y);

  float cx = (u_res.x - 1.0) * 0.5;
  float cy = (u_res.y - 1.0) * 0.5;
  float norm = 2.0 / max(u_res.x, u_res.y);

  float dx = (x - cx) * norm / u_zoom;
  float dy = (y - cy) * norm / u_zoom;
  float rDst = sqrt(dx * dx + dy * dy);
  float rSrc = invertRadius(rDst);
  float scale = rDst > 0.0 ? rSrc / rDst : 1.0;
  float sx = cx + dx * scale / norm;
  float sy = cy + dy * scale / norm;

  // Black outside the picture and past the fold, with a smooth edge.
  float inside = clamp(min(min(sx, u_res.x - 1.0 - sx), min(sy, u_res.y - 1.0 - sy)) + 1.0, 0.0, 1.0);
  float f2 = u_rFold * u_rFold;
  float rEnd = u_rFold * (1.0 + u_k1 * f2 + u_k2 * f2 * f2);
  inside *= clamp((rEnd - rDst) / norm * u_zoom + 0.5, 0.0, 1.0);

  vec2 uv = vec2((sx + 0.5) / u_res.x, 1.0 - (sy + 0.5) / u_res.y);
  vec4 sampled = mix(vec4(0.0, 0.0, 0.0, 1.0), texture(u_source, uv), inside);
  vec3 rgb = sampled.rgb;
  rgb = nearestRGB(rgb, u_levels);
  fragColor = vec4(rgb, sampled.a);
}
`;

type Cache = { prog: Program };
let _cache: Cache | null = null;

const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    prog: linkProgram(gl, LENS_FS, [
      "u_source",
      "u_res",
      "u_k1",
      "u_k2",
      "u_zoom",
      "u_levels",
      "u_rFold",
    ] as const),
  };
  return _cache;
};

/** The smallest radius at which r(1 + k1 r² + k2 r⁴) stops growing. */
export const foldRadius = (k1: number, k2: number): number => {
  // 1 + 3 k1 s + 5 k2 s² = 0, with s = r².
  const a = 5 * k2;
  const b = 3 * k1;
  const root = b * b - 4 * a;
  const farthest = 1e3;
  if (root < 0) return farthest;
  const s = -b + Math.sqrt(root);
  const inner = 2 / s;
  return inner > 0 && Number.isFinite(inner) ? Math.min(farthest, Math.sqrt(inner)) : farthest;
};

export const lensDistortionGLAvailable = (): boolean => glAvailable();

export const renderLensDistortionGL = (
  source: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  k1: number,
  k2: number,
  zoom: number,
  levels: number,
): HTMLCanvasElement | OffscreenCanvas | null => {
  const ctx = getGLCtx();
  if (!ctx) return null;
  const { gl, canvas } = ctx;
  const cache = initCache(gl);
  const vao = getQuadVAO(gl);

  resizeGLCanvas(canvas, width, height);
  const sourceTex = ensureTexture(gl, "lensDistortion:source", width, height);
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
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.uniform1i(cache.prog.uniforms.u_source, 0);
      gl.uniform2f(cache.prog.uniforms.u_res, width, height);
      gl.uniform1f(cache.prog.uniforms.u_k1, k1);
      gl.uniform1f(cache.prog.uniforms.u_k2, k2);
      gl.uniform1f(cache.prog.uniforms.u_zoom, zoom);
      gl.uniform1f(cache.prog.uniforms.u_levels, levels);
      gl.uniform1f(cache.prog.uniforms.u_rFold, foldRadius(k1, k2));
    },
    vao,
  );

  return readoutToCanvas(canvas, width, height);
};
