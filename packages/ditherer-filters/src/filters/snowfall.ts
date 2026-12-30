import { RANGE } from "../constants/controlTypes";
import { SURFACE, SURFACE_OPTION } from "../utils/shape";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 shade(vec2 p) {
  vec3 c = src(p);
  float cold = 0.5 * u_cold;
  c = mix(c, mix(vec3(lum(c)), c, 0.6) * vec3(0.9, 0.98, 1.1) + 0.04, cold);
  if (u_settle > 0.0) {
    vec3 n = normalAt(p, u_res.y * 0.012, 1.6);
    float bumps = fbm(p / u_res.y * 26.0) * 0.6 + noise(p / u_res.y * 160.0) * 0.25;
    float up = -n.y + (1.0 - n.z) * 0.15;
    float lies = smoothstep(0.62 - 0.55 * u_settle, 0.80 - 0.5 * u_settle, up + (bumps - 0.42) * 0.5) * smoothstep(0.22, 0.45, nearAt(p));
    vec3 snow = mix(vec3(0.66, 0.74, 0.88), vec3(0.98, 0.99, 1.0), clamp(0.55 + up * 0.5 + (bumps - 0.4) * 0.6, 0.0, 1.0));
    c = mix(c, snow * (0.55 + 0.45 * smoothstep(0.0, 0.6, lum(area(p, 24.0)) + 0.25)), lies * 0.94);
  }
  vec2 q = p / u_res.y;
  // From far and small to near, large and out of focus.
  for (int i = 0; i < 7; i++) {
    float k = float(i), cell = 0.022 * pow(1.42, k) * (0.6 + 0.4 * min(u_size, 1.0)) * max(u_size, 1.0);
    float pace = 0.35 + 0.17 * k;
    vec2 w = q + vec2(-u_wind * u_time * pace * 0.22, -u_time * pace * 0.16);
    w.x += sin(q.y * (7.0 - 0.6 * k) + u_time * 0.8 + k * 2.0) * 0.012 * (1.0 + k * 0.3);
    vec2 g = w / cell + k * 13.7, id = floor(g);
    vec2 own = hash2(id + k * 7.0);
    float r = (0.07 + 0.09 * hash(id + 3.0)) * min(u_size, 1.0);
    vec2 at = fract(g) - 0.25 - 0.5 * own;
    at += 0.07 * vec2(sin(u_time * 1.7 + own.x * 30.0), cos(u_time * 1.3 + own.y * 30.0));
    float soft = mix(0.35, 0.95, smoothstep(3.0, 6.0, k)), px = 0.7 / (cell * u_res.y);
    float flake = 1.0 - smoothstep(r * (1.0 - soft), r + px, length(at));
    // A hash can be 0, and no amount must mean no flakes.
    flake *= (1.0 - step(u_amount * 0.75, hash(id + 11.0))) * mix(0.9, 0.42, smoothstep(3.0, 6.0, k));
    c = mix(c, vec3(0.96, 0.98, 1.0), flake * min(1.0, r / px * 1.2));
  }
  return c;
}`;

const filter = shaderFilter({
  name: "Snowfall",
  description: "Snow that falls in front of the picture and settles on what faces up",
  shader,
  animated: true,
  shape: true,
  optionTypes: {
    amount: { type: RANGE, range: [0, 1], step: 0.05, default: 0.6, desc: "How much snow falls" },
    size: { type: RANGE, range: [0.4, 3], step: 0.05, default: 1, desc: "Size of the flakes" },
    wind: {
      type: RANGE,
      range: [-3, 3],
      step: 0.05,
      default: 0.5,
      desc: "How far the wind blows the snow to the side",
    },
    settle: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.25,
      label: "Lying snow",
      desc: "How much snow lies on what faces up",
    },
    cold: { type: RANGE, range: [0, 1], step: 0.05, default: 0.5, desc: "Colder and paler colors" },
    speed: {
      type: RANGE,
      range: [0, 3],
      step: 0.1,
      default: 1,
      desc: "How fast it falls",
      rate: true,
    },
    surface: { ...SURFACE_OPTION, default: SURFACE.SHAPE },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
