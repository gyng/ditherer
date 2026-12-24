import { RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 shade(vec2 p) {
  vec2 stitch = vec2(u_size, u_size * 0.8);
  vec2 g = p / stitch;
  float column = floor(g.x), x = g.x - column - 0.5;
  float v = g.y + abs(x) * 1.1;
  float row = floor(v), y = v - row;
  vec3 c = area(vec2(column + 0.5, row + 0.2) * stitch, u_size);
  float across = 1.0 - pow(abs(abs(x) - 0.25) * 4.0, 2.0);
  float along = sin(PI * y);
  float round_ = sqrt(max(across, 0.0)) * (0.55 + 0.45 * along);
  float fiber = sin((y * 3.0 + abs(x) * 9.0) * PI * 2.0) * 0.5 + noise(p * 0.9) - 0.5;
  return c * mix(1.0, 0.3 + 0.95 * round_, u_depth) * (1.0 + fiber * 0.25 * u_fuzz);
}`;

const filter = shaderFilter({
  name: "Knitted",
  description: "Knit the picture from rows of yarn stitches",
  shader,
  optionTypes: {
    size: {
      type: RANGE,
      range: [5, 40],
      step: 1,
      default: 12,
      desc: "Width of a stitch in pixels",
    },
    depth: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.7,
      desc: "How round the yarn looks",
    },
    fuzz: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.4,
      desc: "Loose fibers in the yarn",
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
