import { resetWithGL } from "../gl/lifetime";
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

// CLAHE apply pass: the per-tile histogram/CDF build is tricky on GPU
// (requires atomics or multi-pass reductions) so that stays on the CPU.
// The bottleneck — a bilinear-interpolated CDF lookup for every output
// pixel — maps cleanly to a fragment shader. CDFs are packed into a
// 256-wide × (tilesX*tilesY)-tall R channel texture; the shader samples
// 4 neighbouring tile CDFs and blends.
const CLAHE_FS = `#version 300 es
precision highp float;
precision highp int;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_source;
uniform sampler2D u_cdfs;          // R-channel packed CDFs
uniform vec2  u_res;
uniform int u_tileSize;
uniform int   u_tilesX;
uniform int   u_tilesY;
uniform int   u_cdfTilesPerRow;
uniform vec2  u_cdfRes;

int sampleCdf(int tx, int ty, int lum255) {
  int t = ty * u_tilesX + tx;
  int atlasX = (t % u_cdfTilesPerRow) * 256 + lum255;
  int atlasY = t / u_cdfTilesPerRow;
  vec2 uv = (vec2(float(atlasX), float(atlasY)) + 0.5) / u_cdfRes;
  return int(texture(u_cdfs, uv).r * 255.0 + 0.5);
}

void main() {
  vec2 px = v_uv * u_res;
  float x = floor(px.x);
  // JS-y space for tile indexing. For source sampling we can read v_uv
  // directly since UNPACK_FLIP_Y aligns output JS-row with the sampled row.
  float y = u_res.y - 1.0 - floor(px.y);

  vec4 src = texture(u_source, (floor(px) + 0.5) / u_res);
  // Match the histogram exactly, including colors on a half-level.
  ivec3 bytes = ivec3(floor(src.rgb * 255.0 + 0.5));
  int l255 = (2126 * bytes.r + 7152 * bytes.g + 722 * bytes.b + 5000) / 10000;

  // Match the CPU's half-pixel interpolation and round only on output.
  int span = u_tileSize * 2;
  ivec2 offset = max(ivec2(0), ivec2(x,y) * 2 + 1 - u_tileSize);
  ivec2 a = offset / span;
  ivec2 b = min(ivec2(u_tilesX, u_tilesY) - 1, a + 1);
  ivec2 f = offset - a * span;
  int top = sampleCdf(a.x,a.y,l255) * (span - f.x) + sampleCdf(b.x,a.y,l255) * f.x;
  int bottom = sampleCdf(a.x,b.y,l255) * (span - f.x) + sampleCdf(b.x,b.y,l255) * f.x;
  int mapped = top * (span - f.y) + bottom * f.y;
  int divisor = max(l255, 1) * span * span;
  ivec3 base = l255 > 0 ? bytes : ivec3(1);
  vec3 rgb = vec3((base * mapped + divisor / 2) / divisor) / 255.0;
  fragColor = vec4(rgb, src.a);
}
`;

type Cache = { prog: Program };
let _cache: Cache | null = null;

const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    prog: linkProgram(gl, CLAHE_FS, [
      "u_source",
      "u_cdfs",
      "u_res",
      "u_tileSize",
      "u_tilesX",
      "u_tilesY",
      "u_cdfTilesPerRow",
      "u_cdfRes",
    ] as const),
  };
  return _cache;
};

export const claheGLAvailable = (): boolean => glAvailable();

export const claheCdfAtlasLayout = (
  tileCount: number,
  maxTextureSize: number,
): { width: number; height: number; tilesPerRow: number } | null => {
  if (
    !Number.isFinite(tileCount) ||
    !Number.isFinite(maxTextureSize) ||
    tileCount < 1 ||
    maxTextureSize < 256
  )
    return null;
  const count = Math.ceil(tileCount);
  const limit = Math.floor(maxTextureSize);
  const tilesPerRow = Math.max(1, Math.min(count, Math.floor(limit / 256)));
  const width = tilesPerRow * 256;
  const height = Math.ceil(count / tilesPerRow);
  return width <= limit && height <= limit ? { width, height, tilesPerRow } : null;
};

// Upload CDFs as RGBA8 with the CDF value in R (G/B/A ignored). 256-wide row
// per tile, one row per tile ordered (ty*tilesX + tx). Texture stays resident
// across frames but is re-uploaded each call since the CDFs are input-specific.
const uploadCdfs = (
  gl: WebGL2RenderingContext,
  cdfs: Uint8Array[],
  tilesX: number,
  tilesY: number,
): { tex: WebGLTexture; w: number; h: number; tilesPerRow: number } | null => {
  const tileCount = tilesX * tilesY;
  if (tileCount === 0) return null;
  const maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
  const layout = claheCdfAtlasLayout(tileCount, maxTextureSize);
  if (!layout) return null;
  const { width: w, height: h, tilesPerRow } = layout;
  const tex = gl.createTexture();
  if (!tex) return null;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

  // Pack into an RGBA8 buffer — UNPACK_FLIP_Y_WEBGL is sticky-enabled, so
  // temporarily disable it for this non-image data.
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  const data = new Uint8Array(w * h * 4);
  for (let t = 0; t < cdfs.length; t++) {
    const cdf = cdfs[t];
    for (let i = 0; i < 256; i++) {
      const atlasX = (t % tilesPerRow) * 256 + i;
      const atlasY = Math.floor(t / tilesPerRow);
      data[(atlasY * w + atlasX) * 4] = cdf[i];
      data[(atlasY * w + atlasX) * 4 + 3] = 255;
    }
  }
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  if (gl.getError() !== gl.NO_ERROR) {
    gl.deleteTexture(tex);
    return null;
  }
  return { tex, w, h, tilesPerRow };
};

export const renderClaheGL = (
  source: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  tileSize: number,
  cdfs: Uint8Array[],
  tilesX: number,
  tilesY: number,
): HTMLCanvasElement | OffscreenCanvas | null => {
  const ctx = getGLCtx();
  if (!ctx) return null;
  const { gl, canvas } = ctx;
  const cache = initCache(gl);
  const vao = getQuadVAO(gl);

  resizeGLCanvas(canvas, width, height);
  const sourceTex = ensureTexture(gl, "clahe:source", width, height);
  uploadSourceTexture(gl, sourceTex, source);

  const cdfTex = uploadCdfs(gl, cdfs, tilesX, tilesY);
  if (!cdfTex) return null;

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
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, cdfTex.tex);
      gl.uniform1i(cache.prog.uniforms.u_cdfs, 1);
      gl.uniform2f(cache.prog.uniforms.u_res, width, height);
      gl.uniform1i(cache.prog.uniforms.u_tileSize, tileSize);
      gl.uniform1i(cache.prog.uniforms.u_tilesX, tilesX);
      gl.uniform1i(cache.prog.uniforms.u_tilesY, tilesY);
      gl.uniform1i(cache.prog.uniforms.u_cdfTilesPerRow, cdfTex.tilesPerRow);
      gl.uniform2f(cache.prog.uniforms.u_cdfRes, cdfTex.w, cdfTex.h);
    },
    vao,
  );

  const out = readoutToCanvas(canvas, width, height);
  gl.deleteTexture(cdfTex.tex);
  return out;
};

resetWithGL(() => {
  _cache = null;
});
