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
} from "../gl/index";

import { BLUR_H_LUM_FS, BLUR_V_FS } from "../utils/displacementBlur";

// Final pass: sample warp luminance (either source directly or the blurred
// temp), compute displacement (warp - 0.5) * strength, apply to x/y/both, then
// sample source at the displaced pixel. Optional nearest-palette quantise.
export const DISPLACE_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_source;
uniform sampler2D u_warp;    // R channel = warp luminance; when u_useBlurred=0 we ignore and compute from source
uniform int   u_useBlurred;
uniform vec2  u_res;
uniform float u_strength;
uniform int   u_direction;   // 0 X, 1 Y, 2 BOTH
uniform float u_levels;
${PALETTE_NEAREST_GLSL}

vec2 jsUV(float x, float y_js) {
  return vec2((x + 0.5) / u_res.x, 1.0 - (y_js + 0.5) / u_res.y);
}

float warpAt(float x, float y_js) {
  if (u_useBlurred == 1) {
    return texture(u_warp, jsUV(x, y_js)).r;
  }
  vec3 c = texture(u_source, jsUV(x, y_js)).rgb;
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

void main() {
  vec2 px = v_uv * u_res;
  float x = floor(px.x);
  float y_js = u_res.y - 1.0 - floor(px.y);

  float disp = (warpAt(x, y_js) - 0.5) * u_strength;

  float sx = u_direction == 1 ? x : clamp(x + disp, 0.0, u_res.x - 1.0);
  float sy = u_direction == 0 ? y_js : clamp(y_js + disp, 0.0, u_res.y - 1.0);

  vec4 sampled = texture(u_source, jsUV(sx, sy));
  vec3 rgb = sampled.rgb;
  rgb = nearestRGB(rgb, u_levels);
  fragColor = vec4(rgb, sampled.a);
}
`;

type Cache = {
  blurH: Program;
  blurV: Program;
  final: Program;
};
let _cache: Cache | null = null;

const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    blurH: linkProgram(gl, BLUR_H_LUM_FS, ["u_source", "u_res", "u_radius"] as const),
    blurV: linkProgram(gl, BLUR_V_FS, ["u_input", "u_res", "u_radius"] as const),
    final: linkProgram(gl, DISPLACE_FS, [
      "u_source",
      "u_warp",
      "u_useBlurred",
      "u_res",
      "u_strength",
      "u_direction",
      "u_levels",
    ] as const),
  };
  return _cache;
};

export const displaceGLAvailable = (): boolean => glAvailable();

export const DISPLACE_DIR_ID: Record<string, number> = { X: 0, Y: 1, BOTH: 2 };

export const renderDisplaceGL = (
  source: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  strength: number,
  direction: string,
  warpSource: string,
  blurRadius: number,
  levels: number,
): HTMLCanvasElement | OffscreenCanvas | null => {
  const dirId = DISPLACE_DIR_ID[direction];
  if (dirId === undefined) return null;
  const ctx = getGLCtx();
  if (!ctx) return null;
  const { gl, canvas } = ctx;
  const cache = initCache(gl);
  const vao = getQuadVAO(gl);

  const useBlurred = warpSource === "BLURRED";
  const radius = Math.max(1, Math.min(50, Math.round(blurRadius)));

  resizeGLCanvas(canvas, width, height);
  const sourceTex = ensureTexture(gl, "displace:source", width, height);
  uploadSourceTexture(gl, sourceTex, source);

  let warpTex = sourceTex;
  if (useBlurred) {
    // Float where possible, as 8 bits would make steps in a smooth warp.
    const target = (name: string) =>
      ensureFloatTexture(gl, name, width, height) ?? ensureTexture(gl, `${name}8`, width, height);
    const temp1 = target("displace:lumH");
    const temp2 = target("displace:lumHV");
    drawPass(
      gl,
      temp1,
      width,
      height,
      cache.blurH,
      () => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, sourceTex.tex);
        gl.uniform1i(cache.blurH.uniforms.u_source, 0);
        gl.uniform2f(cache.blurH.uniforms.u_res, width, height);
        gl.uniform1i(cache.blurH.uniforms.u_radius, radius);
      },
      vao,
    );
    drawPass(
      gl,
      temp2,
      width,
      height,
      cache.blurV,
      () => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, temp1.tex);
        gl.uniform1i(cache.blurV.uniforms.u_input, 0);
        gl.uniform2f(cache.blurV.uniforms.u_res, width, height);
        gl.uniform1i(cache.blurV.uniforms.u_radius, radius);
      },
      vao,
    );
    warpTex = temp2;
  }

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
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, warpTex.tex);
      gl.uniform1i(cache.final.uniforms.u_warp, 1);
      gl.uniform1i(cache.final.uniforms.u_useBlurred, useBlurred ? 1 : 0);
      gl.uniform2f(cache.final.uniforms.u_res, width, height);
      gl.uniform1f(cache.final.uniforms.u_strength, strength);
      gl.uniform1i(cache.final.uniforms.u_direction, dirId);
      gl.uniform1f(cache.final.uniforms.u_levels, levels);
    },
    vao,
  );

  return readoutToCanvas(canvas, width, height);
};
