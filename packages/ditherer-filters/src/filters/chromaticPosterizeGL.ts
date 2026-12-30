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

// Convert the chosen level to a byte using integer half-up rounding.
const FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform vec3 u_levels;   // R, G, B quantization levels

float quantize(float v, float levels) {
  uint steps = uint(max(1.0, floor(levels + 0.5) - 1.0));
  uint level = uint(floor(v * float(steps) + 0.5));
  return float((level * 255u + steps / 2u) / steps) / 255.0;
}

void main() {
  vec4 c = texture(u_source, v_uv);
  fragColor = vec4(
    quantize(c.r, u_levels.x),
    quantize(c.g, u_levels.y),
    quantize(c.b, u_levels.z),
    c.a
  );
}
`;

type Cache = { prog: Program };
let _cache: Cache | null = null;
const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = { prog: linkProgram(gl, FS, ["u_source", "u_levels"] as const) };
  return _cache;
};

export const chromaticPosterizeGLAvailable = (): boolean => glAvailable();

export const renderChromaticPosterizeGL = (
  source: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  levelsR: number,
  levelsG: number,
  levelsB: number,
): HTMLCanvasElement | OffscreenCanvas | null => {
  const ctx = getGLCtx();
  if (!ctx) return null;
  const { gl, canvas } = ctx;
  const cache = initCache(gl);
  const vao = getQuadVAO(gl);
  resizeGLCanvas(canvas, width, height);
  const sourceTex = ensureTexture(gl, "chromaticPosterize:source", width, height);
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
      gl.uniform3f(cache.prog.uniforms.u_levels, levelsR, levelsG, levelsB);
    },
    vao,
  );
  return readoutToCanvas(canvas, width, height);
};
