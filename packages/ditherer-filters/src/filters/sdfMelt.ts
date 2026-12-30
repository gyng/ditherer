import { COLOR, PALETTE, RANGE } from "../constants/controlTypes";
import { defineFilter } from "./types";
import { nearest } from "../palettes/index";
import { applyPalettePassToCanvas, paletteIsIdentity } from "../palettes/backend";
import { logFilterBackend } from "../utils/index";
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
import { buildSdfField, SDF_GLSL } from "../utils/sdfJumpFlood";

const MELT_GLSL = `
uniform float u_melt;
uniform float u_time;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1,0)), f.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), f.x), f.y);
}
// Where in the picture what has run down to a place comes from.
vec2 above(vec2 at) { return at + vec2(0.0, u_melt * noise(vec2(at.x * 9.0, u_time)) * 0.04); }
`;

// The melted silhouette in white, for the distance field.
export const SHAPE_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform float u_threshold;
uniform float u_noiseScale;
${MELT_GLSL}
void main() {
  vec3 c = texture(u_source, above(v_uv)).rgb;
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float wobble = (noise(v_uv * u_noiseScale + vec2(0.0, u_time)) - 0.5) * 0.22;
  float drip = sin((v_uv.x * u_noiseScale + noise(vec2(v_uv.x * 8.0, u_time))) * 3.14159) * u_melt * 0.08;
  float field = lum - u_threshold + wobble * u_melt + drip - v_uv.y * u_melt * 0.08;
  fragColor = vec4(vec3(step(0.0, field)), 1.0);
}`;

export const FS = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform sampler2D u_sdf;
uniform vec2 u_res;
uniform float u_inflate;
uniform float u_bevel;
uniform float u_metallic;
uniform vec3 u_background;
${MELT_GLSL}
${SDF_GLSL}
// Pixels inside the silhouette, negative outside.
float depthAt(ivec2 p) { return u_inflate - signedDistanceAt(u_sdf, p, u_res); }

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float depth = depthAt(p);
  float inside = smoothstep(-0.75, 0.75, depth);
  vec3 background = u_background / 255.0;
  if (inside <= 0.001) { fragColor = vec4(background, 1.0); return; }

  // A quarter circle from the edge up to the flat top.
  vec2 slope = vec2(depthAt(p + ivec2(2, 0)) - depthAt(p - ivec2(2, 0)), depthAt(p + ivec2(0, 2)) - depthAt(p - ivec2(0, 2)));
  float tilt = 1.0 - clamp(depth / max(1.0, u_bevel * 12.0), 0.0, 1.0);
  vec3 normal = vec3(-slope / max(length(slope), 0.001) * tilt, sqrt(max(0.02, 1.0 - tilt * tilt)));
  normal = normalize(normal);
  vec3 light = normalize(vec3(-0.45, 0.65, 0.8));
  float diffuse = 0.28 + 0.85 * max(dot(normal, light), 0.0);
  float spec = pow(max(dot(reflect(-light, normal), vec3(0,0,1)), 0.0), mix(10.0, 72.0, u_metallic)) * u_metallic;
  vec3 material = texture(u_source, above(v_uv)).rgb;
  fragColor = vec4(mix(background, clamp(material * diffuse + spec, 0.0, 1.0), inside), 1.0);
}`;

type Cache = { shape: Program; render: Program };
let cache: Cache | null = null;
const getPrograms = (gl: WebGL2RenderingContext): Cache => {
  cache ??= {
    shape: linkProgram(gl, SHAPE_FS, [
      "u_source",
      "u_threshold",
      "u_noiseScale",
      "u_melt",
      "u_time",
    ]),
    render: linkProgram(gl, FS, [
      "u_source",
      "u_sdf",
      "u_res",
      "u_inflate",
      "u_bevel",
      "u_metallic",
      "u_background",
      "u_melt",
      "u_time",
    ]),
  };
  return cache;
};

export const optionTypes = {
  threshold: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.48,
    desc: "Luminance isosurface used as the melt boundary",
  },
  inflate: {
    type: RANGE,
    range: [-24, 24],
    step: 1,
    default: 5,
    desc: "Expand or erode the signed-distance silhouette",
  },
  melt: {
    type: RANGE,
    range: [0, 2],
    step: 0.05,
    default: 0.85,
    desc: "Downward distortion and boundary wobble",
  },
  noiseScale: {
    type: RANGE,
    range: [1, 40],
    step: 1,
    default: 12,
    desc: "Scale of the animated melt field",
  },
  bevel: { type: RANGE, range: [0.1, 4], step: 0.1, default: 1.4, desc: "Inflated edge curvature" },
  metallic: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.5,
    desc: "Liquid-chrome highlight response",
  },
  animateSpeed: {
    type: RANGE,
    rate: true,
    range: [0, 3],
    step: 0.05,
    default: 0.55,
    desc: "Melt-field animation speed",
  },
  background: { type: COLOR, default: [15, 12, 22], desc: "Color outside the melted silhouette" },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette quantization" },
};

export const defaults = {
  threshold: optionTypes.threshold.default,
  inflate: optionTypes.inflate.default,
  melt: optionTypes.melt.default,
  noiseScale: optionTypes.noiseScale.default,
  bevel: optionTypes.bevel.default,
  metallic: optionTypes.metallic.default,
  animateSpeed: optionTypes.animateSpeed.default,
  background: optionTypes.background.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

const sdfMelt = (input: HTMLCanvasElement | OffscreenCanvas, options = defaults) => {
  const runtime = options as typeof defaults & { _frameIndex?: number };
  const W = input.width,
    H = input.height;
  const context = getGLCtx();
  if (!context) return input;
  const { gl, canvas } = context;
  const { shape, render } = getPrograms(gl);
  const vao = getQuadVAO(gl);
  const time = (runtime._frameIndex ?? 0) * options.animateSpeed * 0.035;
  resizeGLCanvas(canvas, W, H);
  const source = ensureTexture(gl, "sdfMelt:source", W, H);
  uploadSourceTexture(gl, source, input);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  const silhouette = ensureTexture(gl, "sdfMelt:silhouette", W, H);
  drawPass(
    gl,
    silhouette,
    W,
    H,
    shape,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, source.tex);
      gl.uniform1i(shape.uniforms.u_source, 0);
      gl.uniform1f(shape.uniforms.u_threshold, options.threshold);
      gl.uniform1f(shape.uniforms.u_noiseScale, options.noiseScale);
      gl.uniform1f(shape.uniforms.u_melt, options.melt);
      gl.uniform1f(shape.uniforms.u_time, time);
    },
    vao,
  );
  const field = buildSdfField({
    gl,
    sourceTexture: silhouette,
    width: W,
    height: H,
    threshold: 0.5,
    key: "sdfMelt",
  });
  if (!field) return input;
  drawPass(
    gl,
    null,
    W,
    H,
    render,
    () => {
      const u = render.uniforms;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, source.tex);
      gl.uniform1i(u.u_source, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, field.tex);
      gl.uniform1i(u.u_sdf, 1);
      gl.uniform2f(u.u_res, W, H);
      gl.uniform1f(u.u_inflate, options.inflate);
      gl.uniform1f(u.u_melt, options.melt);
      gl.uniform1f(u.u_bevel, options.bevel);
      gl.uniform1f(u.u_metallic, options.metallic);
      gl.uniform1f(u.u_time, time);
      gl.uniform3f(
        u.u_background,
        options.background[0],
        options.background[1],
        options.background[2],
      );
    },
    vao,
  );
  const rendered = readoutToCanvas(canvas, W, H);
  if (!rendered) return input;
  const identity = paletteIsIdentity(options.palette);
  logFilterBackend(
    "SDF Melt",
    "WebGL2",
    `inflate=${options.inflate}${identity ? "" : "+palettePass"}`,
  );
  return identity
    ? rendered
    : (applyPalettePassToCanvas(rendered, W, H, options.palette) ?? rendered);
};

export default defineFilter({
  name: "SDF Melt",
  func: sdfMelt,
  optionTypes,
  options: defaults,
  defaults,
  description: "Inflate, erode, and melt a source-derived signed-distance silhouette",
  temporal: true,
  autoAnimate: true,
  autoAnimateFps: 30,
  requiresGL: true,
});
