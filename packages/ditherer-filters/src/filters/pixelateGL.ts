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

// Give wide, tall blocks a thread per row. Otherwise one invocation can
// have to sum tens of thousands of pixels while the other lanes sit idle.
export const splitPixelateRows = (w: number, h: number, nx: number, ny: number) =>
  nx * 32 <= w && ny * 32 <= h;

type Step = "cells" | "rows" | "sum";

// Average each block once at grid resolution. Expansion reads one texel per output pixel.
const meanShader = (maxSide: number, step: Step) => `#version 300 es
precision highp float;
precision highp int;
out ${step === "rows" ? "ivec4" : "vec4"} fragColor;
uniform highp ${step === "sum" ? "isampler2D" : "sampler2D"} u_source;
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
  ivec2 size = ivec2(u_res);
  ivec2 grid = ivec2(u_downRes);
  ivec2 cell = ivec2(gl_FragCoord.xy);
  cell.y = grid.y - 1 - cell.y;

  // Invert floor(pixel * grid / size) with integer ceiling division.
  // Adjacent blocks share a boundary, never a sample.
  ivec2 lo = (cell * size + grid - 1) / grid;
  ivec2 hi = ((cell + 1) * size + grid - 1) / grid;
  ivec2 span = hi - lo;
  vec4 total = vec4(0.0);
  for (int j = 0; j < ${maxSide}; j++) {
    if (j >= span.y) break;
    vec4 row = vec4(0.0);
    int y = size.y - 1 - lo.y - j;
    ${
      step === "sum"
        ? `row = intBitsToFloat(texelFetch(u_source, ivec2(cell.x, y), 0));`
        : `for (int i = 0; i < ${maxSide}; i++) {
      if (i >= span.x) break;
      vec4 c = texelFetch(u_source, ivec2(lo.x + i, y), 0);
      row += vec4((u_linearize ? toLight(c.rgb) : c.rgb) * c.a, c.a);
    }`
    }
    total += row;
  }
  ${
    step === "rows"
      ? `fragColor = floatBitsToInt(total);`
      : `vec3 color = total.a > 0.0 ? total.rgb / total.a : vec3(0.0);
  fragColor = vec4(u_linearize ? toScreen(color) : color, total.a / float(span.x * span.y));`
  }
}
`;

const EXPAND_FS = `#version 300 es
precision highp float;
precision highp int;
out vec4 fragColor;
uniform sampler2D u_source;
uniform vec2 u_res;
void main() {
  ivec2 grid = textureSize(u_source,0);
  ivec2 size = ivec2(u_res);
  ivec2 p = ivec2(gl_FragCoord.xy);
  p.y = size.y - 1 - p.y;
  ivec2 cell = p * grid / size;
  fragColor = texelFetch(u_source, ivec2(cell.x, grid.y - 1 - cell.y), 0);
}
`;

// Full precision row sums keep both paths equivalent even before dithering.
const programs: Partial<Record<Step | "expand", Program>> = {};
const programFor = (gl: WebGL2RenderingContext, step: Step | "expand") => {
  return (programs[step] ??= linkProgram(
    gl,
    step === "expand" ? EXPAND_FS : meanShader(gl.getParameter(gl.MAX_TEXTURE_SIZE), step),
    ["u_source", "u_res", "u_downRes", "u_linearize"],
  ));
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
  const expand = programFor(gl, "expand");
  const vao = getQuadVAO(gl);
  resizeGLCanvas(canvas, width, height);
  const sourceTex = ensureTexture(gl, "pixelate:source", width, height);
  uploadSourceTexture(gl, sourceTex, source);
  const gridW = Math.max(1, Math.min(width, downW));
  const gridH = Math.max(1, Math.min(height, downH));
  const cells =
    gridW === width && gridH === height
      ? sourceTex
      : ensureTexture(gl, "pixelate:cells", gridW, gridH);
  const average = (step: Step, source: typeof sourceTex, target: typeof sourceTex) => {
    const mean = programFor(gl, step);
    drawPass(
      gl,
      target,
      target.w,
      target.h,
      mean,
      () => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, source.tex);
        gl.uniform1i(mean.uniforms.u_source, 0);
        gl.uniform2f(mean.uniforms.u_res, width, height);
        gl.uniform2f(mean.uniforms.u_downRes, target.w, target.h);
        gl.uniform1i(mean.uniforms.u_linearize, linearize ? 1 : 0);
      },
      vao,
    );
  };
  if (splitPixelateRows(width, height, gridW, gridH)) {
    const rows = ensureWholeTexture(gl, "pixelate:rows", gridW, height, "ivec4");
    average("rows", sourceTex, rows);
    average("sum", rows, cells);
  } else if (cells !== sourceTex) {
    average("cells", sourceTex, cells);
  }
  drawPass(
    gl,
    null,
    width,
    height,
    expand,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, cells.tex);
      gl.uniform1i(expand.uniforms.u_source, 0);
      gl.uniform2f(expand.uniforms.u_res, width, height);
    },
    vao,
  );
  return readoutToCanvas(canvas, width, height);
};
