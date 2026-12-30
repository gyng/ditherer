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
import { SRGB_GLSL } from "./opticalConvolutionContracts";

type CellPass = "small" | "rows" | "large";

// Accumulate every sample once. Large cells use a separate invocation
// per row so a single dot never requires a 512 × 512 fragment loop.
const cellShader = (pass: CellPass) => `#version 300 es
precision highp float;
precision highp int;
out ${pass === "rows" ? "ivec4" : "vec4"} fragColor;

uniform highp ${pass === "large" ? "isampler2D" : "sampler2D"} u_source;
uniform ivec2 u_res;
uniform int u_size;
uniform int u_levels;
uniform bool u_linearize;

${SRGB_GLSL}

void main() {
    ivec2 cell = ivec2(gl_FragCoord.xy);
    ivec2 side = ivec2(u_size, ${pass === "rows" ? "1" : "u_size"});
    ivec2 origin = cell * side;
    ivec2 extent = min(side, u_res - origin);
    vec3 light = vec3(0.0);
    ivec3 codes = ivec3(0);
    int alpha = 0;
    ${
      pass === "large"
        ? `
    for (int j = 0; j < 512; j++) {
        if (j >= extent.y) break;
        ivec4 row = texelFetch(u_source, ivec2(cell.x, origin.y + j), 0);
        if (u_linearize) light += intBitsToFloat(row.rgb);
        else codes += row.rgb;
        alpha += row.a;
    }`
        : `
    for (int j = 0; j < ${pass === "rows" ? 1 : 32}; j++) {
        if (j >= extent.y) break;
        for (int i = 0; i < ${pass === "rows" ? 512 : 32}; i++) {
            if (i >= extent.x) break;
            ivec2 at = ivec2(origin.x + i, u_res.y - 1 - origin.y - j);
            vec4 tap = texelFetch(u_source, at, 0);
            if (u_linearize) light += oc_srgbToLinear(tap.rgb);
            else codes += ivec3(round(tap.rgb * 255.0));
            alpha += int(round(tap.a * 255.0));
        }
    }`
    }
    ${
      pass === "rows"
        ? `
    fragColor = ivec4(u_linearize ? floatBitsToInt(light) : codes, alpha);`
        : `
    int count = extent.x * extent.y;
    int q = u_levels - 1;
    ivec3 level;
    if (u_linearize) {
        vec3 tone = oc_linearToSrgb(light / float(count));
        level = ivec3(floor(tone * float(q) + 0.5));
    } else {
        // Split the integer mean into quotient and remainder. For a 512²
        // cell codes*q can exceed 32 bits. Twice the scaled mean keeps the
        // half-step test exact even at the largest size.
        ivec3 twice = 2 * q * (codes / count) + (2 * q * (codes % count)) / count;
        level = (twice + 255) / 510;
    }
    vec3 rgb = vec3((level * 255 + q / 2) / q) / 255.0;
    fragColor = vec4(rgb, float(alpha) / float(count * 255));`
    }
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

const programs: Partial<Record<CellPass | "dots", Program>> = {};
const programFor = (gl: WebGL2RenderingContext, pass: CellPass | "dots") =>
  (programs[pass] ??=
    pass === "dots"
      ? linkProgram(gl, HALFTONE_FS, [
          "u_cells",
          "u_res",
          "u_size",
          "u_sizeMultiplier",
          "u_offset",
          "u_squareDots",
          "u_reach",
          "u_background",
        ])
      : linkProgram(gl, cellShader(pass), [
          "u_source",
          "u_res",
          "u_size",
          "u_levels",
          "u_linearize",
        ]));

/** Parse common CSS colour strings to normalised [r,g,b]. Returns null for unknown formats. */
export const parseCssColorRgb = (color: string): [number, number, number] | null => {
  const s = color.trim().toLowerCase();
  // The shader draws opaque backgrounds. Let Canvas2D handle CSS alpha.
  if (s === "black") return [0, 0, 0];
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
  const dots = programFor(gl, "dots");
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
  const accumulate = (pass: CellPass, src: typeof sourceTex, target: typeof sourceTex) => {
    const cells = programFor(gl, pass);
    drawPass(
      gl,
      target,
      target.w,
      target.h,
      cells,
      () => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, src.tex);
        gl.uniform1i(cells.uniforms.u_source, 0);
        gl.uniform2i(cells.uniforms.u_res, width, height);
        gl.uniform1i(cells.uniforms.u_size, size);
        gl.uniform1i(cells.uniforms.u_levels, levels > 1 ? levels : 256);
        gl.uniform1i(cells.uniforms.u_linearize, linearize ? 1 : 0);
      },
      vao,
    );
  };
  if (size > 32) {
    const rows = ensureWholeTexture(gl, "halftone:rows", cellTex.w, height, "ivec4");
    accumulate("rows", sourceTex, rows);
    accumulate("large", rows, cellTex);
  } else {
    accumulate("small", sourceTex, cellTex);
  }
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
