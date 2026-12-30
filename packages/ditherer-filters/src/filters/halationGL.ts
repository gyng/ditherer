import { SRGB_GLSL } from "./opticalConvolutionContracts";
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

// Halation is light that passes the emulsion, returns from the back of the film
// base and exposes the layers again from behind, the red one first. Each layer
// only answers to its own part of the light, so a blue or green lamp has hardly
// any red halo and a red one has a strong one. All of it is linear light.
const EXTRACT_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform float u_threshold;   // sRGB 0..1
uniform vec3  u_tint;        // sRGB 0..1
${SRGB_GLSL}
void main() {
  vec3 lin = oc_srgbToLinear(texture(u_source, v_uv).rgb);
  float tLin = oc_srgbToLinear(vec3(u_threshold)).r;
  // How much of the returning light each layer gets. White gives the tint, a little paler.
  vec3 share = mix(oc_srgbToLinear(u_tint), vec3(1.0), 0.3);
  vec3 extracted = max(vec3(0.0), lin - tLin) * share;
  fragColor = vec4(extracted, 1.0);
}
`;

// Screen blend the halation glow over the source, in LINEAR light — the screen
// operator 1-(1-a)*(1-b) models light addition, which is only physical on
// linear radiances. Using screen rather than additive prevents highlights
// clipping to pure white — the bleed looks red-ish even in already-bright
// regions. The glow (u_halation) is already linear from the extract/blur tail.
const COMPOSITE_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform sampler2D u_halation;
uniform float u_strength;
${SRGB_GLSL}
void main() {
  vec4 s = texture(u_source, v_uv);
  vec3 sLin = oc_srgbToLinear(s.rgb);
  vec3 h = texture(u_halation, v_uv).rgb * u_strength;
  vec3 screen = vec3(1.0) - (vec3(1.0) - sLin) * (vec3(1.0) - h);
  fragColor = vec4(oc_linearToSrgb(clamp(screen, 0.0, 1.0)), s.a);
}
`;

type Cache = { extract: Program; composite: Program };
let _cache: Cache | null = null;
const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    extract: linkProgram(gl, EXTRACT_FS, ["u_source", "u_threshold", "u_tint"] as const),
    composite: linkProgram(gl, COMPOSITE_FS, ["u_source", "u_halation", "u_strength"] as const),
  };
  return _cache;
};

export const halationGLAvailable = (): boolean => glAvailable();

export const renderHalationGL = (
  source: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  radius: number,
  threshold: number, // 0..255
  strength: number,
  tint: number[], // 0..255
): HTMLCanvasElement | OffscreenCanvas | null => {
  const ctx = getGLCtx();
  if (!ctx) return null;
  const { gl, canvas } = ctx;
  const cache = initCache(gl);
  const vao = getQuadVAO(gl);

  const sigma = Math.max(1, radius);

  resizeGLCanvas(canvas, width, height);
  const sourceTex = ensureTexture(gl, "halation:source", width, height);
  uploadSourceTexture(gl, sourceTex, source);

  // The extracted highlights and their blurs hold linear-light energy; use
  // RGBA16F where available so the smooth glow tail does not band, falling
  // back to 8-bit.
  const linTex = (name: string): TexEntry =>
    ensureFloatTexture(gl, name, width, height) ?? ensureTexture(gl, name, width, height);

  const extractTex = linTex("halation:extract");
  drawPass(
    gl,
    extractTex,
    width,
    height,
    cache.extract,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sourceTex.tex);
      gl.uniform1i(cache.extract.uniforms.u_source, 0);
      gl.uniform1f(cache.extract.uniforms.u_threshold, threshold / 255);
      gl.uniform3f(cache.extract.uniforms.u_tint, tint[0] / 255, tint[1] / 255, tint[2] / 255);
    },
    vao,
  );

  const blurTex = linTex("halation:blurV");
  drawGaussianBlur(gl, vao, extractTex, linTex("halation:blurH"), blurTex, width, height, sigma);

  drawPass(
    gl,
    null,
    width,
    height,
    cache.composite,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sourceTex.tex);
      gl.uniform1i(cache.composite.uniforms.u_source, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, blurTex.tex);
      gl.uniform1i(cache.composite.uniforms.u_halation, 1);
      gl.uniform1f(cache.composite.uniforms.u_strength, strength);
    },
    vao,
  );

  return readoutToCanvas(canvas, width, height);
};
