import { PALETTE_NEAREST_GLSL } from "../palettes/backend";
import {
  drawPass,
  ensureFloatTexture,
  ensureTexture,
  getGLCtx,
  getQuadVAO,
  glAvailable,
  linkProgram,
  readoutToCanvas,
  resizeGLCanvas,
  uploadSourceTexture,
  type Program,
  type TexEntry,
} from "../gl/index";
import { drawGaussianBlur } from "../utils/gaussianBlurPass";
import { sigmaForRadius } from "./opticalConvolutionContracts";

// Unsharp-mask composite of the source and its Gaussian blur:
// out = src + (src - blurred) * strength, gated by |Δ| > threshold*3.
const SHARPEN_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_source;
uniform sampler2D u_blurred;
uniform float u_strength;
uniform float u_threshold;
uniform float u_levels;
${PALETTE_NEAREST_GLSL}

void main() {
  vec4 blurred = texture(u_blurred, v_uv);
  vec4 src = texture(u_source, v_uv);
  vec3 s255 = src.rgb * 255.0;
  vec3 b255 = blurred.rgb * 255.0;
  vec3 d = s255 - b255;
  float diff = abs(d.r) + abs(d.g) + abs(d.b);

  vec3 outRgb;
  if (diff < u_threshold * 3.0) {
    outRgb = s255;
  } else {
    outRgb = clamp(s255 + d * u_strength, 0.0, 255.0);
  }
  vec3 rgb = floor(outRgb + 0.5) / 255.0;
  rgb = nearestRGB(rgb, u_levels);
  fragColor = vec4(rgb, src.a);
}
`;

type Cache = { final: Program };
let _cache: Cache | null = null;

const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    final: linkProgram(gl, SHARPEN_FS, [
      "u_source",
      "u_blurred",
      "u_strength",
      "u_threshold",
      "u_levels",
    ] as const),
  };
  return _cache;
};

export const sharpenGLAvailable = (): boolean => glAvailable();

export const renderSharpenGL = (
  source: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  strength: number,
  radius: number,
  threshold: number,
  levels: number,
): HTMLCanvasElement | OffscreenCanvas | null => {
  const ctx = getGLCtx();
  if (!ctx) return null;
  const { gl, canvas } = ctx;
  const cache = initCache(gl);
  const vao = getQuadVAO(gl);

  const r = Math.max(1, Math.min(20, Math.round(radius)));
  const sigma = sigmaForRadius(r);

  resizeGLCanvas(canvas, width, height);
  const sourceTex = ensureTexture(gl, "sharpen:source", width, height);
  uploadSourceTexture(gl, sourceTex, source);
  const work = (name: string): TexEntry =>
    ensureFloatTexture(gl, name, width, height) ?? ensureTexture(gl, name, width, height);
  const blurred = work("sharpen:blurred");
  const scratch = work("sharpen:scratch");
  drawGaussianBlur(gl, vao, sourceTex, scratch, blurred, width, height, sigma, r);

  drawPass(
    gl,
    null,
    width,
    height,
    cache.final,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sourceTex.tex);
      gl.uniform1i(cache.final.uniforms.u_source, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, blurred.tex);
      gl.uniform1i(cache.final.uniforms.u_blurred, 1);
      gl.uniform1f(cache.final.uniforms.u_strength, strength);
      gl.uniform1f(cache.final.uniforms.u_threshold, threshold);
      gl.uniform1f(cache.final.uniforms.u_levels, levels);
    },
    vao,
  );

  return readoutToCanvas(canvas, width, height);
};
