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
import {
  resolveStainedGlassCellColors,
  type StainedGlassColorMode,
} from "../utils/stainedGlassColor";

// Stained-glass Voronoi in three stages:
//
//   1. Pass A (GPU): for each pixel, search its 5×5 grid neighbourhood of
//      jittered seeds and emit (cellId_lo, cellId_hi, borderDist). Packed
//      into RGBA8 so we don't need EXT_color_buffer_float. `borderDist` is
//      (d₂ - d₁)/2 in pixels, clamped to 255 (far more than leadingWidth's
//      max of 6, so saturation is harmless for the leading test).
//   2. CPU readback: resolve the selected alpha-weighted pane statistic into a
//      1D RGBA8 color lookup. The readback is the trade-off — reductions don't
//      fit a fragment shader cleanly without compute/transform-feedback.
//   3. Pass B (GPU): per pixel, sample the pass-A texture to get its cell
//      id + border distance, look up the cell color, apply leading.
//
// Seeds are uploaded as an RGBA32F grid texture — sampling float textures
// is native in WebGL2, only *rendering* to them needs the extension.

// --- Pass A: per-pixel nearest + second-nearest seed search. ---
const VORONOI_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_seeds;     // RG = (x, y) per texel; grid (cols+1) × (rows+1)
uniform vec2  u_res;
uniform int   u_gridCols;      // cols + 1 (total seed columns)
uniform int   u_gridRows;      // rows + 1 (total seed rows)
uniform int   u_cellSize;
uniform sampler2D u_source;
uniform float u_follow;        // how much a pane keeps to one color of the picture

vec3 around(vec2 at, float r) {
  vec2 uv = vec2(at.x + 0.5, u_res.y - at.y - 0.5) / u_res, e = r / u_res;
  return (texture(u_source, uv).rgb * 2.0 + texture(u_source, uv + vec2(e.x, 0.0)).rgb
    + texture(u_source, uv - vec2(e.x, 0.0)).rgb + texture(u_source, uv + vec2(0.0, e.y)).rgb
    + texture(u_source, uv - vec2(0.0, e.y)).rgb) / 6.0;
}

void main() {
  vec2 px = v_uv * u_res;
  float x = floor(px.x);
  // JS-y so grid indexing matches the CPU reference.
  float y = u_res.y - 1.0 - floor(px.y);

  int gx = int(x) / u_cellSize;
  int gy = int(y) / u_cellSize;

  vec3 own = u_follow > 0.0 ? around(vec2(x, y), 2.0) : vec3(0.0);
  float minDist = 1e30;
  float minDist2 = 1e30;
  int minIdx = 0;

  for (int dgy = -2; dgy <= 2; dgy++) {
    for (int dgx = -2; dgx <= 2; dgx++) {
      int sx = gx + dgx + 1;
      int sy = gy + dgy + 1;
      if (sx < 0 || sx >= u_gridCols || sy < 0 || sy >= u_gridRows) continue;
      int cellId = sy * u_gridCols + sx;
      vec2 pos = texelFetch(u_seeds, ivec2(sx, sy), 0).rg;
      float ddx = x - pos.x;
      float ddy = y - pos.y;
      float d = ddx * ddx + ddy * ddy;
      if (u_follow > 0.0) {
        vec3 off = own - around(pos, float(u_cellSize) * 0.15);
        d += dot(off, off) * u_follow * 9.0 * float(u_cellSize * u_cellSize);
      }
      if (d < minDist) {
        minDist2 = minDist;
        minDist = d;
        minIdx = cellId;
      } else if (d < minDist2) {
        minDist2 = d;
      }
    }
  }

  float d1 = sqrt(minDist);
  float d2 = sqrt(minDist2);
  float borderDist = clamp((d2 - d1) * 0.5, 0.0, 31.875);

  // Pack cellId into two bytes. Max encodable: 65535 cells (enough for any
  // practical cellSize ≥ ~4 on typical canvases).
  int lo = minIdx - (minIdx / 256) * 256;
  int hi = minIdx / 256;
  fragColor = vec4(float(lo) / 255.0, float(hi) / 255.0, borderDist * 8.0 / 255.0, 1.0);
}
`;

// --- Pass B: final composite. ---
const COMPOSITE_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_voronoi;   // Pass A
uniform sampler2D u_cellColors; // one texel per cell, laid out like the seeds
uniform sampler2D u_source;
uniform int   u_gridCols;
uniform float u_leadingWidth;
uniform vec3  u_leadingColor;
uniform vec2  u_res;
uniform float u_follow;
uniform float u_shine;

vec2 idAt(vec2 uv) { return texture(u_voronoi, clamp(uv, 0.5 / u_res, 1.0 - 0.5 / u_res)).rg; }
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}

void main() {
  vec4 v = texture(u_voronoi, v_uv);
  int lo = int(floor(v.r * 255.0 + 0.5));
  int hi = int(floor(v.g * 255.0 + 0.5));
  int cellId = hi * 256 + lo;
  float borderDist = v.b * 255.0 / 8.0;

  vec3 pane = texelFetch(u_cellColors, ivec2(cellId % u_gridCols, cellId / u_gridCols), 0).rgb;
  float leading = 1.0 - smoothstep(u_leadingWidth - 0.5, u_leadingWidth + 0.5, borderDist);
  if (u_follow > 0.0) {
    // The panes have uneven outlines here, so look around for another one.
    float others = 0.0;
    for (int i = 0; i < 24; i++) {
      float a = float(i) * 0.5235988, far = i < 12 ? u_leadingWidth + 0.5 : u_leadingWidth * 0.5;
      others += step(0.001, distance(idAt(v_uv + vec2(cos(a), sin(a)) * far / u_res), v.rg)) * (i < 12 ? 1.0 : 2.0);
    }
    leading = smoothstep(0.0, 5.0, others) * step(0.01, u_leadingWidth);
  }
  if (u_shine > 0.0) {
    // Colored glass lets light through unevenly, and hardly any gray.
    vec2 p = v_uv * u_res;
    float own = hash(v.rg * 511.0 + 3.0), gray = dot(pane, vec3(0.2126, 0.7152, 0.0722));
    float streak = noise(vec2(p.x * 0.05 + own * 90.0, p.y * 0.22)) * 0.6 + noise(p * 0.35) * 0.4;
    pane = max(mix(vec3(gray), pane, 1.0 + 0.9 * u_shine), 0.0);
    pane *= 1.0 + u_shine * (0.18 + 0.5 * (streak - 0.5) + 0.35 * (own - 0.5));
  }
  vec3 rgb = mix(pane, u_leadingColor / 255.0, leading);
  fragColor = vec4(clamp(rgb, 0.0, 1.0), texture(u_source, v_uv).a);
}
`;

type Cache = {
  voronoi: Program;
  composite: Program;
};
let _cache: Cache | null = null;

const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    voronoi: linkProgram(gl, VORONOI_FS, [
      "u_seeds",
      "u_res",
      "u_gridCols",
      "u_gridRows",
      "u_cellSize",
      "u_source",
      "u_follow",
    ] as const),
    composite: linkProgram(gl, COMPOSITE_FS, [
      "u_voronoi",
      "u_cellColors",
      "u_gridCols",
      "u_source",
      "u_leadingWidth",
      "u_leadingColor",
      "u_res",
      "u_follow",
      "u_shine",
    ] as const),
  };
  return _cache;
};

// The cell of each pixel does not depend on the picture, unless panes keep to its shapes. Reading it back is most
// of the work, so keep it for the next frame of a video.
let lastCells: { key: string; ids: Int32Array } | null = null;

export const stainedGlassGLAvailable = (): boolean => glAvailable();

const uploadSeeds = (
  gl: WebGL2RenderingContext,
  seeds: { x: number; y: number }[],
  gridCols: number,
  gridRows: number,
): WebGLTexture | null => {
  // RGBA32F: R = seed x, G = seed y. Sampling float textures is native in
  // WebGL2; only rendering to them needs EXT_color_buffer_float.
  const tex = gl.createTexture();
  if (!tex) return null;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  const data = new Float32Array(gridCols * gridRows * 4);
  for (let i = 0; i < seeds.length && i < gridCols * gridRows; i++) {
    data[i * 4] = seeds[i].x;
    data[i * 4 + 1] = seeds[i].y;
  }
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, gridCols, gridRows, 0, gl.RGBA, gl.FLOAT, data);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  return tex;
};

const uploadCellColors = (
  gl: WebGL2RenderingContext,
  colors: Uint8Array,
  gridCols: number,
  gridRows: number,
): WebGLTexture | null => {
  const tex = gl.createTexture();
  if (!tex) return null;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA8,
    gridCols,
    gridRows,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    colors,
  );
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  return tex;
};

export const renderStainedGlassGL = (
  source: HTMLCanvasElement | OffscreenCanvas,
  sourcePixels: Uint8ClampedArray,
  width: number,
  height: number,
  seeds: { x: number; y: number }[],
  seedsKey: string,
  gridCols: number,
  gridRows: number,
  cellSize: number,
  leadingWidth: number,
  leadingColor: [number, number, number],
  colorMode: StainedGlassColorMode,
  mapCellColor: (r: number, g: number, b: number) => readonly number[],
  follow = 0,
  shine = 0,
): HTMLCanvasElement | OffscreenCanvas | null => {
  const ctx = getGLCtx();
  if (!ctx) return null;
  const { gl, canvas } = ctx;
  const cache = initCache(gl);
  const vao = getQuadVAO(gl);

  const seedTex = uploadSeeds(gl, seeds, gridCols, gridRows);
  if (!seedTex) return null;

  resizeGLCanvas(canvas, width, height);
  const sourceTex = ensureTexture(gl, "stainedGlass:source", width, height);
  uploadSourceTexture(gl, sourceTex, source);

  const voronoiTex = ensureTexture(gl, "stainedGlass:voronoi", width, height);

  const drawPanes = (target: typeof voronoiTex) =>
    drawPass(
      gl,
      target,
      target.w,
      target.h,
      cache.voronoi,
      () => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, seedTex);
        gl.uniform1i(cache.voronoi.uniforms.u_seeds, 0);
        gl.uniform2f(cache.voronoi.uniforms.u_res, width, height);
        gl.uniform1i(cache.voronoi.uniforms.u_gridCols, gridCols);
        gl.uniform1i(cache.voronoi.uniforms.u_gridRows, gridRows);
        gl.uniform1i(cache.voronoi.uniforms.u_cellSize, cellSize);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, sourceTex.tex);
        gl.uniform1i(cache.voronoi.uniforms.u_source, 1);
        gl.uniform1f(cache.voronoi.uniforms.u_follow, follow);
      },
      vao,
    );
  drawPanes(voronoiTex);

  const cellCount = gridCols * gridRows;
  // Panes that keep to the shapes are new ones with each picture, so a part of the pixels has
  // to do for their colors. Reading all of them back would take most of the time.
  const step = follow > 0 ? Math.max(1, Math.min(4, Math.floor(cellSize / 6))) : 1;
  const across = Math.max(1, Math.floor(width / step));
  const down = Math.max(1, Math.floor(height / step));
  let pixels = sourcePixels;
  if (follow > 0 || lastCells?.key !== seedsKey) {
    // Readback Pass A → resolve the requested per-cell statistic on CPU.
    // The readback is aligned to Pass A's FBO, which writes in GL-y orientation.
    let few = voronoiTex;
    if (step > 1) {
      few = ensureTexture(gl, "stainedGlass:few", across, down);
      drawPanes(few);
      pixels = new Uint8ClampedArray(across * down * 4);
    }
    const voronoiPixels = new Uint8Array(across * down * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, few.fbo);
    gl.readPixels(0, 0, across, down, gl.RGBA, gl.UNSIGNED_BYTE, voronoiPixels);

    const cellIds = new Int32Array(across * down);
    for (let py = 0; py < down; py++) {
      // Source is uploaded with FLIP_Y, so source row `py` in JS corresponds to
      // pixel row `py`. Pass A rendered in GL-y, so Pass A pixel row `glY` holds
      // the voronoi for JS row `height - 1 - glY`.
      const voronoiY = down - 1 - py;
      const voronoiRow = voronoiY * across * 4;
      for (let px = 0; px < across; px++) {
        const vi = voronoiRow + px * 4;
        const cellId = (voronoiPixels[vi] ?? 0) + (voronoiPixels[vi + 1] ?? 0) * 256;
        cellIds[py * across + px] = cellId < cellCount ? cellId : 0;
      }
    }
    if (step > 1) {
      for (let y = 0; y < down; y++) {
        const sourceY = height - 1 - Math.floor(((down - 1 - y + 0.5) * height) / down);
        for (let x = 0; x < across; x++) {
          const from = (sourceY * width + Math.floor(((x + 0.5) * width) / across)) * 4;
          for (let i = 0; i < 4; i++) pixels[(y * across + x) * 4 + i] = sourcePixels[from + i];
        }
      }
    }
    lastCells = { key: follow > 0 ? "" : seedsKey, ids: cellIds };
  }
  const cellIds = lastCells.ids;
  const cellColors = resolveStainedGlassCellColors(cellIds, pixels, cellCount, colorMode);
  if (step > 1) {
    // Slivers may have no pixel of their own.
    seeds.slice(0, cellCount).forEach(({ x, y }, cell) => {
      if (cellColors[cell * 4 + 3] !== 0) return;
      const nearX = Math.max(0, Math.min(width - 1, Math.round(x)));
      const from = (Math.max(0, Math.min(height - 1, Math.round(y))) * width + nearX) * 4;
      if (sourcePixels[from + 3] > 0)
        cellColors.set(sourcePixels.subarray(from, from + 4), cell * 4);
    });
  }
  for (let offset = 0; offset < cellColors.length; offset += 4) {
    if (cellColors[offset + 3] === 0) continue;
    const mapped = mapCellColor(cellColors[offset], cellColors[offset + 1], cellColors[offset + 2]);
    cellColors[offset] = mapped[0] ?? 0;
    cellColors[offset + 1] = mapped[1] ?? 0;
    cellColors[offset + 2] = mapped[2] ?? 0;
  }
  const cellTex = uploadCellColors(gl, cellColors, gridCols, gridRows);
  if (!cellTex) {
    gl.deleteTexture(seedTex);
    return null;
  }

  drawPass(
    gl,
    null,
    width,
    height,
    cache.composite,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, voronoiTex.tex);
      gl.uniform1i(cache.composite.uniforms.u_voronoi, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, cellTex);
      gl.uniform1i(cache.composite.uniforms.u_cellColors, 1);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, sourceTex.tex);
      gl.uniform1i(cache.composite.uniforms.u_source, 2);
      gl.uniform1i(cache.composite.uniforms.u_gridCols, gridCols);
      gl.uniform1f(cache.composite.uniforms.u_leadingWidth, leadingWidth);
      gl.uniform2f(cache.composite.uniforms.u_res, width, height);
      gl.uniform1f(cache.composite.uniforms.u_follow, follow);
      gl.uniform1f(cache.composite.uniforms.u_shine, shine);
      gl.uniform3f(
        cache.composite.uniforms.u_leadingColor,
        leadingColor[0],
        leadingColor[1],
        leadingColor[2],
      );
    },
    vao,
  );

  const out = readoutToCanvas(canvas, width, height);
  gl.deleteTexture(seedTex);
  gl.deleteTexture(cellTex);
  return out;
};
