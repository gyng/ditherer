import { RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
/** Seurat's palette: colors of the rainbow, each also thinned with white, and no black or gray. */
const vec3 PAINTS[20] = vec3[20](
  vec3(0.1, 0.12, 0.36), vec3(0.16, 0.28, 0.68), vec3(0.3, 0.55, 0.85), vec3(0.72, 0.84, 0.95),
  vec3(0.25, 0.12, 0.35), vec3(0.5, 0.3, 0.66), vec3(0.83, 0.74, 0.92), vec3(0.45, 0.06, 0.12),
  vec3(0.83, 0.15, 0.16), vec3(0.95, 0.42, 0.36), vec3(0.98, 0.78, 0.74), vec3(0.94, 0.46, 0.1),
  vec3(0.98, 0.72, 0.4), vec3(0.98, 0.84, 0.2), vec3(1.0, 0.94, 0.66), vec3(0.06, 0.27, 0.18),
  vec3(0.12, 0.52, 0.3), vec3(0.48, 0.72, 0.24), vec3(0.76, 0.88, 0.5), vec3(0.99, 0.98, 0.94));
/** One dab of pure paint. Those next to it differ, and from afar they give the color asked for. */
vec3 paintFor(vec3 c, vec3 chance) {
  vec3 want = mix(vec3(lum(c)), c, 1.15) + (chance - 0.5) * vec3(0.5, 0.36, 0.56) * u_divide;
  vec3 best = PAINTS[0];
  float least = 1e9;
  for (int i = 0; i < 20; i++) {
    vec3 d = (want - PAINTS[i]) * vec3(0.9, 1.2, 0.8);
    float far = dot(d, d);
    if (far < least) { least = far; best = PAINTS[i]; }
  }
  return mix(c, best, min(1.0, 0.25 + u_divide));
}
/** The grid of each layer is moved by off, but the dots keep the colors below them. */
vec4 dots(vec2 p, vec4 under, float off, float s, float seed, float need) {
  p += off;
  vec2 base = floor(p / s);
  float top = -1.0;
  vec4 c = under;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 id = base + vec2(x, y), j = hash2(id + seed * 13.0);
    vec2 at = (id + 0.5 + (j - 0.5) * 0.7) * s, d = p - at;
    float r = s * (0.36 + 0.13 * hash(id + seed + 4.0));
    if (dot(d, d) > r * r * 1.7) continue;
    float order = hash(id + seed * 3.0 + 40.0);
    if (order < top) continue;
    // A touch of the brush is round, but never quite.
    float wobble = (noise(d / s * 3.0 + j * 50.0) - 0.5) * s * 0.16, cover = inside(length(d) + wobble - r);
    if (cover <= 0.0) continue;
    vec3 there = area(at - off, s * 0.8);
    if (need > 0.0 && distance(there, area(at - off, s * 3.5)) < need * (0.5 + j.x)) continue;
    vec3 tone = paintFor(there, vec3(hash(id + seed * 5.0), hash(id + seed * 7.0 + 21.0), hash(id + seed * 11.0 + 71.0)));
    // Paint is a little thicker at the rim, where the brush was lifted.
    tone *= 0.97 + 0.07 * smoothstep(r * 0.4, r, length(d - r * 0.15));
    top = order;
    c = mix(c, vec4(tone, 1.0), cover);
  }
  return c;
}
vec3 shade(vec2 p) {
  float s = u_size;
  // Thin paint in the same color on a warm canvas shows between the dots.
  vec3 ground = mix(vec3(0.94, 0.9, 0.8), area(p, s * 3.0), 0.45);
  float weave = 0.5 + 0.25 * sin(p.x * 2.1) + 0.25 * sin(p.y * 2.1);
  vec4 c = vec4(ground * (0.95 + 0.05 * weave), 0.0);
  c = dots(p, c, 0.0, s * 1.35, 1.0, 0.0);
  c = dots(p, c, 0.4 * s, s, 2.0, 0.0);
  c = dots(p, c, 0.7 * s, s * 0.95, 4.0, 0.0);
  // Outlines are gone over with finer dots.
  c = dots(p, c, 0.2 * s, max(s * 0.6, 2.0), 3.0, 0.1);
  return c.rgb;
}`;

const filter = shaderFilter({
  name: "Pointillism",
  description: "Separate dots of pure color that mix in the eye, as Seurat painted",
  shader,
  optionTypes: {
    size: {
      type: RANGE,
      range: [2, 24],
      step: 0.5,
      default: 7,
      label: "Dot size",
      desc: "Distance between dots in pixels",
    },
    divide: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.6,
      label: "Color division",
      desc: "How far the colors of neighboring dots are apart",
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
