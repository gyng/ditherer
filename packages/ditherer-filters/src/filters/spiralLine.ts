import { COLOR, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 shade(vec2 p) {
  vec2 q = p - vec2(u_centerX, u_centerY) * u_res;
  float r = length(q), a = atan(q.y, q.x) / (2.0 * PI);
  float dark = 1.0 - lum(area(p, u_spacing * 0.8));
  // The number of the turn, not of the ring, or the line would break where it leaves a ring.
  float shake = sin(a * PI * 2.0 * floor(r / u_spacing - a + 1.0) * 5.0) * u_wobble * dark * u_spacing * 0.35;
  float d = abs(fract((r + shake) / u_spacing - a) - 0.5) * u_spacing;
  float width = 0.25 + dark * dark * u_spacing * 0.48 * u_weight * (1.0 - 0.6 * u_wobble);
  return mix(u_paper, u_ink, inside(d - width));
}`;

const filter = shaderFilter({
  name: "Spiral Line",
  description: "Draw the picture as one spiral line that swells in the dark",
  shader,
  optionTypes: {
    spacing: {
      type: RANGE,
      range: [3, 24],
      step: 0.5,
      default: 7,
      desc: "Space between turns in pixels",
    },
    weight: {
      type: RANGE,
      range: [0.2, 1.5],
      step: 0.05,
      default: 1,
      desc: "Thickness in the dark parts",
    },
    wobble: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0,
      desc: "Shake the line by hand instead of thickening it evenly",
    },
    centerX: {
      type: RANGE,
      range: [0, 1],
      step: 0.01,
      default: 0.5,
      label: "Center X",
      desc: "Center of the spiral, from left to right",
    },
    centerY: {
      type: RANGE,
      range: [0, 1],
      step: 0.01,
      default: 0.5,
      label: "Center Y",
      desc: "Center of the spiral, from top to bottom",
    },
    ink: { type: COLOR, label: "Line color", default: [20, 20, 24], desc: "Color of the line" },
    paper: { type: COLOR, default: [248, 246, 240], desc: "Color of the paper" },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
