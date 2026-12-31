import { ENUM, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 shade(vec2 p) {
  vec2 cell = floor(p / u_size), q = fract(p / u_size) - 0.5;
  float over = u_weave < 0.5 ? mod(cell.x + cell.y, 2.0)
    : u_weave < 1.5 ? step(2.0, mod(cell.x + cell.y, 4.0))
    : step(1.0, mod(cell.x * 2.0 + cell.y, 5.0));
  // The upper thread shows the color of its own place along the cloth.
  vec2 r = over > 0.5 ? q : q.yx;
  vec3 c = area((cell + 0.5) * u_size, u_size * 1.5);
  float thread = hash(over > 0.5 ? vec2(cell.x, 3.0) : vec2(9.0, cell.y));
  c *= 1.0 + (over > 0.5 ? 0.35 : -0.45) * u_contrast + (thread - 0.5) * 0.18;
  float body = sqrt(max(1.0 - 4.0 * r.x * r.x, 0.0)) * (0.7 + 0.3 * cos(r.y * PI));
  float twist = 1.0 + 0.08 * sin((r.x + r.y * 2.0) * PI * 4.0);
  return c * mix(1.0, 0.35 + 0.85 * body, u_depth) * twist;
}`;

const filter = shaderFilter({
  name: "Woven Cloth",
  description: "Weave the picture from crossing threads",
  shader,
  optionTypes: {
    size: {
      type: RANGE,
      range: [2, 24],
      step: 1,
      default: 5,
      desc: "Thickness of a thread in pixels",
    },
    weave: {
      type: ENUM,
      default: "TWILL",
      desc: "How the threads cross",
      options: [
        { name: "Plain weave", value: "PLAIN", desc: "Over one, under one" },
        { name: "Twill weave", value: "TWILL", desc: "Diagonal ribs, as in denim" },
        {
          name: "Satin weave",
          value: "SATIN",
          desc: "Mostly one thread on top, for a smooth face",
        },
      ],
    },
    contrast: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.35,
      desc: "Difference between the two directions of thread",
    },
    depth: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.6,
      desc: "How round the threads look",
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
