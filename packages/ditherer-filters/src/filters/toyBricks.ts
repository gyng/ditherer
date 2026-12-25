import { RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 shade(vec2 p) {
  vec2 cell = floor(p / u_size), q = fract(p / u_size) - 0.5;
  vec3 c = area((cell + 0.5) * u_size, u_size);
  c = 0.06 + 0.88 * floor(c * (u_colors - 0.001)) / (u_colors - 1.0);
  // Bricks are two studs wide and staggered, so only some sides have a gap.
  float brick = mod(cell.x + mod(cell.y, 2.0), 2.0);
  float side = brick < 0.5 ? q.x + 0.5 : 0.5 - q.x;
  float gap = min(side, 0.5 - abs(q.y));
  c *= mix(0.6, 1.0, smoothstep(0.0, 0.07, gap));
  float r = length(q);
  float shadow = 1.0 - smoothstep(0.28, 0.38, length(q - vec2(0.07, 0.08)));
  c *= 1.0 - 0.35 * shadow * smoothstep(0.29, 0.33, r);
  float rim = smoothstep(0.2, 0.27, r) * (1.0 - smoothstep(0.29, 0.34, r));
  float light = dot(q / max(r, 0.001), vec2(-0.7071));
  c *= 1.0 + rim * light * 0.45 + 0.06 * step(r, 0.3);
  return c + u_gloss * rim * pow(max(light, 0.0), 6.0) * 0.6;
}`;

const filter = shaderFilter({
  name: "Toy Bricks",
  description: "Build the picture from plastic bricks with round studs",
  shader,
  optionTypes: {
    size: { type: RANGE, range: [6, 48], step: 1, default: 14, desc: "Width of a stud in pixels" },
    colors: {
      type: RANGE,
      range: [2, 12],
      step: 1,
      default: 5,
      desc: "Shades per color channel, as bricks come in few colors",
    },
    gloss: { type: RANGE, range: [0, 1], step: 0.05, default: 0.5, desc: "Shine on the studs" },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
