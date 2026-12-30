import {
  drawPass,
  ensureTexture,
  getGLCtx,
  getQuadVAO,
  glUnavailableStub,
  linkProgram,
  readoutToCanvas,
  resizeGLCanvas,
  uploadSourceTexture,
  type Program,
} from "../gl/index";
import type { FilterCanvas } from "../filters/types";

/** What every shader here can use. The WebGPU version translates it with the shader. */
export const HISTORY_GLSL = `
vec3 toLight(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
vec3 toScreen(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
`;

/** `at(p)` and `was(p)` read this picture and the last one, with p in pixels from the top left. */
const HEAD = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform sampler2D u_last;
uniform vec2 u_res;
uniform float u_hasLast;
uniform float u_frame;
vec4 look(sampler2D s, vec2 p) {
  vec2 q = clamp(floor(p), vec2(0.0), u_res - 1.0) + 0.5;
  return texture(s, vec2(q.x, u_res.y - q.y) / u_res);
}
vec4 at(vec2 p) { return look(u_source, p); }
vec4 was(vec2 p) { return u_hasLast > 0.5 ? look(u_last, p) : at(p); }
${HISTORY_GLSL}`;
const MAIN = `
void main() {
  vec2 p = floor(vec2(v_uv.x, 1.0 - v_uv.y) * u_res) + 0.5;
  fragColor = vec4(clamp(shade(p), 0.0, 1.0), at(p).a);
}`;

const programs = new Map<string, Program>();

/** Draws GLSL with `vec3 shade(vec2 p)` over a picture and the one before it. */
export function historyPass(
  name: string,
  shader: string,
  input: FilterCanvas,
  last: Uint8ClampedArray | null | undefined,
  values: Record<string, number>,
  frame: number,
) {
  const { width, height } = input;
  const context = getGLCtx();
  if (!context) return glUnavailableStub(width, height);
  const { gl, canvas } = context;
  const keys = Object.keys(values);
  let program = programs.get(name);
  if (!program) {
    const source = HEAD + keys.map((k) => `uniform float ${k};\n`).join("") + shader + MAIN;
    const names = ["u_source", "u_last", "u_res", "u_hasLast", "u_frame", ...keys];
    programs.set(name, (program = linkProgram(gl, source, names)));
  }
  const { uniforms } = program;
  resizeGLCanvas(canvas, width, height);
  const source = ensureTexture(gl, `${name}:source`, width, height);
  uploadSourceTexture(gl, source, input);
  const before = ensureTexture(gl, `${name}:last`, width, height);
  const hasLast = last?.length === width * height * 4;
  if (hasLast) {
    gl.bindTexture(gl.TEXTURE_2D, before.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, last);
  }
  drawPass(
    gl,
    null,
    width,
    height,
    program,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, source.tex);
      gl.uniform1i(uniforms.u_source ?? null, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, hasLast ? before.tex : source.tex);
      gl.uniform1i(uniforms.u_last ?? null, 1);
      gl.uniform2f(uniforms.u_res ?? null, width, height);
      gl.uniform1f(uniforms.u_hasLast ?? null, hasLast ? 1 : 0);
      gl.uniform1f(uniforms.u_frame ?? null, frame);
      for (const key of keys) gl.uniform1f(uniforms[key] ?? null, values[key]);
    },
    getQuadVAO(gl),
  );
  return readoutToCanvas(canvas, width, height) ?? input;
}
