import { RANGE } from "../constants/controlTypes";
import { LIT_PAINT } from "../utils/paintStrokes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 pure(vec3 c, float pick) {
  // Seurat set blue and violet into the shade, orange and yellow into the light, and here and
  // there the opposite color, so that the whole still gives the color of the thing.
  float l = lum(c), shady = 1.0 - smoothstep(0.2, 0.6, l);
  vec3 strong = mix(vec3(l), c, 1.0 + 0.7 * u_divide);
  if (pick < 0.3) strong = mix(strong, mix(vec3(0.16, 0.22, 0.62), vec3(0.42, 0.2, 0.55), step(0.18, pick)) * (0.45 + 1.5 * l), shady * 0.75 * u_divide);
  else if (pick < 0.55) strong = mix(strong, mix(vec3(1.0, 0.86, 0.42), vec3(1.0, 0.66, 0.4), step(0.45, pick)) * (0.35 + 0.75 * l), (1.0 - shady) * 0.7 * u_divide);
  else if (pick < 0.7) strong = mix(strong, vec3(2.0 * l) - c, 0.45 * u_divide);
  return clamp(strong, 0.0, 1.0);
}
vec4 dots(vec2 p, vec4 under, float s, float seed, vec2 form) {
  vec2 base = floor(p / s);
  vec4 sum = vec4(0.0);
  float total = 0.0, cover = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 id = base + vec2(x, y), j = hash2(id + seed * 13.0);
    vec2 at = (id + 0.5 + (j - 0.5) * 0.75) * s, d = p - at;
    float own = hash(id + seed * 7.0 + 21.0);
    // A dab of the brush is not quite round.
    d = turn((own - 0.5) * 6.28 * step(0.8, form.x)) * d * form;
    float r = s * (0.42 + 0.16 * j.x), far = length(d) + (noise(d / s * 5.0 + own * 50.0) - 0.5) * s * 0.12;
    float c = inside(far - r);
    if (c <= 0.0) continue;
    float pair = hash(id + seed * 5.0 + 71.0);
    vec3 tone = pure(area(at, s), pair) * (0.95 + 0.1 * own);
    float w = c * exp(9.0 * hash(id + seed * 3.0 + 40.0));
    sum += vec4(tone, 0.4 + 0.6 * sqrt(max(1.0 - far * far / (r * r), 0.0))) * w;
    total += w; cover = max(cover, c);
  }
  return total > 0.0 ? mix(under, sum / total, cover) : under;
}
vec3 shade(vec2 p) {
  vec3 ground = mix(vec3(0.95, 0.92, 0.84), area(p, u_size * 3.0), 0.55);
  vec4 c = vec4(ground * (0.96 + 0.06 * noise(p * 0.6)), 0.0);
  c = dots(p, c, u_size * 1.5, 1.0, vec2(0.62, 1.5));
  c = dots(p + 0.37 * u_size, c, u_size, 2.0, vec2(0.95, 1.1));
  // He framed the picture with dots of the opposite colors.
  vec2 off = min(p, u_res - p);
  if (min(off.x, off.y) < u_frame * min(u_res.x, u_res.y)) {
    vec2 id = floor(p / u_size), away = fract(p / u_size) - 0.5;
    float r = hash(id + 90.0);
    vec3 tint = r < 0.45 ? vec3(0.23, 0.25, 0.62) : r < 0.75 ? vec3(0.72, 0.2, 0.25) : vec3(0.88, 0.5, 0.25);
    c.rgb = mix(tint, vec3(1.0) - lum(c.rgb), 0.12) * (0.85 + 0.3 * hash(id + 3.0)) * mix(0.45, 1.0, inside((length(away) - 0.52) * u_size));
  }
  high = c.a;
  return c.rgb;
}`;

const finish = `${LIT_PAINT}
vec3 finish(vec2 p) { return litPaint(p, u_relief * 0.5, u_relief * 0.3); }`;

const filter = shaderFilter({
  name: "Pointillism",
  description: "Dots of pure color that mix in the eye, as Seurat painted",
  shader,
  finish,
  optionTypes: {
    size: {
      type: RANGE,
      range: [2, 24],
      step: 0.5,
      default: 5,
      label: "Dot size",
      desc: "Distance between dots in pixels",
    },
    divide: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.6,
      label: "Color division",
      desc: "How far the colors of neighboring dots are apart",
    },
    frame: {
      type: RANGE,
      range: [0, 0.08],
      step: 0.005,
      default: 0,
      desc: "Width of a painted border of red, orange and blue dots",
    },
    relief: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.12,
      desc: "How much the dots stand out from the canvas",
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
