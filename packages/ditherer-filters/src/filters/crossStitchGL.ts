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

// Cross-stitch tile pattern: average the picture over each tile and draw two
// diagonal threads across it, the second over the first, with a round shade.
// Between the threads lies the fabric.
const FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform vec2  u_res;
uniform float u_stitchSize;
uniform float u_gapBetween;
uniform int   u_threadMode;   // 0 = source, 1 = palette-mapped — palette pass applied after readout
uniform vec3  u_fabricColor;  // 0..255

void main() {
  vec2 px = v_uv * u_res;
  float jsX = floor(px.x);
  float jsY = u_res.y - 1.0 - floor(px.y);

  // Which tile?
  float cx = floor(jsX / u_stitchSize) * u_stitchSize;
  float cy = floor(jsY / u_stitchSize) * u_stitchSize;

  float startX = cx + u_gapBetween;
  float endX   = min(u_res.x, cx + u_stitchSize - u_gapBetween);
  float startY = cy + u_gapBetween;
  float endY   = min(u_res.y, cy + u_stitchSize - u_gapBetween);

  if (jsX < startX || jsX >= endX || jsY < startY || jsY >= endY) {
    fragColor = vec4(u_fabricColor / 255.0, texture(u_source, v_uv).a);
    return;
  }

  vec4 sum = vec4(0.0);
  for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
    vec2 at = min(floor(vec2(cx, cy) + (vec2(i, j) + 0.5) * u_stitchSize / 4.0), u_res - 1.0);
    vec4 c = texture(u_source, vec2((at.x + 0.5) / u_res.x, 1.0 - (at.y + 0.5) / u_res.y));
    sum += vec4(c.rgb * c.a, c.a);
  }
  // No stitch where there is no picture.
  float stitched = clamp(sum.a / 16.0, 0.0, 1.0);
  vec3 thread = sum.a > 0.0 ? sum.rgb / sum.a : u_fabricColor / 255.0;

  float localX = jsX - cx;
  float localY = jsY - cy;
  float d1 = abs(localX - localY) * 0.70710678;
  float d2 = abs(localX + localY - (u_stitchSize - 1.0)) * 0.70710678;
  float halfWidth = max(0.6, u_stitchSize * 0.15);
  float under = clamp(halfWidth - d1 + 0.5, 0.0, 1.0) * stitched;
  float over = clamp(halfWidth - d2 + 0.5, 0.0, 1.0) * stitched;
  float shade1 = 0.9 - 0.25 * (d1 / halfWidth) * (d1 / halfWidth);
  float shade2 = 1.0 - 0.25 * (d2 / halfWidth) * (d2 / halfWidth);
  // The upper thread shades the lower one beside it.
  shade1 *= 1.0 - 0.3 * clamp(halfWidth + 1.5 - d2, 0.0, 1.0);

  vec3 rgb = mix(u_fabricColor / 255.0, thread * max(shade1, 0.0), under);
  rgb = mix(rgb, thread * max(shade2, 0.0), over);
  fragColor = vec4(rgb, texture(u_source, v_uv).a);
}
`;

type Cache = { prog: Program };
let _cache: Cache | null = null;
const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    prog: linkProgram(gl, FS, [
      "u_source",
      "u_res",
      "u_stitchSize",
      "u_gapBetween",
      "u_threadMode",
      "u_fabricColor",
    ] as const),
  };
  return _cache;
};

export const crossStitchGLAvailable = (): boolean => glAvailable();

export const renderCrossStitchGL = (
  source: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  stitchSize: number,
  gapBetween: number,
  fabricColor: [number, number, number],
  threadModeIsPalette: boolean,
): HTMLCanvasElement | OffscreenCanvas | null => {
  const ctx = getGLCtx();
  if (!ctx) return null;
  const { gl, canvas } = ctx;
  const cache = initCache(gl);
  const vao = getQuadVAO(gl);
  resizeGLCanvas(canvas, width, height);
  const sourceTex = ensureTexture(gl, "crossStitch:source", width, height);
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
      gl.uniform1f(cache.prog.uniforms.u_stitchSize, stitchSize);
      gl.uniform1f(cache.prog.uniforms.u_gapBetween, gapBetween);
      gl.uniform1i(cache.prog.uniforms.u_threadMode, threadModeIsPalette ? 1 : 0);
      gl.uniform3f(
        cache.prog.uniforms.u_fabricColor,
        fabricColor[0],
        fabricColor[1],
        fabricColor[2],
      );
    },
    vao,
  );
  return readoutToCanvas(canvas, width, height);
};
