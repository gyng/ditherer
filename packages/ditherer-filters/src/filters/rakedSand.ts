import { COLOR, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
float shape(vec2 p) {
  float sum = 0.0;
  for (int i = 0; i < 12; i++) {
    float a = float(i) * 2.399963, r = sqrt((float(i) + 0.5) / 12.0) * u_smooth * 1.6;
    sum += lum(area(p + vec2(cos(a), sin(a)) * r, u_smooth));
  }
  return sum / 12.0;
}
float ground(vec2 p) {
  vec2 across = vec2(-sin(radians(u_angle)), cos(radians(u_angle)));
  float at = dot(p, across) / u_spacing + shape(p) * u_bend;
  return pow(abs(sin(at * PI)), 0.7);
}
vec3 shade(vec2 p) {
  float h = ground(p);
  vec2 slope = vec2(ground(p + vec2(1, 0)) - h, ground(p + vec2(0, 1)) - h) * u_depth * u_spacing * 0.35;
  vec3 n = normalize(vec3(-slope, 1.0));
  float light = dot(n, normalize(vec3(-0.55, -0.65, 0.75)));
  float grain = (hash(floor(p)) - 0.5) * 0.12 + (noise(p * 0.5) - 0.5) * 0.06;
  vec3 c = u_sand * (0.32 + 0.9 * light + grain);
  return c * mix(1.0, 0.45 + 0.8 * shape(p), u_tone);
}`;

const filter = shaderFilter({
  name: "Raked Sand",
  description: "Rake the picture into the sand of a zen garden",
  shader,
  optionTypes: {
    spacing: {
      type: RANGE,
      range: [4, 30],
      step: 1,
      default: 10,
      desc: "Space between grooves in pixels",
    },
    bend: {
      type: RANGE,
      range: [0, 12],
      step: 0.1,
      default: 4,
      desc: "How far shapes push the grooves aside",
    },
    depth: { type: RANGE, range: [0, 2], step: 0.05, default: 1, desc: "Depth of the grooves" },
    smooth: {
      type: RANGE,
      range: [1, 30],
      step: 1,
      default: 10,
      label: "Smoothness",
      desc: "How simple the shapes are",
    },
    angle: { type: RANGE, range: [0, 180], step: 1, default: 0, desc: "Direction of the rake" },
    tone: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.35,
      desc: "How much of the light and dark of the picture stays",
    },
    sand: { type: COLOR, default: [222, 208, 180], desc: "Color of the sand" },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
