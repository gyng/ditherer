import { RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 shade(vec2 p) {
  float least = min(u_res.x, u_res.y);
  vec2 q = (p - 0.5 * u_res) / least;
  float near = 9.0, second = 9.0, side = 0.0;
  vec2 id = vec2(0.0), across = vec2(1.0, 0.0);
  int count = int(u_planes);
  for (int i = 0; i < 16; i++) {
    if (i >= count) break;
    vec2 h = hash2(vec2(float(i) * 7.1, u_seed * 3.3 + 1.0));
    // Mostly upright and slanting lines, which cross the whole picture.
    float a = (hash(vec2(float(i), u_seed + 4.0)) - 0.5) * 2.2 + (i % 3 == 0 ? PI * 0.5 : 0.0);
    vec2 n = vec2(cos(a), sin(a));
    float d = dot(q - (h - 0.5) * 1.15 * u_res / least, n);
    id = fract(id * 1.37 + (d > 0.0 ? vec2(0.173, 0.619) : vec2(0.711, 0.287)) * (float(i) + 1.0));
    if (abs(d) < near) { second = near; near = abs(d); across = n; side = sign(d); }
    else second = min(second, abs(d));
  }
  vec2 own = hash2(floor(id * 997.0));
  float own3 = hash(floor(id * 991.0) + 5.0);
  vec2 mid = (hash2(floor(id * 983.0) + 8.0) - 0.5) * 0.4;
  float far = u_shift;
  vec2 at = turn((own3 - 0.5) * 0.9 * far) * (q - mid) * (1.0 + (own.x - 0.5) * 0.7 * far) + mid + (own - 0.5) * 0.16 * far;
  vec2 from = abs(fract((at * least / u_res + 0.5) * 0.5) * 2.0 - 1.0);
  vec2 there = (1.0 - from) * u_res;
  seen = raw(there).a;
  // Few colors and broad dabs of a small brush.
  vec2 dabs = turn(own.x * 3.0) * p;
  float brush = noise(dabs * vec2(0.05, 0.35)) * 0.6 + noise(dabs * vec2(0.11, 0.8) + 9.0) * 0.4;
  vec3 c = area(there, 5.0);
  float l = lum(c);
  vec3 earth = mix(mix(vec3(0.12, 0.1, 0.09), vec3(0.55, 0.42, 0.27), smoothstep(0.0, 0.5, l)), vec3(0.93, 0.87, 0.73), smoothstep(0.4, 0.95, l));
  earth = mix(earth, vec3(0.42, 0.5, 0.5) * (0.4 + 1.1 * l), step(0.68, own3) * 0.6);
  c = mix(c, earth, u_earth);
  // Each plane runs from light to dark away from one of its edges.
  float fade = exp(-near * 7.0);
  c *= 1.0 + u_shading * ((side > 0.0 ? 0.55 : -0.62) * fade + (own.y - 0.5) * 0.45);
  c *= 0.88 + 0.24 * brush;
  float line = near * least - u_line * (0.35 + 0.9 * noise(p * 0.03 + 5.0)) * 0.5;
  return mix(c, vec3(0.09, 0.07, 0.07), inside(line) * 0.9 * step(0.01, u_line));
}`;

const filter = shaderFilter({
  name: "Cubist",
  description:
    "Break the picture into tilted planes, each seen from its own side and shaded on its own",
  shader,
  optionTypes: {
    planes: {
      type: RANGE,
      range: [3, 16],
      step: 1,
      default: 9,
      label: "Cuts",
      desc: "Number of cuts across the picture",
    },
    shift: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.5,
      desc: "How far each plane is moved and tilted",
    },
    shading: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.6,
      desc: "How strongly each plane runs from light to dark",
    },
    earth: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.55,
      label: "Earth colors",
      desc: "How far the colors turn to ocher, brown and gray",
    },
    line: {
      type: RANGE,
      range: [0, 8],
      step: 0.5,
      default: 2.5,
      label: "Outlines",
      desc: "Width of the dark lines in pixels",
    },
    seed: {
      type: RANGE,
      range: [0, 50],
      step: 1,
      default: 7,
      label: "Arrangement",
      desc: "Another arrangement of the cuts",
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
