import { COLOR, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 shade(vec2 p) {
  vec2 rough = vec2(fbm(p / u_size * 4.0 + u_seed), fbm(p / u_size * 4.0 + 40.0 + u_seed)) - 0.5;
  rough += (vec2(noise(p * 0.09), noise(p * 0.09 + 20.0)) - 0.5) * 0.35;
  vec2 q = p / u_size + rough * u_jag * 0.55;
  vec2 base = floor(q), near = vec2(0.0), piece = vec2(0.0);
  float best = 1e5;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 cell = base + vec2(x, y);
    vec2 to = cell + 0.1 + 0.8 * hash2(cell + u_seed * 3.1) - q;
    float d = dot(to, to);
    if (d < best) { best = d; near = to; piece = cell; }
  }
  float seam = 1e5;
  vec2 side = vec2(1.0, 0.0);
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    vec2 cell = piece + vec2(x, y);
    vec2 to = cell + 0.1 + 0.8 * hash2(cell + u_seed * 3.1) - q;
    vec2 between = to - near;
    if (dot(between, between) < 0.0001) continue;
    float d = dot(0.5 * (to + near), normalize(between));
    if (d < seam) { seam = d; side = normalize(between); }
  }
  seam *= u_size;
  vec2 move = (hash2(piece + 70.0) - 0.5) * 2.0 * u_shift;
  vec3 c = src(p + turn((hash(piece + 80.0) - 0.5) * u_shift * 0.006) * move);
  float glaze = dot(side, vec2(-0.6, -0.8));
  c *= 1.0 - 0.25 * (1.0 - smoothstep(u_width, u_width * 3.0 + 3.0, seam)) * (0.6 + 0.4 * glaze);
  float width = u_width * (0.7 + 0.7 * noise(p * 0.06 + 11.0));
  float bead = clamp(seam / max(width, 0.01), 0.0, 1.0);
  // The seam is raised, so its two sides catch the light differently.
  float light = 0.55 + 0.45 * sqrt(1.0 - bead * bead) + 0.35 * bead * -glaze;
  light *= 0.85 + 0.3 * noise(p * 0.35);
  vec3 gold = u_gold * light + pow(max(light - 0.55, 0.0), 2.0) * vec3(0.9, 0.8, 0.5);
  return mix(c, gold, inside(seam - width));
}`;

const filter = shaderFilter({
  name: "Kintsugi",
  description: "Break the picture like pottery and mend it with gold",
  shader,
  optionTypes: {
    size: {
      type: RANGE,
      range: [30, 400],
      step: 5,
      default: 130,
      desc: "Size of the pieces in pixels",
    },
    width: {
      type: RANGE,
      range: [0.5, 12],
      step: 0.5,
      default: 3.5,
      desc: "How far the gold reaches to each side of a crack, in pixels",
    },
    jag: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.5,
      label: "Jaggedness",
      desc: "How jagged the breaks are",
    },
    shift: { type: RANGE, range: [0, 20], step: 0.5, default: 3, desc: "How badly the pieces fit" },
    seed: { type: RANGE, range: [0, 99], step: 1, default: 4, desc: "Another way to break" },
    gold: { type: COLOR, default: [226, 176, 72], desc: "Color of the seams" },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
