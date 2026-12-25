import { BOOL, COLOR, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 shade(vec2 p) {
  vec2 grid = vec2(u_size, u_size * 0.866);
  vec2 base = floor(p / grid);
  vec2 lift = vec2(-0.5, -0.8) * u_depth * u_size;
  float best = -1.0, shadow = 0.0;
  vec3 c = vec3(0.05, 0.055, 0.065);
  vec3 found = c;
  for (int y = -2; y <= 5; y++) for (int x = -2; x <= 4; x++) {
    vec2 cell = base + vec2(x, y);
    vec2 foot = (cell + vec2(0.5 + mod(cell.y, 2.0) * 0.5, 0.5)) * grid;
    // Neither the head nor the shaft can reach this far, whatever the height.
    vec2 along = p - foot;
    float near = clamp(dot(along, lift) / max(dot(lift, lift), 0.001), 0.0, 1.0);
    if (length(along - lift * near) > u_size * 0.48) continue;
    vec3 seen = area(foot, u_size);
    float height = smoothstep(0.08, 0.8, lum(seen));
    if (u_invert > 0.5) height = 1.0 - height;
    vec2 q = (p - foot - lift * height) / (u_size * 0.47);
    float r = length(q);
    if (r < 1.0 && height >= best) {
      best = height;
      vec3 n = normalize(vec3(q, 1.1 * sqrt(max(1.0 - r * r, 0.0)) + 0.15));
      float light = max(dot(n, normalize(vec3(-0.5, -0.7, 0.7))), 0.0);
      found = mix(u_metal, seen, u_tint) * (0.1 + 0.9 * height * height) * (0.35 + 0.8 * light) + pow(light, 24.0) * 0.6 * height;
    }
    // The shaft below the head.
    float t = clamp(dot(along, lift) / max(dot(lift, lift), 0.001), 0.0, height);
    if (length(along - lift * t) < u_size * 0.12 && best < 0.0) c = u_metal * 0.35 * (0.4 + t);
  }
  return best < 0.0 ? c : found;
}`;

const filter = shaderFilter({
  name: "Pin Art",
  description: "Press the picture into a toy of metal pins",
  shader,
  optionTypes: {
    size: {
      type: RANGE,
      range: [5, 32],
      step: 1,
      default: 10,
      desc: "Space between pins in pixels",
    },
    depth: {
      type: RANGE,
      range: [0, 3],
      step: 0.05,
      default: 0.9,
      desc: "How far light parts push the pins out",
    },
    invert: { type: BOOL, default: false, desc: "Push out the dark parts instead" },
    metal: { type: COLOR, default: [205, 212, 222], desc: "Color of the pins" },
    tint: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0,
      desc: "How much of the picture's color the pins take",
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
