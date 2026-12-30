import { RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
/** The slope of a drop at a place in it (xy), and how much it covers (z). */
vec3 drop(vec2 q, float r) {
  float d = length(q) / max(r, 0.001);
  return vec3(q / max(r, 0.001), 1.0) * (1.0 - smoothstep(0.85, 1.0, d));
}
vec3 resting(vec2 p, float size, float seed) {
  vec2 cell = floor(p / size), q = fract(p / size) - 0.5;
  vec2 at = (hash2(cell + seed) - 0.5) * 0.55;
  float life = fract(hash(cell + seed + 3.0) + u_time * 0.05);
  float r = 0.08 + 0.17 * hash(cell + seed + 8.0);
  r *= (1.0 - step(u_amount, hash(cell + seed + 1.0))) * smoothstep(0.0, 0.08, life) * (1.0 - smoothstep(0.8, 1.0, life));
  return drop((q - at) * vec2(1.0, 0.9), r);
}
vec3 running(vec2 p, float size) {
  vec2 box = vec2(size, size * 4.0);
  float column = floor(p.x / box.x);
  float y = p.y / box.y - u_time * (0.12 + 0.15 * hash(vec2(column, 2.0))) + hash(vec2(column, 5.0));
  float row = floor(y);
  if (hash(vec2(column, row)) >= u_amount * 0.8) return vec3(0.0);
  float f = fract(y);
  float path = (hash(vec2(column, 7.0)) - 0.5) * 0.4 + 0.06 * sin(p.y / size * 2.3) + 0.03 * sin(p.y / size * 5.1);
  float x = fract(p.x / box.x) - 0.5 - path;
  vec3 head = drop(vec2(x, (f - 0.82) * 4.0 * 0.8), 0.17);
  // Small drops stay behind on the way.
  float bead = fract(p.y / size * 2.5) - 0.5;
  float trail = smoothstep(0.1, 0.78, f) * step(f, 0.8);
  vec3 left = drop(vec2(x, bead * 0.4), 0.075 * trail);
  return head.z > left.z ? head : left;
}
vec3 fog(vec2 p) {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 16; i++) {
    float a = float(i) * 2.399963, r = sqrt((float(i) + 0.5) / 16.0) * u_blur * 1.5;
    sum += area(p + vec2(cos(a), sin(a)) * r, u_blur * 0.7);
  }
  return sum / 16.0;
}
vec3 shade(vec2 p) {
  vec3 d = running(p, u_size);
  vec3 b = resting(p, u_size * 0.9, 11.0), c = resting(p + 31.0, u_size * 0.42, 23.0);
  if (b.z > d.z) d = b;
  if (c.z > d.z) d = c;
  // A drop shows a small, upside-down picture of what is behind it.
  vec3 through = area(p - d.xy * u_size * u_refraction, 3.0);
  float edge = smoothstep(0.55, 1.0, length(d.xy));
  float shine = 1.0 - smoothstep(0.1, 0.3, length(d.xy - vec2(-0.4, -0.45)));
  through = through * (1.08 - 0.55 * edge * (0.5 - 0.5 * d.y)) + shine * 0.5;
  return mix(fog(p) * 0.94 + 0.03, through, d.z);
}`;

const filter = shaderFilter({
  name: "Rain on Glass",
  description: "Look at the picture through a wet window with drops running down",
  shader,
  animated: true,
  optionTypes: {
    amount: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.6,
      desc: "How many drops there are",
    },
    size: {
      type: RANGE,
      range: [15, 120],
      step: 1,
      default: 46,
      desc: "Space for a large drop in pixels. The drops are up to half as wide",
    },
    blur: { type: RANGE, range: [0, 30], step: 1, default: 9, desc: "How foggy the glass is" },
    refraction: {
      type: RANGE,
      range: [0, 3],
      step: 0.05,
      default: 1.2,
      desc: "How strongly drops bend the picture",
    },
    speed: {
      type: RANGE,
      rate: true,
      range: [0, 3],
      step: 0.1,
      default: 0.8,
      desc: "How fast the drops run",
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
