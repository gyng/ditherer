import {
  drawPass,
  ensureTexture,
  getGLCtx,
  getQuadVAO,
  linkProgram,
  readoutToCanvas,
  resizeGLCanvas,
  uploadSourceTexture,
  type Program,
} from "../gl/index";

const MAX_PALETTE = 64;

// Median Cut and Octree Quantize choose a palette on the CPU and match
// each pixel in RGB byte coordinates. Exact ties go to the first color.
const FS = `#version 300 es
precision highp float;
precision highp int;
out vec4 fragColor;
uniform sampler2D u_source;
uniform int u_count;
uniform vec3 u_palette[${MAX_PALETTE}];

void main() {
  vec4 src = texelFetch(u_source, ivec2(gl_FragCoord.xy), 0);
  vec3 pixel = floor(src.rgb * 255.0 + 0.5);
  vec3 best = vec3(0.0);
  float least = 1e20;
  for (int i = 0; i < ${MAX_PALETTE}; i++) {
    if (i >= u_count) break;
    vec3 d = pixel - u_palette[i];
    float score = dot(d, d);
    if (score < least) {
      least = score;
      best = u_palette[i];
    }
  }
  fragColor = vec4(best / 255.0, src.a);
}
`;

let program: Program | null = null;

export function renderAdaptivePaletteGL(
  source: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  palette: number[][],
): HTMLCanvasElement | OffscreenCanvas | null {
  if (palette.length === 0 || palette.length > MAX_PALETTE) return null;
  const ctx = getGLCtx();
  if (!ctx) return null;
  const { gl, canvas } = ctx;
  program ??= linkProgram(gl, FS, ["u_source", "u_count", "u_palette[0]"]);
  const { uniforms } = program;
  const texture = ensureTexture(gl, "adaptivePalette:source", width, height);
  uploadSourceTexture(gl, texture, source);
  resizeGLCanvas(canvas, width, height);
  const colors = new Float32Array(palette.length * 3);
  for (let i = 0; i < palette.length; i++) {
    colors[i * 3] = palette[i][0];
    colors[i * 3 + 1] = palette[i][1];
    colors[i * 3 + 2] = palette[i][2];
  }
  drawPass(
    gl,
    null,
    width,
    height,
    program,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture.tex);
      gl.uniform1i(uniforms.u_source, 0);
      gl.uniform1i(uniforms.u_count, palette.length);
      gl.uniform3fv(uniforms["u_palette[0]"], colors);
    },
    getQuadVAO(gl),
  );
  return readoutToCanvas(canvas, width, height);
}
