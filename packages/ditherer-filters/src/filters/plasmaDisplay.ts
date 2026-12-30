import { RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
/** The light of one subfield. A cell is only on or off, so a level is a sum of eight pulses. */
vec3 pulse(vec3 level, float weight) { return step(vec3(weight), mod(level, weight * 2.0)); }
vec3 shade(vec2 p) {
  vec2 cell = floor(p / u_cell);
  vec2 at = (cell + 0.5) * u_cell;
  float frame = floor(u_time * 25.0);
  // Bound the product before adding the cell coordinates. Contracting
  // both operations can move a grain sample across a lighting threshold.
  float phase = clamp(mod(frame, 64.0) * 7.3, 0.0, 64.0 * 7.3);
  // The eye follows what moves, so each pulse lands on another place of the retina.
  vec2 follow = vec2(1.0, 0.25) * u_motion;
  vec3 sum = vec3(0.0);
  float weight = 128.0, passed = 0.0;
  for (int i = 0; i < 8; i++) {
    vec2 q = at + follow * (passed / 255.0 - 0.5);
    vec3 light = pow(src(q), vec3(2.2)) * 255.0;
    // What is between two levels is dithered, which is seen in the dark parts.
    float grain = hash(floor(q / u_cell) + phase);
    sum += pulse(min(floor(light + mix(0.5, grain, u_noise)), vec3(255.0)), weight) * weight;
    passed += weight;
    weight *= 0.5;
  }
  vec3 c = sum / 255.0;
  // The cells must be primed before each frame, so black glows a little.
  c = c * (1.0 - u_glow * 0.02) + u_glow * vec3(0.010, 0.008, 0.012);
  if (u_cell >= 3.0) {
    vec2 f = fract(p / u_cell);
    float third = f.x * 3.0;
    vec3 stripe = vec3(inside((abs(third - 0.5) - 0.42) * u_cell / 3.0),
                       inside((abs(third - 1.5) - 0.42) * u_cell / 3.0),
                       inside((abs(third - 2.5) - 0.42) * u_cell / 3.0));
    float rib = 1.0 - 0.5 * smoothstep(0.36, 0.5, abs(f.y - 0.5));
    c *= mix(vec3(1.0), stripe * 2.6 * rib, 0.75);
  }
  return pow(c, vec3(1.0 / 2.2));
}`;

const filter = shaderFilter({
  name: "Plasma Display",
  description:
    "An early plasma TV: light in eight pulses, with false contours on motion and noise in the dark",
  shader,
  animated: true,
  optionTypes: {
    motion: {
      type: RANGE,
      range: [0, 40],
      step: 1,
      default: 4,
      desc: "How far the eye moves during a frame, which breaks smooth skin into contours",
    },
    noise: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.8,
      desc: "Dithering between levels, seen as noise in dark parts",
    },
    glow: { type: RANGE, range: [0, 3], step: 0.1, default: 1, desc: "How much black glows" },
    cell: { type: RANGE, range: [1, 12], step: 1, default: 3, desc: "Size of a cell in pixels" },
    speed: {
      type: RANGE,
      range: [0, 3],
      step: 0.1,
      default: 1,
      desc: "Speed of the noise",
      rate: true,
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
