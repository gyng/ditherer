import { RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 shade(vec2 p) {
  vec2 hit = u_res * vec2(u_x, u_y), d = p - hit;
  float size = length(u_res) * 0.5, r = length(d) / size;
  float a = atan(d.y, d.x) / (2.0 * PI) + 0.5;
  // Cracks run outwards with kinks, and split on their way.
  float n = floor(u_cracks), kink = (noise(vec2(r * 9.0, floor(a * n) * 3.0 + u_seed)) - 0.5) * 0.35 * smoothstep(0.0, 0.2, r);
  float ray = a * n + kink, spoke = mod(floor(ray), n);
  vec2 chance = hash2(vec2(spoke, u_seed + 1.0));
  float place = fract(ray) - 0.15 - 0.7 * chance.x;
  float side = place > 0.0 ? 1.0 : 0.0;
  float px = max(length(d) * 2.0 * PI / n, 0.5);
  float reach = u_reach * (0.55 + 0.9 * chance.y);
  float crack = inside((abs(place) * px) - 0.7) * step(r, reach);
  // Rings join the cracks near the middle.
  float ring = log(max(r, 0.004) * 60.0) * 2.1 + (hash(vec2(spoke + side, u_seed + 7.0)) - 0.5) * 0.9 + place * 0.5;
  float hoop = floor(ring), inRing = fract(ring);
  float ringPx = r * size / 2.1;
  float has = step(hash(vec2(spoke + side * 0.5, hoop + u_seed)), 0.85 - r * 1.3 / max(u_reach, 0.05));
  crack = max(crack, inside(min(inRing, 1.0 - inRing) * ringPx - 0.55) * has * step(r, reach * 0.9));
  vec2 splinter = vec2(spoke + side * 0.5, hoop) + u_seed;
  float loose = smoothstep(reach, reach * 0.3, r);
  vec2 q = p + (hash2(splinter) - 0.5) * u_shift * 2.0 * loose;
  seen = raw(q).a;
  vec3 c = src(q) * (1.0 + (hash(splinter + 3.0) - 0.5) * 0.3 * loose);
  // The layer below is dead around the hit: black ink that spreads, with a purple rim.
  float blot = r / max(u_ink * 0.36, 0.001) + (fbm(p / size * 7.0 + u_seed) - 0.5) * 1.1;
  if (u_ink > 0.0) {
    c = mix(c, c * vec3(0.55, 0.2, 0.75) + vec3(0.07, 0.0, 0.12), smoothstep(1.3, 1.0, blot));
    c = mix(c, vec3(0.01, 0.0, 0.015), smoothstep(1.02, 0.94, blot));
  }
  // Whole columns stay on in one color.
  float column = floor(p.x / 2.0), lost = hash(vec2(column, u_seed + 11.0));
  if (lost < u_lines * 0.05) {
    float flick = step(0.15, hash(vec2(column, floor(u_time * 12.0))));
    float k = hash(vec2(column, 2.0));
    vec3 lit = k < 0.3 ? vec3(0.1, 1.0, 0.35) : k < 0.6 ? vec3(1.0, 0.15, 0.7) : k < 0.8 ? vec3(0.95) : vec3(0.0);
    c = mix(c, lit, 0.85 * flick);
  }
  vec3 glint = mix(vec3(0.03), vec3(0.95, 0.98, 1.0), smoothstep(0.25, 0.75, hash(splinter + 5.0) * 0.6 + 0.4 * noise(p * 0.1)));
  c = mix(c, glint, crack * 0.85);
  c = mix(c, vec3(0.88, 0.93, 0.96) * noise(p * 0.6), smoothstep(0.022, 0.008, r) * 0.8);
  return c;
}`;

const filter = shaderFilter({
  name: "Broken Screen",
  description: "A dropped phone: cracks from the point of impact, shifted splinters and dead lines",
  shader,
  animated: true,
  optionTypes: {
    x: {
      type: RANGE,
      range: [0, 1],
      step: 0.01,
      default: 0.68,
      label: "Impact across",
      desc: "Where it was hit",
    },
    y: {
      type: RANGE,
      range: [0, 1],
      step: 0.01,
      default: 0.3,
      label: "Impact down",
      desc: "Where it was hit",
    },
    cracks: { type: RANGE, range: [3, 40], step: 1, default: 15, desc: "How many cracks" },
    reach: { type: RANGE, range: [0.05, 2], step: 0.05, default: 1, desc: "How far they run" },
    shift: {
      type: RANGE,
      range: [0, 40],
      step: 1,
      default: 9,
      label: "Splinters",
      desc: "How far the splinters moved, in pixels",
    },
    ink: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.35,
      label: "Dead spot",
      desc: "Size of the black blot",
    },
    lines: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.3,
      label: "Dead lines",
      desc: "Columns that are stuck",
    },
    seed: { type: RANGE, range: [0, 50], step: 1, default: 7, desc: "Another way to break" },
    speed: {
      type: RANGE,
      range: [0, 3],
      step: 0.1,
      default: 1,
      desc: "How often stuck lines flicker",
      rate: true,
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
