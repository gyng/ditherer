import { RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 wax(vec3 c) {
  // A box of crayons has strong colors and no in-between grays.
  float l = lum(c);
  c = clamp(mix(vec3(l), c, 1.75), 0.0, 1.0);
  return mix(c, floor(c * 5.0 + 0.5) / 5.0, 0.6);
}
float strokes(vec2 p, float angle, float seed) {
  vec2 q = turn(angle) * p / u_size;
  // The hand swings, so strokes are a little curved.
  q.y += sin(q.x * 0.06 + seed) * 1.6 + (noise(q * 0.05 + seed) - 0.5) * 4.0;
  float lane = noise(vec2(q.x * 0.035, q.y * 0.8 + seed * 9.0));
  return 0.65 * lane + 0.35 * noise(vec2(q.x * 0.3, q.y * 2.4 + seed));
}
vec3 shade(vec2 p) {
  float tooth = 0.55 * noise(p * 0.55) + 0.45 * noise(p * 1.1 + 9.0);
  vec3 paper = vec3(0.965, 0.95, 0.91) * (0.95 + 0.07 * tooth);
  vec2 shake = (vec2(noise(p * 0.05), noise(p * 0.05 + 44.0)) - 0.5) * u_size * 1.6;
  vec3 c = area(p + shake, u_size * 1.8);
  float light = lum(c), colorful = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
  float press = clamp((1.0 - light) * 0.75 + colorful * 0.75, 0.0, 1.0) * (0.55 + 0.9 * u_press);
  vec2 region = floor((p + shake * 6.0) / (u_size * 26.0));
  float angle = 0.7 + (hash(region) - 0.5) * 0.9;
  // Wax stays on the tips of the paper, and fills it only when pressed hard.
  float first = strokes(p, angle, 1.0) * 0.6 + tooth * 0.4;
  float cover = smoothstep(0.78 - press * 0.72, 0.9 - press * 0.72, first);
  vec3 ink = wax(c);
  vec3 out_ = mix(paper, ink * mix(vec3(1.0), paper, 0.4) , cover * 0.94);
  float second = strokes(p, angle + 0.9, 5.0) * 0.55 + tooth * 0.45;
  float deep = smoothstep(0.55, 0.05, light) * (0.4 + 0.8 * u_press);
  out_ = mix(out_, out_ * ink * 0.55, smoothstep(0.8 - deep * 0.6, 0.92 - deep * 0.6, second) * 0.8);
  vec2 q = p + shake * 0.6;
  float e = u_size * 0.55;
  float dx = lum(area(q + vec2(e, 0.0), e)) - lum(area(q - vec2(e, 0.0), e));
  float dy = lum(area(q + vec2(0.0, e), e)) - lum(area(q - vec2(0.0, e), e));
  float line = smoothstep(0.06, 0.24, length(vec2(dx, dy))) * smoothstep(0.25, 0.55, tooth + 0.25);
  return mix(out_, ink * 0.22, line * u_outline);
}`;

const filter = shaderFilter({
  name: "Crayon",
  description: "Color the picture in with wax crayons on rough paper",
  shader,

  optionTypes: {
    size: {
      type: RANGE,
      range: [1, 10],
      step: 0.5,
      default: 3,
      label: "Crayon width",
      desc: "Width of a stroke in pixels",
    },
    press: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.5,
      label: "Pressure",
      desc: "How hard the crayon is pressed",
    },
    outline: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.6,
      desc: "Dark lines around the shapes",
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
