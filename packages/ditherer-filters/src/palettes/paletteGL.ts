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
import {
  HSV_NEAREST,
  LAB_NEAREST,
  OKLAB_NEAREST,
  RGB_APPROX,
  RGB_NEAREST,
} from "../constants/color";
import { referenceTable, rgba2hsva, rgba2laba, rgba2oklaba } from "../utils/index";

export const MAX_COLORS = 256;
const SPACES: Record<string, number> = {
  [RGB_NEAREST]: 1,
  [RGB_APPROX]: 2,
  [HSV_NEAREST]: 3,
  [LAB_NEAREST]: 4,
  [OKLAB_NEAREST]: 5,
};
const { x: WHITE_X, y: WHITE_Y, z: WHITE_Z } = referenceTable.CIE_1931.D65;

/**
 * For shaders that match colors: `nearestColor` gives the place in the list of the color closest to
 * one of 0 to 1. The same measures as `colorDistance`, so a picture looks alike on every backend.
 */
export const COLORS_GLSL = `
uniform int u_space;
uniform int u_count;
uniform vec3 u_colors[${MAX_COLORS}];
uniform vec3 u_places[${MAX_COLORS}];

vec3 toLight(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), greaterThan(c, vec3(0.04045)));
}
vec3 oklab(vec3 c) {
  vec3 light = toLight(c);
  vec3 lms = pow(vec3(
    dot(light, vec3(0.4122214708, 0.5363325363, 0.0514459929)),
    dot(light, vec3(0.2119034982, 0.6806995451, 0.1073969566)),
    dot(light, vec3(0.0883024619, 0.2817188376, 0.6299787005))), vec3(1.0 / 3.0));
  return vec3(
    dot(lms, vec3(0.2104542553, 0.793617785, -0.0040720468)),
    dot(lms, vec3(1.9779984951, -2.428592205, 0.4505937099)),
    dot(lms, vec3(0.0259040371, 0.7827717662, -0.808675766)));
}
vec3 lab(vec3 c) {
  vec3 light = toLight(c) * 100.0;
  vec3 xyz = vec3(
    dot(light, vec3(0.4124, 0.3576, 0.1805)),
    dot(light, vec3(0.2126, 0.7152, 0.0722)),
    dot(light, vec3(0.0193, 0.1192, 0.9505))) / vec3(${WHITE_X.toFixed(6)}, ${WHITE_Y.toFixed(6)}, ${WHITE_Z.toFixed(6)});
  xyz = mix(xyz * 7.787 + 16.0 / 116.0, pow(xyz, vec3(1.0 / 3.0)), greaterThan(xyz, vec3(0.008856)));
  return vec3(116.0 * xyz.y - 16.0, 500.0 * (xyz.x - xyz.y), 200.0 * (xyz.y - xyz.z));
}
vec3 hsv(vec3 c) {
  float high = max(c.r, max(c.g, c.b)), span = high - min(c.r, min(c.g, c.b));
  if (span <= 0.0) return vec3(0.0, 0.0, high);
  float hue = c.r == high ? (c.g - c.b) / span
    : c.g == high ? 2.0 + (c.b - c.r) / span : 4.0 + (c.r - c.g) / span;
  hue *= 60.0;
  return vec3(hue < 0.0 ? hue + 360.0 : hue, span / high, high);
}

int nearestColor(vec3 color) {
  vec3 place = color * 255.0;
  if (u_space == 3) place = hsv(color);
  else if (u_space == 4) place = lab(color);
  else if (u_space == 5) place = oklab(color);
  int best = 0;
  float least = 1e20;
  for (int i = 0; i < ${MAX_COLORS}; i++) {
    if (i >= u_count) break;
    vec3 d = place - u_places[i];
    float far;
    if (u_space == 2) {
      float red = (place.r + u_places[i].r) * 0.5;
      far = (2.0 + red / 256.0) * d.r * d.r + 4.0 * d.g * d.g + (2.0 + (255.0 - red) / 256.0) * d.b * d.b;
    } else {
      if (u_space == 3) d.x = min(abs(d.x), 360.0 - abs(d.x)) / 180.0;
      far = dot(d, d);
    }
    if (far < least) { least = far; best = i; }
  }
  return best;
}
`;

export const COLOR_UNIFORMS = ["u_space", "u_count", "u_colors[0]", "u_places[0]"] as const;

/** Whether the shaders know this measure and hold as many colors. */
export const canMatchColors = (colors: number[][], algorithm: string | null) =>
  !!algorithm && algorithm in SPACES && colors.length > 0 && colors.length <= MAX_COLORS;

export const setColorUniforms = (
  gl: WebGL2RenderingContext,
  uniforms: Partial<Record<string, WebGLUniformLocation | null>>,
  colors: number[][],
  algorithm: string,
  /** Where each color lies in this measure, when it is not simply where it is shown. */
  placed?: readonly (readonly number[])[],
) => {
  const space = SPACES[algorithm]!;
  const shown = new Float32Array(colors.length * 3);
  const places = new Float32Array(colors.length * 3);
  colors.forEach((color, index) => {
    const place =
      placed?.[index] ??
      (space === 3
        ? rgba2hsva(color)
        : space === 4
          ? rgba2laba(color)
          : space === 5
            ? rgba2oklaba(color)
            : color);
    for (let k = 0; k < 3; k += 1) {
      shown[index * 3 + k] = (color[k] ?? 0) / 255;
      places[index * 3 + k] = place[k] ?? 0;
    }
  });
  gl.uniform1i(uniforms.u_space ?? null, space);
  gl.uniform1i(uniforms.u_count ?? null, colors.length);
  gl.uniform3fv(uniforms["u_colors[0]"] ?? null, shown);
  gl.uniform3fv(uniforms["u_places[0]"] ?? null, places);
};

const FS = `#version 300 es
precision highp float;
precision highp int;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform bool u_linearRGB;
${COLORS_GLSL}
void main() {
  vec4 source = texture(u_source, v_uv);
  vec3 query = u_linearRGB ? toLight(source.rgb) : source.rgb;
  fragColor = vec4(u_colors[nearestColor(query)], source.a);
}`;

let program: Program | null = null;

/** Matches a picture to a list of colors, or gives null when the GPU cannot do it. */
export const renderColorsGL = (
  source: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  colors: number[][],
  algorithm: string,
  placed?: readonly (readonly number[])[],
  /** Quantize can supply matching coordinates in linear RGB scaled to 0..255. */
  linearRGB = false,
): HTMLCanvasElement | OffscreenCanvas | null => {
  if (!canMatchColors(colors, algorithm)) return null;
  const context = getGLCtx();
  if (!context) return null;
  const { gl, canvas } = context;
  if (gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_VECTORS) < MAX_COLORS * 2 + 16) return null;
  program ??= linkProgram(gl, FS, ["u_source", "u_linearRGB", ...COLOR_UNIFORMS]);
  const { uniforms } = program;
  const texture = ensureTexture(gl, "palette:source", width, height);
  uploadSourceTexture(gl, texture, source);
  resizeGLCanvas(canvas, width, height);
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
      gl.uniform1i(uniforms.u_linearRGB, linearRGB ? 1 : 0);
      setColorUniforms(gl, uniforms, colors, algorithm, placed);
    },
    getQuadVAO(gl),
  );
  return readoutToCanvas(canvas, width, height);
};
