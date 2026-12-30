import { RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 shade(vec2 p) {
  float least = min(u_res.x, u_res.y);
  vec2 q = (p - 0.5 * u_res) / least, wide = u_res / least;
  float near = 9.0, dark = 0.0, light = 0.0;
  vec2 id = vec2(0.31, 0.77);
  float sides[24];
  int count = int(u_planes);
  for (int i = 0; i < 24; i++) {
    // Compute the cut seed before testing the count. Otherwise Metal can
    // specialize the first hash differently in WGSL, moving an entire edge.
    float n = float(i);
    vec2 h = hash2(vec2(n * 7.1, u_seed * 3.3 + 1.0));
    if (i >= count) break;
    float kind = hash(vec2(n * 3.7, u_seed + 4.0));
    // Gris built on a few directions: one slant above all, its opposite, level and upright.
    float a = (kind < 0.45 ? 0.72 : kind < 0.65 ? -0.62 : kind < 0.85 ? 1.5708 : 0.0) + (h.x - 0.5) * 0.22;
    vec2 across = vec2(cos(a), sin(a));
    float d = dot(q - (h - 0.5) * wide, across);
    sides[i] = d;
    // A cut ends where it meets an older one.
    if (i > 1) {
      int older = int(floor(hash(vec2(n, 31.0 + u_seed)) * n * 0.999));
      if (sides[older] * (h.y - 0.5) < 0.0) continue;
    }
    id = fract(id * 1.37 + (d > 0.0 ? vec2(0.173, 0.619) : vec2(0.711, 0.287)) * (n + 1.0));
    near = min(near, abs(d));
    // One side of a cut is dark and clears up away from it, the other catches light.
    float to = d * (h.x < 0.5 ? 1.0 : -1.0);
    if (to > 0.0) dark = max(dark, exp(-to * 11.0)); else light = max(light, exp(to * 9.0));
  }
  vec2 own = hash2(floor(id * 997.0));
  float own3 = hash(floor(id * 991.0) + 5.0);
  vec2 at = turn((own3 - 0.5) * 0.5 * u_shift) * q * (1.0 + (own.x - 0.5) * 0.5 * u_shift) + (own - 0.5) * 0.17 * u_shift;
  vec2 from = abs(fract((at / wide + 0.5) * 0.5) * 2.0 - 1.0);
  vec2 there = (1.0 - from) * u_res;
  seen = raw(there).a;
  vec3 c = pow(area(there, 4.0), vec3(0.85));
  float l = lum(c);
  // Cool blue, brown and gray, which shine beside each other.
  vec3 cool = mix(vec3(0.09, 0.12, 0.2), vec3(0.36, 0.49, 0.66), smoothstep(0.0, 0.5, l));
  vec3 warm = mix(vec3(0.15, 0.11, 0.09), vec3(0.56, 0.47, 0.38), smoothstep(0.0, 0.5, l));
  vec3 few = mix(own3 < 0.45 ? cool : warm, vec3(0.88, 0.86, 0.81), smoothstep(0.35, 0.95, l));
  c = mix(c, few, u_earth);
  c *= 1.0 - 0.66 * u_shading * dark;
  c += (vec3(0.95, 0.93, 0.88) - c) * 0.55 * u_shading * light * (1.0 - dark);
  // Short level dabs of a small brush.
  float dabs = noise(vec2(p.x * 0.11 + 9.0 * floor(p.y * 0.25), p.y * 0.25)) * 0.65 + noise(p * vec2(0.3, 0.9)) * 0.35;
  c *= 0.87 + 0.26 * dabs;
  c += (dabs - 0.5) * vec3(-0.03, 0.0, 0.05);
  float line = near * least - u_line * 0.5;
  return mix(c, vec3(0.09, 0.08, 0.09), inside(line) * 0.85 * step(0.01, u_line));
}`;

const filter = shaderFilter({
  name: "Cubist",
  description:
    "Break the picture into tilted planes, each seen from its own side and shaded on its own",
  shader,
  optionTypes: {
    planes: {
      type: RANGE,
      range: [3, 24],
      step: 1,
      default: 15,
      label: "Cuts",
      desc: "Number of cuts",
    },
    shift: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.45,
      desc: "How far each plane is moved and tilted",
    },
    shading: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.75,
      desc: "How strongly the planes run from dark to light at their edges",
    },
    earth: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.65,
      label: "Muted colors",
      desc: "How far the colors turn to cool blue, brown and gray",
    },
    line: {
      type: RANGE,
      range: [0, 8],
      step: 0.5,
      default: 0,
      label: "Outlines",
      desc: "Width of dark lines along the cuts in pixels",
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
