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
 * Output levels are rounded to sRGB bytes. A value between two of them picks the
 * upper one when its position between the two exceeds the threshold. In linear mode
 * that position is measured in light, so the dithered area has the brightness of
 * the source; in sRGB mode it is measured on the encoded values.
 *
 * With n intervals the byte of rank r is floor((255 r + floor(n/2))/n).
 * Inverting this for the highest rank at or below a source byte v gives
 * floor((n v + floor((n-1)/2))/255). This also brackets fractional samples
 * such as the held colors of Stable Dither. At white take the final interval.
 * Paletted shaders already supply toLight. Noise shaders use SRGB_GLSL.
 */
const levelShader = (toLight: string) => `
vec3 dl_triangularCdf(vec3 t) {
  return mix(2.0*t*t, 1.0-2.0*(1.0-t)*(1.0-t), step(0.5, t));
}
vec3 dl_pickLevel(vec3 srgb, vec3 threshold, vec3 levels, bool linearLight, bool triangle) {
  ivec3 n = max(ivec3(levels) - 1, 1);
  vec3 v = clamp(srgb, 0.0, 1.0) * 255.0;
  v = mix(v, round(v), lessThan(abs(v - round(v)), vec3(1e-4)));
  ivec3 lo = min((ivec3(v) * n + (n - 1) / 2) / 255, n - 1);
  vec3 a = vec3((lo * 255 + n / 2) / n);
  vec3 b = vec3(((lo + 1) * 255 + n / 2) / n);
  vec3 f = (v - a) / (b - a);
  if (triangle) {
    f = dl_triangularCdf(f);
    v = mix(a, b, f);
  }
  if (linearLight) {
    vec3 la = ${toLight}(a / 255.0);
    f = (${toLight}(v / 255.0) - la) / (${toLight}(b / 255.0) - la);
  }
  // A reciprocal can put even x/x just below the threshold of one.
  vec3 upper = max(step(b, v), step(min(threshold, 1.0), f));
  return mix(a, b, upper) * step(2.0, levels) / 255.0;
}
`;
export const DITHER_LEVELS_GLSL = levelShader("oc_srgbToLinear");
export const ORDERED_LEVELS_GLSL = levelShader("toLight");

export const DITHER_LEVELS_WGSL = `
fn triangularCdf(t:vec3f)->vec3f{
 return select(2.0*t*t,1.0-2.0*(1.0-t)*(1.0-t),t>=vec3f(0.5));
}
fn pickLevel(s:vec3f,steps:vec3f,threshold:vec3f,triangle:bool)->vec3f{
 let n=vec3u(steps);
 var v=clamp(s,vec3f(0),vec3f(1))*255.0;
 v=select(v,round(v),abs(v-round(v))<vec3f(1e-4));
 let lo=min((vec3u(v)*n+(n-1u)/2u)/255u,n-1u);
 let a=vec3f((lo*255u+n/2u)/n);
 let b=vec3f(((lo+1u)*255u+n/2u)/n);
 var fraction=(v-a)/(b-a);
 if(triangle){
   fraction=triangularCdf(fraction);
   v=mix(a,b,fraction);
 }
 if(params[2]>0.0){
   let low=light(a/255.0);
   fraction=(light(v/255.0)-low)/(light(b/255.0)-low);
 }
 let upper=max(step(b,v),step(min(threshold,vec3f(1)),fraction));
 return mix(a,b,upper)/255.0;
}`;

/** The same choice for one channel on the CPU. Values are sRGB, 0 to 1. */
export const pickDitherLevel = (
  srgb: number,
  threshold: number,
  levels: number,
  linearLight: boolean,
): number => {
  if (levels < 2) return 0;
  const steps = levels - 1;
  const s = Math.max(0, Math.min(1, srgb));
  const lo = Math.min(
    Math.floor((Math.floor(s * 255) * steps + Math.floor((steps - 1) / 2)) / 255),
    steps - 1,
  );
  const a = Math.round((lo * 255) / steps) / 255;
  const b = Math.round(((lo + 1) * 255) / steps) / 255;
  const f = linearLight
    ? (srgbToLinear(s) - srgbToLinear(a)) / (srgbToLinear(b) - srgbToLinear(a))
    : (s - a) / (b - a);
  return f >= Math.min(threshold, 1) ? b : a;
};

export const MAX_DITHER_COLORS = 256;

/**
 * The same choice for a palette of colors: the closest color and the one that,
 * mixed with it, comes nearest to the source. A color far from the first costs
 * more, as it makes the dither coarse.
 *
 * Needs SRGB_GLSL and DITHER_LEVELS_GLSL before it, and the uniforms from `uploadDitherColors`.
 */
export const DITHER_COLORS_GLSL = `
uniform vec3 u_ditherColors[${MAX_DITHER_COLORS}];
uniform int  u_ditherCount;
vec3 dl_pickColor(vec3 srgb, float threshold, bool linearLight, bool triangle) {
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
  if (triangle && share > 0.0) {
    // Shape the encoded tone on this segment, just as for a pair of
    // levels. Only then turn that target light into a share of the inks.
    vec3 line = secondOut - firstOut;
    float t = clamp(dot(srgb - firstOut, line) / dot(line, line), 0.0, 1.0);
    share = dl_triangularCdf(vec3(t)).x;
    if (linearLight) {
      vec3 aim = oc_srgbToLinear(mix(firstOut, secondOut, share));
      vec3 axis = oc_srgbToLinear(secondOut) - first;
      share = dot(aim - first, axis) / dot(axis, axis);
    }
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
