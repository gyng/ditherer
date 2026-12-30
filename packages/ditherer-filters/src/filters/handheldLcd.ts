import { RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
/** Which printed shape a point belongs to, and how far it is from its border. */
vec3 shape(vec2 p) {
  vec2 q = p / u_size, base = floor(q), near = vec2(0.0), piece = vec2(0.0);
  float best = 1e5;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 cell = base + vec2(x, y), to = cell + 0.15 + 0.7 * hash2(cell) - q;
    if (dot(to, to) < best) { best = dot(to, to); near = to; piece = cell; }
  }
  float edge = 1e5;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    vec2 cell = piece + vec2(x, y), to = cell + 0.15 + 0.7 * hash2(cell) - q, between = to - near;
    if (dot(between, between) > 0.0001) edge = min(edge, dot(0.5 * (to + near), normalize(between)));
  }
  return vec3(piece, edge * u_size);
}
/** Dark where a shape is on. The picture is cut out of the shapes, so its outline stays sharp. */
float crystal(vec2 p, float ghost) {
  vec3 s = shape(p);
  float gap = inside(u_gap * 0.5 - s.z);
  float l = lum(area(p, 5.0));
  float on = 1.0 - smoothstep(u_threshold - 0.02, u_threshold + 0.02, l);
  float whole = lum(area((s.xy + 0.5) * u_size, u_size));
  on *= 1.0 - smoothstep(u_threshold + 0.1, u_threshold + 0.14, whole);
  return gap * max(on, ghost);
}
vec3 shade(vec2 p) {
  vec3 back = vec3(0.72, 0.755, 0.665) * (0.97 + 0.05 * noise(p * 0.8));
  back *= 1.0 - 0.12 * p.y / u_res.y;
  if (u_overlay > 0.0) {
    // Color comes from a printed sheet under the glass, in a few broad areas.
    vec3 c = area(p, u_size * 3.0);
    c = c / max(max(c.r, max(c.g, c.b)), 0.1);
    back *= mix(vec3(1.0), mix(vec3(lum(c)), c, 1.3), u_overlay * 0.75);
  }
  // The crystal floats above its background and throws a shadow on it.
  float shadow = crystal(p - vec2(1.0, 1.5) * u_depth, 0.0);
  back *= 1.0 - 0.28 * shadow * step(0.01, u_depth);
  return mix(back, vec3(0.1, 0.11, 0.13), crystal(p, u_ghost * 0.16));
}`;

const filter = shaderFilter({
  name: "Handheld LCD",
  description:
    "In the style of a pocket game of the eighties: shapes of liquid crystal that are only on or off",
  shader,

  optionTypes: {
    size: {
      type: RANGE,
      range: [8, 80],
      step: 1,
      default: 30,
      desc: "Size of the printed shapes in pixels",
    },
    gap: { type: RANGE, range: [0, 6], step: 0.5, default: 2, desc: "Space between them" },
    threshold: {
      type: RANGE,
      range: [0, 1],
      step: 0.01,
      default: 0.45,
      desc: "Darker places are on",
    },
    ghost: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.4,
      desc: "How well the shapes that are off can be seen",
    },
    depth: { type: RANGE, range: [0, 6], step: 0.5, default: 2, desc: "Distance of the shadow" },
    overlay: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.5,
      desc: "Printed color behind the crystal",
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
