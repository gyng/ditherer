import { RANGE, PALETTE } from "../constants/controlTypes";
import { nearest } from "../palettes/index";
import { logFilterBackend, releasePooledCanvas } from "../utils/index";
import { normalizeRangeOption } from "../utils/filterOptions";
import { defineFilter } from "./types";
import { applyPalettePassToCanvas, paletteIsIdentity } from "../palettes/backend";
import { renderMedianFilterGL } from "./medianFilterGL";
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

export const optionTypes = {
  radius: {
    type: RANGE,
    range: [1, 8],
    step: 1,
    default: 2,
    desc: "Neighborhood radius for median calculation",
  },
  threshold: {
    type: RANGE,
    range: [0, 50],
    step: 1,
    default: 0,
    desc: "Only replace pixels that differ from the median by more than this, which removes specks and keeps detail. 0 replaces every pixel",
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette and quantization" },
};

export const defaults = {
  radius: optionTypes.radius.default,
  threshold: optionTypes.threshold.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

const GATE_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_source;
uniform sampler2D u_median;
uniform vec2  u_res;
uniform float u_threshold;   // 0..255

void main() {
  vec2 px = v_uv * u_res;
  float x = floor(px.x);
  float y = u_res.y - 1.0 - floor(px.y);
  vec2 suv = vec2((x + 0.5) / u_res.x, 1.0 - (y + 0.5) / u_res.y);
  vec4 src = texture(u_source, suv);
  vec3 s = src.rgb * 255.0;
  vec3 m = texture(u_median, suv).rgb * 255.0;
  vec3 d = abs(s - m);
  // Per channel: outlier (|s-m| > threshold) takes the median, else keeps s.
  vec3 pick = mix(s, m, step(u_threshold + 0.5, d));
  vec3 rgb = clamp(pick / 255.0, 0.0, 1.0);
  fragColor = vec4(rgb, src.a);
}
`;

type Cache = { gate: Program };
let _cache: Cache | null = null;
const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    gate: linkProgram(gl, GATE_FS, ["u_source", "u_median", "u_res", "u_threshold"] as const),
  };
  return _cache;
};

/** Takes the median only where the source is far from it, so edges and detail survive. */
const keepDetail = (input: any, median: HTMLCanvasElement | OffscreenCanvas, threshold: number) => {
  const ctx = getGLCtx();
  if (!ctx) return median;
  const { gl, canvas } = ctx;
  const { width: W, height: H } = input;
  const { gate } = initCache(gl);
  resizeGLCanvas(canvas, W, H);
  const sourceTex = ensureTexture(gl, "medianFilter:gateSource", W, H);
  const medianTex = ensureTexture(gl, "medianFilter:gateMedian", W, H);
  uploadSourceTexture(gl, sourceTex, input);
  uploadSourceTexture(gl, medianTex, median);
  releasePooledCanvas(median);
  drawPass(
    gl,
    null,
    W,
    H,
    gate,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sourceTex.tex);
      gl.uniform1i(gate.uniforms.u_source, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, medianTex.tex);
      gl.uniform1i(gate.uniforms.u_median, 1);
      gl.uniform2f(gate.uniforms.u_res, W, H);
      gl.uniform1f(gate.uniforms.u_threshold, threshold);
    },
    getQuadVAO(gl),
  );
  return readoutToCanvas(canvas, W, H);
};

const medianFilter = (input: any, options: Partial<typeof defaults> = defaults) => {
  const radius = normalizeRangeOption(options.radius, defaults.radius, 1, 8, true);
  const threshold = normalizeRangeOption(options.threshold, defaults.threshold, 0, 50);
  const palette = options.palette ?? defaults.palette;
  const W = input.width,
    H = input.height;
  const median = renderMedianFilterGL(input, W, H, radius);
  if (!median) return input;
  const rendered = threshold > 0 ? keepDetail(input, median, threshold) : median;
  if (!rendered) return input;
  const identity = paletteIsIdentity(palette);
  const out = identity ? rendered : applyPalettePassToCanvas(rendered, W, H, palette);
  logFilterBackend("Median Filter", "WebGL2", `r=${radius}${identity ? "" : "+palettePass"}`);
  return out ?? input;
};

export default defineFilter({
  name: "Median Filter",
  func: medianFilter,
  optionTypes,
  options: defaults,
  defaults,
  requiresGL: true,
});
