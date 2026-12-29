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
import { SRGB_GLSL } from "./opticalConvolutionContracts";

// Pass 1 has one pixel for each cell: its mean colour, quantised to `u_levels`
// levels (nearest-palette formula). Rows count from the top, as on the CPU.
const CELL_FS = `#version 300 es
precision highp float;
precision highp int;
out vec4 fragColor;

uniform sampler2D u_source;
uniform vec2  u_res;
uniform float u_size;
uniform float u_levels;    // 1 = no quantisation, >1 = nearest-palette levels
uniform float u_linearize; // 0 = gamma space, 1 = average cell tone in linear light

${SRGB_GLSL}

void main() {
    vec2 cellOrigin = floor(gl_FragCoord.xy) * u_size;

    // Average the whole IN-BOUNDS cell so the dot tone matches the CPU block
    // mean. For cells <= MAX_CELL px every pixel centre is sampled (exact CPU
    // match); for larger cells the samples stratify uniformly across the cell.
    // The extent is clamped to the region actually inside the image, so edge
    // cells average exactly what the CPU does.
    const int MAX_CELL = 32;
    vec2 extent = min(vec2(u_size), u_res - cellOrigin);
    int nx = int(min(extent.x, float(MAX_CELL)));
    int ny = int(min(extent.y, float(MAX_CELL)));
    vec2 stride = extent / vec2(max(nx, 1), max(ny, 1));
    vec3 src = vec3(0.0);
    float alpha = 0.0;
    for (int j = 0; j < MAX_CELL; j++) {
        if (j >= ny) break;
        for (int i = 0; i < MAX_CELL; i++) {
            if (i >= nx) break;
            // A sample exactly between two rows selects the upper row.
            // Avoid a normalized-coordinate round trip at this boundary.
            vec2 at = cellOrigin + (vec2(i, j) + 0.5) * stride;
            vec4 texel = texelFetch(u_source, ivec2(at.x, u_res.y - ceil(at.y)), 0);
            // Colour is averaged in linear light when u_linearize is on (matches
            // the CPU srgbBufToLinearFloat path). Alpha is not gamma-encoded.
            src   += (u_linearize > 0.5) ? oc_srgbToLinear(texel.rgb) : floor(texel.rgb * 255.0 + 0.5);
            alpha += texel.a;
        }
    }
    int count = max(nx * ny, 1);
    alpha /= float(count);
    float q = u_levels - 1.0;
    if (u_linearize > 0.5) {
        src = oc_linearToSrgb(src / float(count));
        if (q > 0.5) src = floor(src * q + 0.5) / q;
    } else if (q > 0.5 && q <= 255.0) {
        // Quantize byte sums once so a half level always rounds upward.
        int divisor = 255 * count;
        src = vec3((ivec3(src) * int(q) + divisor / 2) / divisor) / q;
    } else {
        src /= float(255 * count);
        if (q > 0.5) src = floor(src * q + 0.5) / q;
    }
    fragColor = vec4(src, alpha);
}
`;

// Pass 2: the coloured dots, screen-composited onto the background. A dot can
// reach beyond its cell, by its size or by the offset of its channel, so each
// pixel looks at all the cells whose dots can cover it.
const HALFTONE_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_cells;
uniform vec2  u_res;
uniform float u_size;
uniform float u_sizeMultiplier;
uniform float u_offset;
uniform float u_squareDots; // 0 = circles, 1 = squares
uniform int   u_reach;      // cells to look at on each side
uniform vec3  u_background;

const float PI = 3.14159265;

/** What is left of the background under the dots of one channel. */
float uncovered(vec2 p, float angle, int channel) {
    p -= u_size * u_offset * vec2(cos(angle), sin(angle));
    ivec2 cell = ivec2(floor(p / u_size));
    ivec2 count = textureSize(u_cells, 0);
    float left = 1.0;
    for (int j = -4; j <= 4; j++) {
        if (j < -u_reach) continue;
        if (j > u_reach) break;
        for (int i = -4; i <= 4; i++) {
            if (i < -u_reach) continue;
            if (i > u_reach) break;
            ivec2 at = cell + ivec2(i, j);
            if (any(lessThan(at, ivec2(0))) || any(greaterThanEqual(at, count))) continue;
            vec4 tone = texelFetch(u_cells, at, 0);
            float radius = tone[channel] * u_size * 0.5 * u_sizeMultiplier;
            vec2 d = abs(p - (vec2(at) + 0.5) * u_size);
            // Sub-pixel smooth edge. A dot without size leaves no mark.
            float dot_ = u_squareDots > 0.5
                ? clamp(radius - max(d.x, d.y) + 0.5, 0.0, 1.0)
                : 1.0 - smoothstep(radius - 0.7, radius + 0.7, length(d));
            dot_ *= min(1.0, radius * 2.0);
            // Fade each dot by the cell's mean source alpha, as on the CPU.
            left *= 1.0 - dot_ * tone.a;
        }
    }
    return left;
}

void main() {
    vec2 p = vec2(v_uv.x, 1.0 - v_uv.y) * u_res;
    // Angles match JS: 2π/3, 4π/3, 2π.
    vec3 left = vec3(
        uncovered(p, 2.0 * PI / 3.0, 0),
        uncovered(p, 4.0 * PI / 3.0, 1),
        uncovered(p, 2.0 * PI, 2)
    );
    // screen(dst, src) = 1 - (1-dst)*(1-src), applied per channel independently.
    fragColor = vec4(1.0 - (1.0 - u_background) * left, 1.0);
}
`;

type Cache = { cells: Program; dots: Program };
let _cache: Cache | null = null;

const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    cells: linkProgram(gl, CELL_FS, [
      "u_source",
      "u_res",
      "u_size",
      "u_levels",
      "u_linearize",
    ] as const),
    dots: linkProgram(gl, HALFTONE_FS, [
      "u_cells",
      "u_res",
      "u_size",
      "u_sizeMultiplier",
      "u_offset",
      "u_squareDots",
      "u_reach",
      "u_background",
    ] as const),
  };
  return _cache;
};

/** Parse common CSS colour strings to normalised [r,g,b]. Returns null for unknown formats. */
export const parseCssColorRgb = (color: string): [number, number, number] | null => {
  const s = color.trim().toLowerCase();
  if (s === "black" || s === "transparent") return [0, 0, 0];
  if (s === "white") return [1, 1, 1];
  const h6 = s.match(/^#([0-9a-f]{6})$/);
  if (h6) {
    const h = h6[1];
    return [
      parseInt(h.slice(0, 2), 16) / 255,
      parseInt(h.slice(2, 4), 16) / 255,
      parseInt(h.slice(4, 6), 16) / 255,
    ];
  }
  const h3 = s.match(/^#([0-9a-f]{3})$/);
  if (h3) {
    return h3[1].split("").map((c) => parseInt(c + c, 16) / 255) as [number, number, number];
  }
  return null;
};

export const halftoneGLAvailable = (): boolean => glAvailable();

export const renderHalftoneGL = (
  source: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  size: number,
  sizeMultiplier: number,
  offset: number,
  levels: number,
  squareDots: boolean,
  background: [number, number, number],
  linearize: boolean,
): HTMLCanvasElement | OffscreenCanvas | null => {
  const ctx = getGLCtx();
  if (!ctx) return null;
  const { gl, canvas } = ctx;
  const cache = initCache(gl);
  const vao = getQuadVAO(gl);

  resizeGLCanvas(canvas, width, height);

  const sourceTex = ensureTexture(gl, "halftone:source", width, height);
  uploadSourceTexture(gl, sourceTex, source);

  const cellTex = ensureTexture(
    gl,
    "halftone:cells",
    Math.max(1, Math.ceil(width / size)),
    Math.max(1, Math.ceil(height / size)),
  );
  const { cells, dots } = cache;
  drawPass(
    gl,
    cellTex,
    cellTex.w,
    cellTex.h,
    cells,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sourceTex.tex);
      gl.uniform1i(cells.uniforms.u_source, 0);
      gl.uniform2f(cells.uniforms.u_res, width, height);
      gl.uniform1f(cells.uniforms.u_size, size);
      gl.uniform1f(cells.uniforms.u_levels, levels);
      gl.uniform1f(cells.uniforms.u_linearize, linearize ? 1 : 0);
    },
    vao,
  );

  drawPass(
    gl,
    null,
    width,
    height,
    dots,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, cellTex.tex);
      gl.uniform1i(dots.uniforms.u_cells, 0);
      gl.uniform2f(dots.uniforms.u_res, width, height);
      gl.uniform1f(dots.uniforms.u_size, size);
      gl.uniform1f(dots.uniforms.u_sizeMultiplier, sizeMultiplier);
      gl.uniform1f(dots.uniforms.u_offset, offset);
      gl.uniform1f(dots.uniforms.u_squareDots, squareDots ? 1 : 0);
      gl.uniform1i(
        dots.uniforms.u_reach,
        Math.min(4, Math.max(0, Math.ceil(sizeMultiplier * 0.5 + 0.7 / size - 0.5))),
      );
      gl.uniform3f(dots.uniforms.u_background, ...background);
    },
    vao,
  );

  return readoutToCanvas(canvas, width, height);
};
