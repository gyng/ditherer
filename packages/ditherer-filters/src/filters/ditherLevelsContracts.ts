import { reducePaletteToCap } from "../utils/index";
import { srgbToLinear } from "./opticalConvolutionContracts";

export const SPREAD_COST = 0.02;

export const hash32 = (value: number) => {
  let x = value >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return (x ^ (x >>> 16)) >>> 0;
};

export const triangleSeed = (seed: number, frame: number) => hash32(seed + frame * 0x9e3779b1) || 1;

/**
 * Shared level choice for the noise and threshold dithers.
 *
 * Output levels are evenly spaced in sRGB. A value between two of them picks the
 * upper one when its position between the two exceeds the threshold. In linear mode
 * that position is measured in light, so the dithered area has the brightness of
 * the source; in sRGB mode it is measured on the encoded values.
 *
 * Needs SRGB_GLSL before it.
 */
export const DITHER_LEVELS_GLSL = `
vec3 dl_pickLevel(vec3 srgb, vec3 threshold, vec3 levels, bool linearLight) {
  vec3 steps = max(levels - 1.0, vec3(1.0));
  vec3 s = clamp(srgb, 0.0, 1.0);
  vec3 lo = min(floor(s * steps + 1e-4), steps - 1.0);
  vec3 a = lo / steps;
  vec3 b = (lo + 1.0) / steps;
  vec3 f = s * steps - lo;
  if (linearLight) {
    vec3 la = oc_srgbToLinear(a);
    f = (oc_srgbToLinear(s) - la) / (oc_srgbToLinear(b) - la);
  }
  return mix(a, b, step(threshold, f));
}
`;

/** The same choice for one channel on the CPU. Values are sRGB, 0 to 1. */
export const pickDitherLevel = (
  srgb: number,
  threshold: number,
  levels: number,
  linearLight: boolean,
): number => {
  const steps = Math.max(1, levels - 1);
  const s = Math.max(0, Math.min(1, srgb));
  const lo = Math.min(Math.floor(s * steps + 1e-4), steps - 1);
  const a = lo / steps;
  const b = (lo + 1) / steps;
  const f = linearLight
    ? (srgbToLinear(s) - srgbToLinear(a)) / (srgbToLinear(b) - srgbToLinear(a))
    : s * steps - lo;
  return f >= threshold ? b : a;
};

export const MAX_DITHER_COLORS = 256;

/**
 * The same choice for a palette of colors: the closest color and the one that,
 * mixed with it, comes nearest to the source. A color far from the first costs
 * more, as it makes the dither coarse.
 *
 * Needs SRGB_GLSL before it, and the uniforms from `uploadDitherColors`.
 */
export const DITHER_COLORS_GLSL = `
uniform vec3 u_ditherColors[${MAX_DITHER_COLORS}];
uniform int  u_ditherCount;
vec3 dl_pickColor(vec3 srgb, float threshold, bool linearLight) {
  vec3 p = linearLight ? oc_srgbToLinear(srgb) : srgb;
  vec3 first = vec3(0.0);
  vec3 firstOut = vec3(0.0);
  float best = 1e9;
  for (int i = 0; i < u_ditherCount; i++) {
    vec3 c = linearLight ? oc_srgbToLinear(u_ditherColors[i]) : u_ditherColors[i];
    vec3 d = p - c;
    float dist = dot(d, d);
    if (dist < best) { best = dist; first = c; firstOut = u_ditherColors[i]; }
  }
  vec3 secondOut = firstOut;
  float share = 0.0;
  best = 1e9;
  for (int i = 0; i < u_ditherCount; i++) {
    vec3 c = linearLight ? oc_srgbToLinear(u_ditherColors[i]) : u_ditherColors[i];
    vec3 axis = c - first;
    float len2 = dot(axis, axis);
    if (len2 < 1e-8) continue;
    float t = clamp(dot(p - first, axis) / len2, 0.0, 1.0);
    vec3 d = p - first - axis * t;
    float cost = dot(d, d) + ${SPREAD_COST} * t * (1.0 - t) * len2;
    if (cost < best) { best = cost; secondOut = u_ditherColors[i]; share = t; }
  }
  return share > threshold ? secondOut : firstOut;
}
`;

export const DITHER_COLOR_UNIFORMS = ["u_ditherColors[0]", "u_ditherCount"] as const;

/** The colors a palette offers, or null for one that is only a number of levels. */
export const ditherColorsOf = (palette: unknown): number[][] | null => {
  const colors = (palette as { options?: { colors?: number[][] } } | undefined)?.options?.colors;
  return Array.isArray(colors) && colors.length > 0
    ? reducePaletteToCap(colors, MAX_DITHER_COLORS)
    : null;
};

export const uploadDitherColors = (
  gl: WebGL2RenderingContext,
  uniforms: Record<(typeof DITHER_COLOR_UNIFORMS)[number], WebGLUniformLocation | null>,
  colors: number[][] | null,
): void => {
  gl.uniform1i(uniforms.u_ditherCount, colors?.length ?? 0);
  if (!colors) return;
  const flat = new Float32Array(colors.length * 3);
  colors.forEach((color, i) => {
    for (let ch = 0; ch < 3; ch++) flat[i * 3 + ch] = (color[ch] ?? 0) / 255;
  });
  gl.uniform3fv(uniforms["u_ditherColors[0]"], flat);
};

/** `dl_pickColor` on the CPU. Source in sRGB, 0 to 1; the colors in bytes. */
export const pickDitherColor = (
  srgb: number[],
  threshold: number,
  colors: number[][],
  linearLight: boolean,
): number[] => {
  const work = (value: number) => (linearLight ? srgbToLinear(value) : value);
  const p = srgb.map(work);
  const candidates = colors.map((color) => color.slice(0, 3).map((value) => work(value / 255)));
  const length2 = (v: number[]) => v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
  let first = 0;
  let best = Infinity;
  candidates.forEach((c, i) => {
    const dist = length2(p.map((value, ch) => value - c[ch]));
    if (dist < best) {
      best = dist;
      first = i;
    }
  });
  let second = first;
  let share = 0;
  best = Infinity;
  const from = candidates[first];
  candidates.forEach((c, i) => {
    const axis = c.map((value, ch) => value - from[ch]);
    const len2 = length2(axis);
    if (len2 < 1e-8) return;
    const along = axis.reduce((sum, value, ch) => sum + value * (p[ch] - from[ch]), 0);
    const t = Math.max(0, Math.min(1, along / len2));
    const error = length2(p.map((value, ch) => value - from[ch] - axis[ch] * t));
    const cost = error + SPREAD_COST * t * (1 - t) * len2;
    if (cost < best) {
      best = cost;
      second = i;
      share = t;
    }
  });
  return colors[share > threshold ? second : first];
};
