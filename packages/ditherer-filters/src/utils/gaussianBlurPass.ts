import { drawPass, linkProgram, type Program, type TexEntry } from "../gl/index";

// A separable Gaussian for filters that blur one texture into another. Each read
// falls between two texels, where the linear filter mixes them in the right
// proportion, so a kernel of n texels takes about n / 2 reads.

const MAX_PAIRS = 96;

const BLUR_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_input;
uniform vec2  u_axis;               // one texel along the blur
uniform float u_center;             // weight of the middle texel
uniform int   u_pairs;
uniform vec2  u_kernel[${MAX_PAIRS}]; // offset in texels, weight
void main() {
  vec4 sum = texture(u_input, v_uv) * u_center;
  for (int i = 0; i < u_pairs; i++) {
    vec2 offset = u_axis * u_kernel[i].x;
    sum += (texture(u_input, v_uv + offset) + texture(u_input, v_uv - offset)) * u_kernel[i].y;
  }
  fragColor = sum;
}
`;

/** Weights for `radius` texels on each side, two texels to a pair. */
export const gaussianPairs = (
  sigma: number,
  radius: number,
): { center: number; pairs: [offset: number, weight: number][] } => {
  const reach = Math.max(0, Math.min(MAX_PAIRS * 2, Math.round(radius)));
  const weight = (k: number) =>
    k <= reach ? Math.exp(-(k * k) / (2 * Math.max(1e-6, sigma * sigma))) : 0;
  let total = weight(0);
  for (let k = 1; k <= reach; k++) total += 2 * weight(k);
  const pairs: [number, number][] = [];
  for (let k = 1; k <= reach; k += 2) {
    const near = weight(k);
    const far = weight(k + 1);
    if (near + far > 0) pairs.push([k + far / (near + far), (near + far) / total]);
  }
  return { center: weight(0) / total, pairs };
};

let program: Program | null = null;

const useLinear = (gl: WebGL2RenderingContext, texture: WebGLTexture): void => {
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
};

/** Blurs `source` into `target` by way of `scratch`, all of the same size. */
export const drawGaussianBlur = (
  gl: WebGL2RenderingContext,
  vao: WebGLVertexArrayObject,
  source: TexEntry,
  scratch: TexEntry,
  target: TexEntry,
  width: number,
  height: number,
  sigma: number,
  radius = Math.ceil(sigma * 3),
): void => {
  program ??= linkProgram(gl, BLUR_FS, [
    "u_input",
    "u_axis",
    "u_center",
    "u_pairs",
    "u_kernel[0]",
  ] as const);
  const { prog, uniforms } = program;
  const { center, pairs } = gaussianPairs(sigma, radius);
  const kernel = new Float32Array(pairs.flat());
  const pass = (from: TexEntry, to: TexEntry, axisX: number, axisY: number) =>
    drawPass(
      gl,
      to,
      width,
      height,
      { prog, uniforms },
      () => {
        useLinear(gl, from.tex);
        gl.uniform1i(uniforms.u_input, 0);
        gl.uniform2f(uniforms.u_axis, axisX, axisY);
        gl.uniform1f(uniforms.u_center, center);
        gl.uniform1i(uniforms.u_pairs, pairs.length);
        if (kernel.length > 0) gl.uniform2fv(uniforms["u_kernel[0]"], kernel);
      },
      vao,
    );
  pass(source, scratch, 1 / width, 0);
  pass(scratch, target, 0, 1 / height);
};
