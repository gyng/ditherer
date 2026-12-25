import { RANGE } from "../constants/controlTypes";
import { LIT_PAINT } from "../utils/paintStrokes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 pure(vec3 c, float pick) {
  // Neighbors differ in opposite ways, so that together they still give the color.
  float l = lum(c);
  vec3 strong = mix(vec3(l), c, 1.0 + 0.8 * u_divide);
  float a = pick * 6.2831853;
  vec3 push = vec3(cos(a), cos(a - 2.0944), cos(a + 2.0944));
  push -= lum(push);
  return clamp(strong + push * u_divide * 0.34 * (0.35 + 0.65 * sqrt(max(l * (1.0 - l) * 4.0, 0.0))), 0.0, 1.0);
}
vec4 dots(vec2 p, vec4 under, float s, float seed) {
  vec2 base = floor(p / s);
  vec4 sum = vec4(0.0);
  float total = 0.0, cover = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 id = base + vec2(x, y), j = hash2(id + seed * 13.0);
    vec2 at = (id + 0.5 + (j - 0.5) * 0.75) * s, d = p - at;
    float own = hash(id + seed * 7.0 + 21.0);
    // A dab of the brush is not quite round.
    d = turn(own * 6.28) * d * vec2(0.9, 1.15);
    float r = s * (0.42 + 0.16 * j.x), far = length(d) + (noise(d / s * 5.0 + own * 50.0) - 0.5) * s * 0.12;
    float c = inside(far - r);
    if (c <= 0.0) continue;
    float pair = fract(dot(id, vec2(0.5, 0.25)) + 0.12 * own);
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
  c = dots(p, c, u_size * 1.15, 1.0);
  c = dots(p + 0.37 * u_size, c, u_size, 2.0);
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
      default: 6,
      label: "Dot size",
      desc: "Distance between dots in pixels",
    },
    divide: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.45,
      label: "Color division",
      desc: "How far the colors of neighboring dots are apart",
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
