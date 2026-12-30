import { COLOR, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
/** A star with four long, thin rays, and a round glow in its middle. */
float star(vec2 d, float size) {
  d = abs(d) / size;
  float rays = max(0.0, 1.0 - d.x) * max(0.0, 1.0 - 14.0 * d.y / max(1.0 - d.x, 0.05))
             + max(0.0, 1.0 - d.y) * max(0.0, 1.0 - 14.0 * d.x / max(1.0 - d.y, 0.05));
  float r = length(d);
  return min(rays, 1.0) + 0.9 * smoothstep(0.16, 0.04, r) + 0.28 * exp(-r * r * 16.0);
}
vec3 shade(vec2 p) {
  vec3 c = src(p), light = vec3(0.0);
  for (int layer = 0; layer < 3; layer++) {
    float k = float(layer), size = u_size * (1.0 - 0.28 * k), grid = size * 1.25;
    vec2 q = p + vec2(0.0, u_time * u_rise * (6.0 + 5.0 * k)) + k * 37.0;
    vec2 base = floor(q / grid);
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 cell = base + vec2(x, y), chance = hash2(cell + k * 19.0);
      if (chance.x >= u_amount) continue;
      vec2 at = (cell + 0.15 + 0.7 * hash2(cell + 7.0 + k)) * grid;
      vec2 away = abs(q - at);
      if (max(away.x, away.y) > size) continue;
      // They sit where it is bright, or anywhere when the picture is not asked.
      float bright = smoothstep(u_threshold - 0.08, u_threshold + 0.12, lum(area(at - q + p, 8.0)));
      float life = 0.5 + 0.5 * sin(u_time * (1.5 + 2.5 * chance.y) + chance.x * 90.0);
      life = smoothstep(0.1, 1.0, life);
      float s = size * (0.35 + 0.65 * chance.y) * (0.45 + 0.55 * life);
      vec3 tint = mix(vec3(1.0), u_tint, 0.35 + 0.65 * hash(cell + 3.0));
      vec2 d = q - at;
      light += mix(tint, vec3(1.0), smoothstep(s * 0.2, 0.0, length(d))) * star(d, s) * life * bright;
    }
  }
  // Soft disks of light float behind, as in a scene of first love.
  vec2 big = p / (u_size * 3.2) + vec2(0.0, u_time * 0.05);
  vec2 cell = floor(big);
  float disk = smoothstep(0.03, -0.06, length(fract(big) - 0.35 - 0.3 * hash2(cell)) - 0.1 - 0.18 * hash(cell + 5.0));
  light += u_disks * disk * 0.32 * step(hash(cell + 8.0), 0.55) * mix(vec3(1.0), u_tint, hash(cell));
  return 1.0 - (1.0 - c) * (1.0 - min(light, 1.0));
}`;

const filter = shaderFilter({
  name: "Anime Sparkles",
  description: "Twinkling stars on what is bright, and soft disks of light",
  shader,
  animated: true,
  optionTypes: {
    amount: { type: RANGE, range: [0, 1], step: 0.05, default: 0.45, desc: "How many stars" },
    size: {
      type: RANGE,
      range: [8, 160],
      step: 2,
      default: 54,
      desc: "Size of the largest in pixels",
    },
    threshold: {
      type: RANGE,
      range: [0, 1],
      step: 0.01,
      default: 0.5,
      label: "Only where bright",
      desc: "How bright a place must be to get stars. At 0 they are everywhere",
    },
    disks: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.5,
      label: "Light disks",
      desc: "Soft disks",
    },
    tint: { type: COLOR, default: [255, 214, 236], desc: "Color of the light" },
    rise: {
      type: RANGE,
      range: [0, 5],
      step: 0.1,
      default: 0.6,
      desc: "How fast they float up",
      rate: true,
    },
    speed: {
      type: RANGE,
      range: [0, 3],
      step: 0.1,
      default: 1,
      desc: "How fast they twinkle and float. At 0 they stand still",
      rate: true,
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
