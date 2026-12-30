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

// Per-channel posterise. Matches the JS reference's two-round-trip
// quantisation math (round to nearest band, then round to integer).
const FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform float u_steps;

void main() {
  vec4 c = texture(u_source, v_uv);
  uint steps = uint(u_steps);
  uvec3 level = uvec3(floor(c.rgb * u_steps + 0.5));
  fragColor = vec4(vec3((level * 255u + steps / 2u) / steps) / 255.0, c.a);
}
`;

type Cache = { prog: Program };
let _cache: Cache | null = null;
const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = { prog: linkProgram(gl, FS, ["u_source", "u_steps"] as const) };
  return _cache;
};

export const posterizeGLAvailable = (): boolean => glAvailable();

export const renderPosterizeGL = (
  source: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  levels: number,
): HTMLCanvasElement | OffscreenCanvas | null => {
  const ctx = getGLCtx();
  if (!ctx) return null;
  const { gl, canvas } = ctx;
  const cache = initCache(gl);
  const vao = getQuadVAO(gl);
  resizeGLCanvas(canvas, width, height);
  const sourceTex = ensureTexture(gl, "posterize:source", width, height);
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
      gl.uniform1i(cache.prog.uniforms.u_source, 0);
      gl.uniform1f(cache.prog.uniforms.u_steps, Math.max(1, Math.round(levels) - 1));
    },
    vao,
  );
  return readoutToCanvas(canvas, width, height);
};
