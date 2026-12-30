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
import { SRGB_GLSL } from "./opticalConvolutionContracts";

// Directional line integrator: averages `length + 1` bilinear samples along
// the (cos angle, sin angle) direction, clamped to the source edges via
// CLAMP_TO_EDGE. GL_LINEAR provides the bilinear filtering the JS reference
// implements by hand. This is a physical line integral of light, so each
// sRGB sample is linearized before accumulating and the average is
// re-encoded to sRGB before quantisation/output; alpha is not blurred, the
// centre tap's alpha carries through untouched.
const MOTION_BLUR_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_source;
uniform vec2  u_res;
uniform float u_dx;
uniform float u_dy;
uniform int   u_length;
uniform float u_levels;
${PALETTE_NEAREST_GLSL}
${SRGB_GLSL}

void main() {
  // Work in JS-y pixel space throughout so dy = sin(angle) has the same sign
  // convention as the CPU reference (angle=90 → blur downward in display).
  vec2 px = v_uv * u_res;
  float baseX = floor(px.x) + 0.5;
  float baseY = u_res.y - 0.5 - floor(px.y);

  vec3 accLin = vec3(0.0);
  // Odd lengths have two middle taps, neither at the center itself.
  float centerAlpha = texelFetch(u_source, ivec2(px), 0).a;
  for (int j = 0; j <= 50; j++) {
    if (j > u_length) break;
    float t = float(j) - 0.5 * float(u_length);
    float sx = baseX + t * u_dx;
    float sy = baseY + t * u_dy;
    vec2 uv = vec2(sx / u_res.x, 1.0 - sy / u_res.y);
    vec4 c = texture(u_source, clamp(uv, vec2(0.0), vec2(1.0)));
    accLin += oc_srgbToLinear(c.rgb);
  }

  vec3 outLin = accLin / float(u_length + 1);
  vec3 rgb = oc_linearToSrgb(outLin);
  rgb = nearestRGB(rgb, u_levels);
  fragColor = vec4(rgb, centerAlpha);
}
`;

type Cache = { prog: Program };
let _cache: Cache | null = null;

const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    prog: linkProgram(gl, MOTION_BLUR_FS, [
      "u_source",
      "u_res",
      "u_dx",
      "u_dy",
      "u_length",
      "u_levels",
    ] as const),
  };
  return _cache;
};

export const motionBlurGLAvailable = (): boolean => glAvailable();

export const renderMotionBlurGL = (
  source: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  angle: number,
  length: number,
  levels: number,
): HTMLCanvasElement | OffscreenCanvas | null => {
  const ctx = getGLCtx();
  if (!ctx) return null;
  const { gl, canvas } = ctx;
  const cache = initCache(gl);
  const vao = getQuadVAO(gl);

  const rad = (angle * Math.PI) / 180;
  const dx = Math.cos(rad);
  const dy = Math.sin(rad);

  resizeGLCanvas(canvas, width, height);
  const sourceTex = ensureTexture(gl, "motionBlur:source", width, height);
  uploadSourceTexture(gl, sourceTex, source);
  gl.bindTexture(gl.TEXTURE_2D, sourceTex.tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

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
      gl.uniform1f(cache.prog.uniforms.u_dx, dx);
      gl.uniform1f(cache.prog.uniforms.u_dy, dy);
      gl.uniform1i(cache.prog.uniforms.u_length, length);
      gl.uniform1f(cache.prog.uniforms.u_levels, levels);
    },
    vao,
  );

  return readoutToCanvas(canvas, width, height);
};
