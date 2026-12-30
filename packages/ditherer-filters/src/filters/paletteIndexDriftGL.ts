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

// Palette-index-drift apply pass. The indexed palette and drift LUT are built
// on the CPU each frame (iterating pixels, histogram sort, mutable LUT state
// across frames — none of which map well to GL). The hot loop — nearest-index
// search + LUT remap + optional luma lock — runs in a fragment shader.
export const MAX_PALETTE = 96;

const DRIFT_FS = `#version 300 es
precision highp float;
precision highp int;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_source;
uniform vec2  u_res;
uniform int   u_paletteCount;
uniform vec3  u_palette[${MAX_PALETTE}];      // 0..255
uniform int   u_driftMap[${MAX_PALETTE}];     // driftMap[idx] = drifted index
uniform int   u_lockLuma;                     // 0 or 1
uniform int   u_dither;                       // 0 or 1 — pre-index jitter
uniform uint u_ditherSeed;

// Recover the same Mulberry32 sequence position as the CPU, including
// the draws used to shuffle the palette before processing pixels.
int noiseAt(uint i){
  uint s = u_ditherSeed + (i + 1u) * 0x6d2b79f5u;
  uint t = (s ^ (s >> 15u)) * (1u | s);
  t = (t + (t ^ (t >> 7u)) * (61u | t)) ^ t;
  return (int((t ^ (t >> 14u)) >> 20u) - 2048) * 7;
}

float luma(vec3 c255) {
  return 0.2126 * c255.r + 0.7152 * c255.g + 0.0722 * c255.b;
}

void main() {
  vec2 px = v_uv * u_res;
  vec4 src = texture(u_source, v_uv);
  vec3 s255 = round(src.rgb * 255.0);
  uint i = uint(floor(px.x)) + uint(u_res.x) * uint(u_res.y - 1.0 - floor(px.y));
  int jitter = u_dither == 1 ? noiseAt(i) : 0;
  ivec3 q = clamp(ivec3(s255) * 2048 + jitter, ivec3(0), ivec3(255 * 2048));

  // Squared distance without q squared, common to all candidates.
  // Fixed-point math preserves exact ties at the palette boundaries.
  int bestIdx = 0;
  int bestD = 2147483647;
  for (int j = 0; j < ${MAX_PALETTE}; j++) {
    if (j >= u_paletteCount) break;
    ivec3 ink = ivec3(u_palette[j]);
    ivec3 diff = ink * (ink * 2048 - 2 * q);
    int d = diff.r + diff.g + diff.b;
    if (d < bestD) { bestD = d; bestIdx = j; }
  }

  int drifted = u_driftMap[bestIdx];
  vec3 outRgb = u_palette[drifted];

  if (u_lockLuma == 1) {
    float srcLum = luma(s255);
    float dstLum = luma(outRgb);
    float peak = max(max(outRgb.r, outRgb.g), outRgb.b);
    if (peak == min(min(outRgb.r, outRgb.g), outRgb.b)) outRgb = vec3(srcLum);
    else if (srcLum * peak <= 255.0 * dstLum) outRgb *= srcLum / dstLum;
    else outRgb = 255.0 - (peak - outRgb) * ((255.0 - srcLum) / (peak - dstLum));
  }

  fragColor = vec4(outRgb / 255.0, src.a);
}
`;

type Cache = { prog: Program };
let _cache: Cache | null = null;

const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    prog: linkProgram(gl, DRIFT_FS, [
      "u_source",
      "u_res",
      "u_paletteCount",
      "u_palette[0]",
      "u_driftMap[0]",
      "u_lockLuma",
      "u_dither",
      "u_ditherSeed",
    ] as const),
  };
  return _cache;
};

export const paletteIndexDriftGLAvailable = (): boolean => glAvailable();

export const renderPaletteIndexDriftGL = (
  source: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  palette: number[][],
  driftMap: number[],
  lockLuma: boolean,
  dither: boolean,
  ditherSeed: number,
): HTMLCanvasElement | OffscreenCanvas | null => {
  if (palette.length === 0 || palette.length > MAX_PALETTE) return null;
  const ctx = getGLCtx();
  if (!ctx) return null;
  const { gl, canvas } = ctx;
  const cache = initCache(gl);
  const vao = getQuadVAO(gl);

  const flatPal = new Float32Array(MAX_PALETTE * 3);
  for (let i = 0; i < palette.length; i++) {
    flatPal[i * 3] = palette[i][0];
    flatPal[i * 3 + 1] = palette[i][1];
    flatPal[i * 3 + 2] = palette[i][2];
  }
  const flatDrift = new Int32Array(MAX_PALETTE);
  for (let i = 0; i < driftMap.length; i++) flatDrift[i] = driftMap[i] ?? i;

  resizeGLCanvas(canvas, width, height);
  const sourceTex = ensureTexture(gl, "paletteIndexDrift:source", width, height);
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
      gl.uniform1i(cache.prog.uniforms.u_paletteCount, palette.length);
      const locPal = cache.prog.uniforms["u_palette[0]"];
      if (locPal) gl.uniform3fv(locPal, flatPal);
      const locDrift = cache.prog.uniforms["u_driftMap[0]"];
      if (locDrift) gl.uniform1iv(locDrift, flatDrift);
      gl.uniform1i(cache.prog.uniforms.u_lockLuma, lockLuma ? 1 : 0);
      gl.uniform1i(cache.prog.uniforms.u_dither, dither ? 1 : 0);
      gl.uniform1ui(cache.prog.uniforms.u_ditherSeed, ditherSeed);
    },
    vao,
  );

  return readoutToCanvas(canvas, width, height);
};
