import { BOOL, COLOR, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 shade(vec2 p) {
  vec2 base = floor(p / u_size);
  float cover = 0.0, shadow = 0.0;
  // The farthest a filing or its shadow reaches from its middle.
  float reach = u_size * (u_length * 0.55 + 0.21) + 3.0;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    vec2 cell = base + vec2(x, y);
    vec2 m = (cell + 0.15 + 0.7 * hash2(cell)) * u_size;
    if (length(p - m) > reach) continue;
    float s = u_smooth;
    vec2 slope = vec2(lum(area(m + vec2(s, 0), s * 2.0)) - lum(area(m - vec2(s, 0), s * 2.0)),
                      lum(area(m + vec2(0, s), s * 2.0)) - lum(area(m - vec2(0, s), s * 2.0)));
    float calm = smoothstep(0.004, 0.05, length(slope));
    float angle = atan(slope.y, slope.x) + (u_across > 0.5 ? 0.0 : PI * 0.5);
    angle = mix(hash(cell + 5.0) * PI, angle, calm) + (hash(cell + 9.0) - 0.5) * 0.5;
    float dark = 1.0 - lum(area(m, u_size));
    vec2 along = vec2(cos(angle), sin(angle)) * u_size * u_length * 0.5 * (0.35 + 0.75 * dark);
    float thick = u_size * (0.02 + 0.17 * dark * dark);
    vec2 q = p - m;
    float t = clamp(dot(q, along) / max(dot(along, along), 0.001), -1.0, 1.0);
    cover = max(cover, inside(length(q - along * t) - thick * (1.1 - 0.7 * abs(t))) * smoothstep(0.02, 0.2, dark));
    vec2 below = q - vec2(1.0, 1.4);
    float u = clamp(dot(below, along) / max(dot(along, along), 0.001), -1.0, 1.0);
    shadow = max(shadow, inside(length(below - along * u) - thick) * dark);
  }
  vec3 c = u_paper * (0.97 + 0.04 * noise(p * 0.9)) * (1.0 - 0.3 * shadow);
  return mix(c, u_ink * (0.8 + 0.5 * noise(p * 1.3)), cover);
}`;

const filter = shaderFilter({
  name: "Iron Filings",
  description: "Draw with iron filings that line up around the shapes like a magnetic field",
  shader,
  optionTypes: {
    size: {
      type: RANGE,
      range: [4, 24],
      step: 1,
      default: 7,
      desc: "Space between filings in pixels",
    },
    length: {
      type: RANGE,
      range: [0.5, 3],
      step: 0.1,
      default: 1.6,
      label: "Length",
      desc: "Length of a filing",
    },
    smooth: {
      type: RANGE,
      range: [1, 20],
      step: 1,
      default: 6,
      label: "Smoothness",
      desc: "How calm the field is",
    },
    across: {
      type: BOOL,
      label: "Across edges",
      default: false,
      desc: "Point the filings across the edges instead of along them",
    },
    ink: { type: COLOR, default: [34, 34, 38], label: "Iron", desc: "Color of the filings" },
    paper: { type: COLOR, default: [238, 236, 230], desc: "Color of the paper" },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
