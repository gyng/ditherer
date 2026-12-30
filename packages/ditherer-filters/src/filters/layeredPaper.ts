import { BOOL, COLOR, PALETTE, RANGE } from "../constants/controlTypes";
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
  type TexEntry,
} from "../gl/index";
import { applyPalettePassToCanvas, paletteIsIdentity } from "../palettes/backend";
import { nearest } from "../palettes/index";
import { logFilterBackend } from "../utils/index";
import { defineFilter, type FilterCanvas } from "./types";

const HEAD = `#version 300 es
precision highp float;
in vec2 v_uv; out vec4 fragColor;
uniform sampler2D u_source;
uniform vec2 u_res;
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
`;

// Brightness blurred along one axis, in 16 bits (RG), so that the outlines of
// the sheets do not follow the steps of 8 bits. Blue says how much of it was
// transparent, which must not count as dark. WebGPU, which takes opaque pictures
// only, leaves that out of its texture and reads 0.
export const BLUR_FS = `${HEAD}
uniform vec2 u_axis;
uniform float u_sigma;
uniform float u_first;
// Brightness times opacity, and opacity.
vec2 at(vec2 p) {
  vec4 c = texture(u_source, (clamp(p, vec2(0.0), u_res - 1.0) + 0.5) / u_res);
  float solid = u_first > 0.5 ? c.a : 1.0 - c.b;
  float light = u_first > 0.5 ? lum(c.rgb) : (c.r * 255.0 * 256.0 + c.g * 255.0) / 65535.0;
  return vec2(light * solid, solid);
}
void main() {
  vec2 p = floor(v_uv * u_res);
  vec2 sum = at(p);
  float weight = 1.0;
  float reach = ceil(u_sigma * 2.5);
  for (int i = 1; i <= 64; i++) {
    float d = float(i);
    if (d > reach) break;
    float w = exp(-0.5 * d * d / (u_sigma * u_sigma));
    vec2 pair = at(p + u_axis * d) + at(p - u_axis * d);
    sum = vec2(dot(vec2(sum.x, pair.x), vec2(1.0, w)), dot(vec2(sum.y, pair.y), vec2(1.0, w)));
    weight += 2.0 * w;
  }
  float v = floor(dot(vec2(clamp(sum.x / max(sum.y, 1e-6), 0.0, 1.0), 1.0), vec2(65535.0, 0.5)));
  float high = floor(v / 256.0);
  fragColor = vec4(high / 255.0, (v - high * 256.0) / 255.0, 1.0 - sum.y / weight, 1.0);
}
`;

export const PAPER_FS = `${HEAD}
uniform sampler2D u_blurred;
uniform float u_layers;
uniform float u_smooth;
uniform float u_shadow;
uniform float u_useColor;
uniform vec3 u_low;
uniform vec3 u_high;
vec4 raw(vec2 p) { vec2 uv = clamp(p / u_res, 0.0, 1.0); return texture(u_source, vec2(uv.x, 1.0 - uv.y)); }
vec3 area(vec2 p, float size) {
  vec4 sum = vec4(0.0);
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) {
    vec4 c = raw(p + (vec2(x, y) - 1.5) * size * 0.25);
    sum += vec4(c.rgb * c.a, c.a);
  }
  return sum.rgb / max(sum.a, 1e-6);
}
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
             mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float level(vec2 p) {
  vec2 uv = clamp(p / u_res, 0.0, 1.0);
  vec2 c = texture(u_blurred, vec2(uv.x, 1.0 - uv.y)).rg * 255.0;
  return min(floor((c.r * 256.0 + c.g) / 65535.0 * u_layers), u_layers - 1.0);
}
vec3 sheetColor(vec2 p) {
  float here = level(p), dark = 0.0;
  for (int i = 1; i <= 5; i++) {
    float far = float(i) / 5.0;
    float over = level(p - vec2(0.6, 0.8) * u_shadow * far) - here;
    dark = max(dark, step(0.5, over) * (1.0 - 0.75 * far / max(over, 1.0)));
  }
  float edge = step(0.5, here - level(p + vec2(1.0, 1.3)));
  float t = here / max(u_layers - 1.0, 1.0);
  vec3 c = mix(u_low, u_high, t);
  if (u_useColor > 0.5) { c = area(p, u_smooth * 6.0); c *= (0.25 + 0.75 * t) / max(lum(c), 0.12); }
  float grain = (noise(p * 0.8 + here * 31.0) - 0.5) * 0.07 + (noise(p * vec2(0.09, 0.4) + here * 7.0) - 0.5) * 0.05;
  return (c + grain) * (1.0 - 0.6 * dark) + edge * 0.12;
}
void main() {
  vec2 p = vec2(v_uv.x, 1.0 - v_uv.y) * u_res;
  fragColor = vec4(clamp(sheetColor(p), 0.0, 1.0), raw(p).a);
}
`;

export const optionTypes = {
  layers: { type: RANGE, range: [2, 12], step: 1, default: 6, desc: "Number of sheets" },
  smooth: {
    type: RANGE,
    range: [1, 30],
    step: 1,
    default: 8,
    label: "Smoothness",
    desc: "How simple the cut shapes are",
  },
  shadow: {
    type: RANGE,
    range: [0, 20],
    step: 1,
    default: 8,
    desc: "How far apart the sheets are",
  },
  useColor: {
    type: BOOL,
    default: false,
    label: "Picture colors",
    desc: "Color each sheet from the picture",
  },
  low: { type: COLOR, default: [24, 44, 84], label: "Bottom", desc: "Color of the lowest sheet" },
  high: {
    type: COLOR,
    default: [250, 226, 190],
    label: "Top",
    desc: "Color of the highest sheet",
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette" },
};

export const defaults = {
  layers: optionTypes.layers.default,
  smooth: optionTypes.smooth.default,
  shadow: optionTypes.shadow.default,
  useColor: optionTypes.useColor.default,
  low: optionTypes.low.default,
  high: optionTypes.high.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

type Programs = { blur: Program; paper: Program };
let programs: Programs | null = null;
const getPrograms = (gl: WebGL2RenderingContext): Programs =>
  (programs ??= {
    blur: linkProgram(gl, BLUR_FS, ["u_source", "u_res", "u_axis", "u_sigma", "u_first"] as const),
    paper: linkProgram(gl, PAPER_FS, [
      "u_source",
      "u_blurred",
      "u_res",
      "u_layers",
      "u_smooth",
      "u_shadow",
      "u_useColor",
      "u_low",
      "u_high",
    ] as const),
  });

const layeredPaper = (input: FilterCanvas, given: Partial<typeof defaults> = defaults) => {
  const options = { ...defaults, ...given };
  const context = getGLCtx();
  if (!context) return input;
  const { gl, canvas } = context;
  const { width, height } = input;
  const { blur, paper } = getPrograms(gl);
  const vao = getQuadVAO(gl);
  resizeGLCanvas(canvas, width, height);
  const source = ensureTexture(gl, "layeredPaper:source", width, height);
  uploadSourceTexture(gl, source, input);
  const across = ensureTexture(gl, "layeredPaper:across", width, height);
  const blurred = ensureTexture(gl, "layeredPaper:blurred", width, height);

  const blurInto = (target: TexEntry, from: TexEntry, x: number, y: number) =>
    drawPass(
      gl,
      target,
      width,
      height,
      blur,
      () => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, from.tex);
        gl.uniform1i(blur.uniforms.u_source, 0);
        gl.uniform2f(blur.uniforms.u_res, width, height);
        gl.uniform2f(blur.uniforms.u_axis, x, y);
        gl.uniform1f(blur.uniforms.u_sigma, Math.max(0.5, options.smooth * 0.8));
        gl.uniform1f(blur.uniforms.u_first, from === source ? 1 : 0);
      },
      vao,
    );
  blurInto(across, source, 1, 0);
  blurInto(blurred, across, 0, 1);

  drawPass(
    gl,
    null,
    width,
    height,
    paper,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, source.tex);
      gl.uniform1i(paper.uniforms.u_source, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, blurred.tex);
      gl.uniform1i(paper.uniforms.u_blurred, 1);
      gl.uniform2f(paper.uniforms.u_res, width, height);
      gl.uniform1f(paper.uniforms.u_layers, options.layers);
      gl.uniform1f(paper.uniforms.u_smooth, options.smooth);
      gl.uniform1f(paper.uniforms.u_shadow, options.shadow);
      gl.uniform1f(paper.uniforms.u_useColor, options.useColor ? 1 : 0);
      const [lowR, lowG, lowB] = options.low;
      const [highR, highG, highB] = options.high;
      gl.uniform3f(paper.uniforms.u_low, lowR / 255, lowG / 255, lowB / 255);
      gl.uniform3f(paper.uniforms.u_high, highR / 255, highG / 255, highB / 255);
    },
    vao,
  );

  const rendered = readoutToCanvas(canvas, width, height);
  if (!rendered) return input;
  const isPlain = paletteIsIdentity(options.palette);
  logFilterBackend("Layered Paper", "WebGL2", isPlain ? "" : "palettePass");
  return isPlain
    ? rendered
    : (applyPalettePassToCanvas(rendered, width, height, options.palette) ?? rendered);
};

export default defineFilter({
  name: "Layered Paper",
  func: layeredPaper,
  optionTypes,
  options: defaults,
  defaults,
  description: "Cut the picture from stacked sheets of paper that cast shadows",
  requiresGL: true,
});
