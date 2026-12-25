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

// Colors are weighted by their alpha while they are blurred, or the black that a
// transparent pixel holds would darken the edges of what is opaque.
const ALPHA_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_input;
uniform bool u_weigh;     // true: rgb * a, false: back again
void main() {
  vec4 c = texture(u_input, v_uv);
  vec3 rgb = u_weigh ? c.rgb * c.a : c.a > 0.0 ? c.rgb / c.a : vec3(0.0);
  fragColor = vec4(rgb, c.a);
}
`;

type Cache = { prog: Program };
let _cache: Cache | null = null;

const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = { prog: linkProgram(gl, ALPHA_FS, ["u_input", "u_weigh"] as const) };
  return _cache;
};

export const gaussianBlurGLAvailable = (): boolean => glAvailable();

export const renderGaussianBlurGL = (
  source: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  sigma: number,
): HTMLCanvasElement | OffscreenCanvas | null => {
  const ctx = getGLCtx();
  if (!ctx) return null;
  const { gl, canvas } = ctx;
  const { prog } = initCache(gl);
  const vao = getQuadVAO(gl);

  resizeGLCanvas(canvas, width, height);

  const inputEntry = ensureTexture(gl, "gauss:input", width, height);
  uploadSourceTexture(gl, inputEntry, source);
  const work = (name: string): TexEntry =>
    ensureFloatTexture(gl, name, width, height) ?? ensureTexture(gl, name, width, height);
  const weighed = work("gauss:weighed");
  const blurred = work("gauss:blurred");

  const alphaPass = (from: TexEntry, to: TexEntry | null, weigh: boolean) =>
    drawPass(
      gl,
      to,
      width,
      height,
      prog,
      () => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, from.tex);
        gl.uniform1i(prog.uniforms.u_input, 0);
        gl.uniform1i(prog.uniforms.u_weigh, weigh ? 1 : 0);
      },
      vao,
    );
  alphaPass(inputEntry, weighed, true);
  drawGaussianBlur(gl, vao, weighed, work("gauss:scratch"), blurred, width, height, sigma);
  alphaPass(blurred, null, false);

  return readoutToCanvas(canvas, width, height);
};
