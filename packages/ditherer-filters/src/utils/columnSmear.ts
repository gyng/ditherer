import {
  drawPass,
  ensureFloatTexture,
  ensureTexture,
  linkProgram,
  type Program,
  type TexEntry,
} from "../gl/index";
import { SRGB_GLSL } from "../filters/opticalConvolutionContracts";

// While a CCD is read out, every charge packet is shifted through the whole column, and light
// leaking past the shield adds to all of them alike. So smear is one number for each column.
const COLUMN_FS = `#version 300 es
precision highp float;
out vec4 fragColor;
uniform sampler2D u_source;
uniform vec2 u_res;
uniform float u_threshold;
${SRGB_GLSL}
void main() {
  float t = oc_srgbToLinear(vec3(u_threshold)).r;
  int rows = int(u_res.y);
  vec3 sum = vec3(0.0);
  for (int y = 0; y < 16384; y++) {
    if (y >= rows) break;
    vec4 c = texelFetch(u_source, ivec2(int(gl_FragCoord.x), y), 0);
    // Only what is bright as a whole counts as a light. A strong red may be just red paint.
    vec3 light = oc_srgbToLinear(c.rgb);
    float excess = max(0.0, dot(light, vec3(0.2126, 0.7152, 0.0722)) - t);
    sum += light / max(0.001, max(light.r, max(light.g, light.b))) * excess * c.a;
  }
  fragColor = vec4(sum / max(0.001, 1.0 - t) / u_res.y, 1.0);
}
`;

/**
 * The light that a column adds to each of its pixels. How far a clipped pixel was over the limit
 * is unknown, and a large white area is mostly just at it, so this levels off with its height.
 */
export const SMEAR_GLSL = `
vec3 smearLight(vec3 column) { return 0.35 * (1.0 - exp(-12.0 * column)); }
`;

let program: Program | null = null;

/** Draws a row with the overexposed light of each column. */
export const drawColumnSums = (
  gl: WebGL2RenderingContext,
  vao: WebGLVertexArrayObject,
  source: TexEntry,
  width: number,
  height: number,
  threshold: number,
): TexEntry => {
  const { uniforms } = (program ??= linkProgram(gl, COLUMN_FS, [
    "u_source",
    "u_res",
    "u_threshold",
  ]));
  const sums =
    ensureFloatTexture(gl, "columnSmear", width, 1) ?? ensureTexture(gl, "columnSmear8", width, 1);
  const setUniforms = () => {
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, source.tex);
    gl.uniform1i(uniforms.u_source, 0);
    gl.uniform2f(uniforms.u_res, width, height);
    gl.uniform1f(uniforms.u_threshold, threshold);
  };
  drawPass(gl, sums, width, 1, program, setUniforms, vao);
  return sums;
};
