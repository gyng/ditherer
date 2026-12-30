import { BOOL, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
float bayer(vec2 c) {
  float v = 0.0, weight = 0.25;
  for (int i = 0; i < 3; i++) {
    vec2 b = mod(floor(c), 2.0);
    v += weight * (3.0 * b.y + 2.0 * b.x - 4.0 * b.x * b.y);
    weight *= 0.25; c *= 0.5;
  }
  return v + 0.0078;
}
vec3 shade(vec2 p) {
  vec2 cell = floor(p / u_dot);
  vec2 at = (cell + 0.5) * u_dot;
  // Each dot of ink sits under one color of a printed filter, in diagonal stripes.
  float which = mod(cell.x + cell.y, 3.0);
  vec3 pick = which < 0.5 ? vec3(1, 0, 0) : which < 1.5 ? vec3(0, 1, 0) : vec3(0, 0, 1);
  vec3 c = area(at, u_dot);
  c = clamp(mix(vec3(lum(c)), c, 1.35), 0.0, 1.0);
  float ink = dot(c, pick);
  ink = floor(ink * (u_grays - 1.0) + bayer(cell)) / (u_grays - 1.0);
  // White ink is gray paper, and black ink is not black. Dots of light add up, so this is linear.
  float reflect = mix(0.025, 0.62, pow(clamp(ink, 0.0, 1.0), 1.7));
  reflect *= 0.94 + 0.12 * hash(cell + 3.0);
  // The filter takes away light, which the page is lit more strongly for.
  vec3 tint = mix(vec3(1.0), mix(vec3(0.09), vec3(1.55), pick), u_color);
  vec3 lit = reflect * tint;
  // The front light adds a soft warm glow from the bottom edge.
  if (u_light > 0.5) lit *= mix(vec3(1.12, 1.08, 0.98), vec3(1.22, 1.14, 0.98), p.y / u_res.y);
  vec2 f = fract(p / u_dot);
  float gap = u_dot >= 3.0 ? step(f.x * u_dot, 1.0) + step(f.y * u_dot, 1.0) : 0.0;
  return pow(min(lit, 1.0), vec3(1.0 / 2.2)) * (1.0 - 0.06 * min(gap, 1.0));
}`;

const filter = shaderFilter({
  name: "Color E-Paper",
  description:
    "Color e-paper seen from close by, with the dots of gray ink under a printed color filter",
  shader,
  optionTypes: {
    dot: {
      type: RANGE,
      range: [1, 8],
      step: 1,
      default: 2,
      desc: "Size of a dot of ink in pixels",
    },
    grays: { type: RANGE, range: [2, 16], step: 1, default: 16, desc: "Gray levels of the ink" },
    color: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.8,
      desc: "How strong the printed color filter is",
    },
    light: {
      type: BOOL,
      default: true,
      label: "Front light",
      desc: "Light the page from the edge",
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
