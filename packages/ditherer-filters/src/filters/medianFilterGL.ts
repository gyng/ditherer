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

// Per-channel median over a circular neighbourhood (radius ≤ 8), found bit by bit:
// the largest value that at most half of the samples lie below. Sorting would cost
// more, and so would clearing a histogram of 256 counts per channel for each pixel.
//
// Each radius has its own program. Up to radius 3 the samples are kept in an array of
// exactly their number. A larger array no longer fits the registers of a GPU, and
// reading the texels again for each bit is faster.
const LARGEST_KEPT = 3;

const buildFS = (radius: number): string => {
  const texels: string[] = [];
  for (let y = -radius; y <= radius; y++)
    for (let x = -radius; x <= radius; x++)
      if (x * x + y * y <= radius * radius) texels.push(`ivec2(${x}, ${y})`);
  const keep = radius <= LARGEST_KEPT;
  return `#version 300 es
precision highp float;
precision highp int;
out vec4 fragColor;
uniform sampler2D u_source;
const int COUNT = ${texels.length};
const ivec2 TEXELS[COUNT] = ivec2[COUNT](${texels.join(", ")});

vec3 read(int i) {
  ivec2 last = textureSize(u_source, 0) - 1;
  ivec2 texel = clamp(ivec2(gl_FragCoord.xy) + TEXELS[i], ivec2(0), last);
  return floor(texelFetch(u_source, texel, 0).rgb * 255.0 + 0.5);
}

void main() {
  ${keep ? "vec3 kept[COUNT];\n  for (int i = 0; i < COUNT; i++) kept[i] = read(i);" : ""}
  float middle = float(COUNT / 2);
  vec3 median = vec3(0.0);
  for (float bit = 128.0; bit >= 1.0; bit *= 0.5) {
    vec3 candidate = median + bit;
    vec3 below = vec3(0.0);
    for (int i = 0; i < COUNT; i++) below += vec3(lessThan(${keep ? "kept[i]" : "read(i)"}, candidate));
    median += bit * vec3(lessThanEqual(below, vec3(middle)));
  }
  fragColor = vec4(median / 255.0, texelFetch(u_source, ivec2(gl_FragCoord.xy), 0).a);
}
`;
};

const programs = new Map<number, Program>();
const programFor = (gl: WebGL2RenderingContext, radius: number): Program => {
  let program = programs.get(radius);
  if (!program) {
    program = linkProgram(gl, buildFS(radius), ["u_source"] as const);
    programs.set(radius, program);
  }
  return program;
};

export const medianFilterGLAvailable = (): boolean => glAvailable();

export const renderMedianFilterGL = (
  source: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  radius: number,
): HTMLCanvasElement | OffscreenCanvas | null => {
  if (radius > 8) return null;
  const ctx = getGLCtx();
  if (!ctx) return null;
  const { gl, canvas } = ctx;
  const prog = programFor(gl, Math.max(1, Math.min(8, Math.round(radius))));
  const vao = getQuadVAO(gl);
  resizeGLCanvas(canvas, width, height);
  const sourceTex = ensureTexture(gl, "medianFilter:source", width, height);
  uploadSourceTexture(gl, sourceTex, source);
  drawPass(
    gl,
    null,
    width,
    height,
    prog,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sourceTex.tex);
      gl.uniform1i(prog.uniforms.u_source, 0);
    },
    vao,
  );
  return readoutToCanvas(canvas, width, height);
};
