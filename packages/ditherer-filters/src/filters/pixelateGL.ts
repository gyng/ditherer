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

// One pass: finds the block of each pixel and mixes 8 by 8 samples from all over it.
const FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform vec2  u_res;
uniform vec2  u_downRes;

uniform bool u_linearize;
vec3 toLight(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
vec3 toScreen(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(max(c, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

void main() {
  vec2 px = v_uv * u_res;
  float jsX = floor(px.x);
  float jsY = u_res.y - 1.0 - floor(px.y);

  // Which downscaled cell does this pixel sit in? (floor-scale matches
  // the JS drawImage-up step: (x * downW / W) floored.)
  float dx = floor(min(u_downRes.x - 1.0, jsX * u_downRes.x / u_res.x));
  float dy = floor(min(u_downRes.y - 1.0, jsY * u_downRes.y / u_res.y));

  // The mean of the whole cell: one pixel of it would be noise. Transparent pixels have no color.
  vec2 cell = u_res / u_downRes;
  vec4 total = vec4(0.0);
  for (int j = 0; j < 8; j++) {
    for (int i = 0; i < 8; i++) {
      vec2 at = floor((vec2(dx, dy) + (vec2(float(i), float(j)) + 0.5) / 8.0) * cell);
      at = min(at, u_res - 1.0);
      vec4 taken = texelFetch(u_source, ivec2(at.x, u_res.y - 1.0 - at.y), 0);
      total += vec4((u_linearize ? toLight(taken.rgb) : taken.rgb) * taken.a, taken.a);
    }
  }
  vec3 color = total.a > 0.0 ? total.rgb / total.a : vec3(0.0);
  fragColor = vec4(u_linearize ? toScreen(color) : color, total.a / 64.0);
}
`;

type Cache = { prog: Program };
let _cache: Cache | null = null;
const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    prog: linkProgram(gl, FS, ["u_source", "u_res", "u_downRes", "u_linearize"] as const),
  };
  return _cache;
};

export const pixelateGLAvailable = (): boolean => glAvailable();

export const renderPixelateGL = (
  source: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  downW: number,
  downH: number,
  linearize = false,
): HTMLCanvasElement | OffscreenCanvas | null => {
  const ctx = getGLCtx();
  if (!ctx) return null;
  const { gl, canvas } = ctx;
  const cache = initCache(gl);
  const vao = getQuadVAO(gl);
  resizeGLCanvas(canvas, width, height);
  const sourceTex = ensureTexture(gl, "pixelate:source", width, height);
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
      gl.uniform2f(cache.prog.uniforms.u_res, width, height);
      gl.uniform2f(cache.prog.uniforms.u_downRes, Math.max(1, downW), Math.max(1, downH));
      gl.uniform1i(cache.prog.uniforms.u_linearize, linearize ? 1 : 0);
    },
    vao,
  );
  return readoutToCanvas(canvas, width, height);
};
