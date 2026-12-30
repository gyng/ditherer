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

import { ensureWholeTexture } from "../gl/motionSearch";

const SCANLINE_SHIFT_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_source;
uniform vec2  u_res;
uniform int   u_blockHeight;
uniform highp isampler2D u_offsets;
uniform int   u_wrap;
uniform float u_levels;

void main() {
  vec2 px = v_uv * u_res;
  int xo = int(floor(px.x));
  // JS-y so the block-index math matches the CPU reference.
  int yo = int(u_res.y) - 1 - int(floor(px.y));

  ivec2 offsets=texelFetch(u_offsets,ivec2(yo/u_blockHeight,0),0).rg;
  int shift=offsets.r, rShift=offsets.g;
  int srcX  = xo - shift;
  int srcXR = xo - shift - rShift;
  int W = int(u_res.x);

  bool outOfBounds = false;
  if (u_wrap == 1) {
    srcX  = ((srcX % W) + W) % W;
    srcXR = ((srcXR % W) + W) % W;
  } else if (srcX < 0 || srcX >= W) {
    outOfBounds = true;
  }

  if (outOfBounds) {
    vec3 rgb = vec3(0.0);
    if (u_levels > 1.5) {
      float q = u_levels - 1.0;
      rgb = floor(rgb * q + 0.5) / q;
    }
    fragColor = vec4(rgb, 1.0);
    return;
  }

  // Build sample UVs in JS-y coords, then convert via UNPACK_FLIP_Y.
  vec2 mainUV = vec2((float(srcX)  + 0.5) / u_res.x, 1.0 - (float(yo) + 0.5) / u_res.y);
  vec2 rUV    = vec2((float(srcXR) + 0.5) / u_res.x, 1.0 - (float(yo) + 0.5) / u_res.y);
  vec4 main = texture(u_source, mainUV);
  float r = main.r;
  if (rShift != 0 && srcXR >= 0 && srcXR < W) {
    r = texture(u_source, rUV).r;
  }

  vec3 rgb = vec3(r, main.g, main.b);
  if (u_levels > 1.5) {
    float q = u_levels - 1.0;
    rgb = floor(rgb * q + 0.5) / q;
  }
  fragColor = vec4(rgb, main.a);
}
`;

type Cache = { prog: Program };
let _cache: Cache | null = null;

const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    prog: linkProgram(gl, SCANLINE_SHIFT_FS, [
      "u_source",
      "u_res",
      "u_blockHeight",
      "u_offsets",
      "u_wrap",
      "u_levels",
    ] as const),
  };
  return _cache;
};

export const scanLineShiftGLAvailable = (): boolean => glAvailable();

export const renderScanLineShiftGL = (
  source: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  blockHeight: number,
  offsets: Int32Array,
  wrap: boolean,
  levels: number,
): HTMLCanvasElement | OffscreenCanvas | null => {
  const ctx = getGLCtx();
  if (!ctx) return null;
  const { gl, canvas } = ctx;
  const cache = initCache(gl);
  const vao = getQuadVAO(gl);

  resizeGLCanvas(canvas, width, height);
  const sourceTex = ensureTexture(gl, "scanLineShift:source", width, height);
  uploadSourceTexture(gl, sourceTex, source);
  const bands = ensureWholeTexture(gl, "scanLineShift:bands", offsets.length / 4, 1, "ivec4");
  gl.bindTexture(gl.TEXTURE_2D, bands.tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  try {
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, bands.w, 1, gl.RGBA_INTEGER, gl.INT, offsets);
  } finally {
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  }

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
      gl.uniform1i(cache.prog.uniforms.u_blockHeight, blockHeight);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, bands.tex);
      gl.uniform1i(cache.prog.uniforms.u_offsets, 1);
      gl.uniform1i(cache.prog.uniforms.u_wrap, wrap ? 1 : 0);
      gl.uniform1f(cache.prog.uniforms.u_levels, levels);
    },
    vao,
  );

  return readoutToCanvas(canvas, width, height);
};
