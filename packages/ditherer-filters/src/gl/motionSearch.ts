import {
  drawPass,
  ensureTexture,
  getGLCtx,
  getQuadVAO,
  linkProgram,
  type Program,
  type TexEntry,
} from "./index";

// Block matching on the GPU. A first pass adds up the absolute differences of every block
// for every step in the search window, one fragment for each sum. A second one keeps the
// step with the smallest sum. A single pass that does all of a block in one fragment runs
// so long that the browser can lose its WebGL context, and is slower, as a GPU has far
// more threads than a picture has blocks. All sums are whole numbers, so the result does
// not depend on the hardware.

/** What is compared, from the bytes `r`, `g` and `b` to whole numbers. */
export type MotionMeasure = {
  key: string;
  /** GLSL body of `ivec3 measure(int r, int g, int b)`. */
  glsl: string;
  /** How many of the three numbers count. */
  channels: 1 | 3;
  /** Where the numbers start over, as hues do, or 0. */
  circular: number;
};

export type MotionSearch = {
  measure: MotionMeasure;
  current: Uint8ClampedArray;
  previous: Uint8ClampedArray;
  width: number;
  height: number;
  cellSize: number;
  /** From the start of one block to the next. */
  stride: number;
  radius: number;
};

export const MAX_SEARCH_RADIUS = 30;
export const MAX_SEARCH_CELL = 32;

// With one number for each pixel, a texel holds those of four pixels in a row: its own
// and the next three. That takes a quarter of the reads.
/** Columns added on both sides, where the first and last column are repeated. */
const PAD = 32;

const MEASURE_FS = (measure: MotionMeasure) => `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_picture;
uniform ivec2 u_size;
out ivec4 outMeasure;

ivec3 measure(int r, int g, int b) {
${measure.glsl}
}

ivec3 at(int x, int y) {
  ivec3 c = ivec3(texelFetch(u_picture, ivec2(clamp(x, 0, u_size.x - 1), y), 0).rgb * 255.0 + 0.5);
  return measure(c.r, c.g, c.b);
}

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy) - ivec2(${PAD}, 0);
  ${
    measure.channels === 3
      ? "outMeasure = ivec4(at(p.x, p.y), 0);"
      : "outMeasure = ivec4(at(p.x, p.y).r, at(p.x + 1, p.y).r, at(p.x + 2, p.y).r, at(p.x + 3, p.y).r);"
  }
}
`;

const COST_FS = (measure: MotionMeasure) => `#version 300 es
precision highp float;
precision highp int;
precision highp isampler2D;
uniform isampler2D u_current;
uniform isampler2D u_previous;
uniform ivec2 u_size;
uniform ivec2 u_firstBlock;
uniform int u_cell;
uniform int u_stride;
uniform int u_radius;
out uvec4 outSum;

void main() {
  ivec2 texel = ivec2(gl_FragCoord.xy);
  int side = 2 * u_radius + 1;
  ivec2 block = texel / side;
  ivec2 move = texel - block * side - u_radius;
  ivec2 from = (u_firstBlock + block) * u_stride;
  ivec2 to = min(from + u_cell, u_size);
  uint sum = 0u;
  for (int yy = 0; yy < ${MAX_SEARCH_CELL}; yy++) {
    int y = from.y + yy;
    if (y >= to.y) break;
    int row = clamp(y + move.y, 0, u_size.y - 1);
    for (int xx = 0; xx < ${MAX_SEARCH_CELL}; xx += ${measure.channels === 3 ? 1 : 4}) {
      int x = from.x + xx;
      if (x >= to.x) break;
      ivec4 d = abs(texelFetch(u_current, ivec2(x + ${PAD}, y), 0)
        - texelFetch(u_previous, ivec2(x + move.x + ${PAD}, row), 0));
      ${measure.circular ? `d = min(d, ${measure.circular} - d);` : ""}
      ${
        measure.channels === 3
          ? "sum += uint(d.r + d.g + d.b);"
          : `if (x + 3 >= to.x) d *= ivec4(lessThan(ivec4(x) + ivec4(0, 1, 2, 3), ivec4(to.x)));
      sum += uint(d.r + d.g + d.b + d.a);`
      }
    }
  }
  outSum = uvec4(sum);
}
`;

const LEAST_FS = `#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;
uniform usampler2D u_cost;
uniform ivec2 u_firstBlock;
uniform int u_radius;
/** The step, and the sum of the differences as the bits of a uint. */
out ivec4 outVector;

void main() {
  int side = 2 * u_radius + 1;
  ivec2 center = (ivec2(gl_FragCoord.xy) - u_firstBlock) * side + u_radius;
  // Standing still wins a tie, and then the first step in reading order.
  ivec2 best = ivec2(0);
  uint least = texelFetch(u_cost, center, 0).r;
  for (int i = 0; i < ${(2 * MAX_SEARCH_RADIUS + 1) ** 2}; i++) {
    if (i >= side * side || least == 0u) break;
    ivec2 move = ivec2(i % side, i / side) - u_radius;
    uint sum = texelFetch(u_cost, center + move, 0).r;
    if (sum < least) {
      least = sum;
      best = move;
    }
  }
  outVector = ivec4(best, int(least), 0);
}
`;

/** The longest side of the texture that holds the sums. */
const COST_SIDE = 2048;

type Programs = { measure: Program; cost: Program; least: Program };
const programs = new Map<string, Programs>();
const getPrograms = (gl: WebGL2RenderingContext, measure: MotionMeasure): Programs => {
  let pair = programs.get(measure.key);
  if (!pair) {
    pair = {
      measure: linkProgram(gl, MEASURE_FS(measure), ["u_picture", "u_size"]),
      cost: linkProgram(gl, COST_FS(measure), [
        "u_current",
        "u_previous",
        "u_size",
        "u_firstBlock",
        "u_cell",
        "u_stride",
        "u_radius",
      ]),
      least: linkProgram(gl, LEAST_FS, ["u_cost", "u_firstBlock", "u_radius"]),
    };
    programs.set(measure.key, pair);
  }
  return pair;
};

const FORMATS = {
  ivec4: ["RGBA32I", "RGBA_INTEGER", "INT"],
  uint: ["R32UI", "RED_INTEGER", "UNSIGNED_INT"],
} as const;

const wholeNumbers = new WeakSet<TexEntry>();
/** A pooled texture that holds whole numbers. */
export const ensureWholeTexture = (
  gl: WebGL2RenderingContext,
  name: string,
  width: number,
  height: number,
  kind: keyof typeof FORMATS,
): TexEntry => {
  const entry = ensureTexture(gl, `${name}:${kind}`, width, height);
  if (wholeNumbers.has(entry)) return entry;
  const [internal, format, type] = FORMATS[kind];
  gl.bindTexture(gl.TEXTURE_2D, entry.tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl[internal], width, height, 0, gl[format], gl[type], null);
  wholeNumbers.add(entry);
  return entry;
};

/** Uploads rows of bytes as they are: the first row of the picture is row 0 of the texture. */
export const uploadRows = (
  gl: WebGL2RenderingContext,
  name: string,
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
): TexEntry => {
  const entry = ensureTexture(gl, name, width, height);
  gl.bindTexture(gl.TEXTURE_2D, entry.tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  return entry;
};

export const canSearchMotion = ({ width, height, cellSize, stride, radius }: MotionSearch) =>
  [cellSize, stride, radius].every(Number.isInteger) &&
  cellSize >= 1 &&
  cellSize <= MAX_SEARCH_CELL &&
  stride >= 1 &&
  radius >= 0 &&
  radius <= MAX_SEARCH_RADIUS &&
  width > 0 &&
  height > 0;

/**
 * Finds where every block of the picture was in the last one. The texture has one texel
 * for each block, from the top left: the step to the match in `rg`, and in `b` the sum
 * of the differences, as the bits of a uint. Null without WebGL2, or when the blocks or
 * the search are larger than the shader is made for.
 */
export const searchMotion = (search: MotionSearch): TexEntry | null => {
  if (!canSearchMotion(search)) return null;
  const context = getGLCtx();
  if (!context) return null;
  const { gl } = context;
  const { measure, width, height, cellSize, stride, radius } = search;
  const texels = width + 2 * PAD;
  if (texels > gl.getParameter(gl.MAX_TEXTURE_SIZE)) return null;
  const programs = getPrograms(gl, measure);
  const vao = getQuadVAO(gl);
  const bind = (unit: number, texture: TexEntry, location: WebGLUniformLocation | null) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture.tex);
    gl.uniform1i(location, unit);
  };

  const [measuredCurrent, measuredPrevious] = (["current", "previous"] as const).map((which) => {
    const picture = uploadRows(gl, "motionSearch:picture", search[which], width, height);
    const target = ensureWholeTexture(gl, `motionSearch:${which}`, texels, height, "ivec4");
    const { uniforms } = programs.measure;
    const setUniforms = () => {
      bind(0, picture, uniforms.u_picture);
      gl.uniform2i(uniforms.u_size, width, height);
    };
    drawPass(gl, target, texels, height, programs.measure, setUniforms, vao);
    return target;
  });

  // The sums of all steps lie side by side, a square of them for each block. As many
  // blocks at a time as fit in a texture of moderate size.
  const cols = Math.ceil(width / stride);
  const rows = Math.ceil(height / stride);
  const side = 2 * radius + 1;
  const batchCols = Math.min(cols, Math.floor(COST_SIDE / side));
  const batchRows = Math.min(rows, Math.floor(COST_SIDE / side));
  const cost = ensureWholeTexture(
    gl,
    "motionSearch:cost",
    batchCols * side,
    batchRows * side,
    "uint",
  );
  const field = ensureWholeTexture(gl, "motionSearch:field", cols, rows, "ivec4");
  gl.enable(gl.SCISSOR_TEST);
  for (let row = 0; row < rows; row += batchRows) {
    for (let col = 0; col < cols; col += batchCols) {
      const across = Math.min(batchCols, cols - col);
      const down = Math.min(batchRows, rows - row);
      gl.scissor(0, 0, across * side, down * side);
      drawPass(
        gl,
        cost,
        cost.w,
        cost.h,
        programs.cost,
        () => {
          const { uniforms } = programs.cost;
          bind(0, measuredCurrent, uniforms.u_current);
          bind(1, measuredPrevious, uniforms.u_previous);
          gl.uniform2i(uniforms.u_size, width, height);
          gl.uniform2i(uniforms.u_firstBlock, col, row);
          gl.uniform1i(uniforms.u_cell, cellSize);
          gl.uniform1i(uniforms.u_stride, stride);
          gl.uniform1i(uniforms.u_radius, radius);
        },
        vao,
      );
      gl.scissor(col, row, across, down);
      drawPass(
        gl,
        field,
        cols,
        rows,
        programs.least,
        () => {
          const { uniforms } = programs.least;
          bind(0, cost, uniforms.u_cost);
          gl.uniform2i(uniforms.u_firstBlock, col, row);
          gl.uniform1i(uniforms.u_radius, radius);
        },
        vao,
      );
    }
  }
  gl.disable(gl.SCISSOR_TEST);
  return field;
};

/** Reads a field back: four numbers for each block, see `searchMotion`. */
export const readMotion = (field: TexEntry): Int32Array | null => {
  const context = getGLCtx();
  if (!context) return null;
  const { gl } = context;
  const values = new Int32Array(field.w * field.h * 4);
  gl.bindFramebuffer(gl.FRAMEBUFFER, field.fbo);
  gl.readPixels(0, 0, field.w, field.h, gl.RGBA_INTEGER, gl.INT, values);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return gl.isContextLost() ? null : values;
};
