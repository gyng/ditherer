import { COLOR, RANGE } from "../constants/controlTypes";
import { SURFACE, SURFACE_OPTION } from "../utils/shape";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 shade(vec2 p) {
  float far = 1.0 - nearAt(p), down = p.y / u_res.y;
  // Fog lies on the ground: more of it lower down.
  float low = mix(1.0, smoothstep(u_top - 0.25, u_top + 0.35, down), u_ground);
  float size = u_size * u_res.y, t = u_time * 0.35;
  float thick = 0.0;
  // Sheets at three distances. Each lies behind what is nearer than it.
  for (int i = 0; i < 3; i++) {
    float k = float(i), at = 0.2 + 0.3 * k;
    vec2 q = p / size * vec2(1.0, 2.1) * (0.8 + 0.5 * k) + vec2(-t * (1.3 - 0.35 * k), k * 11.0);
    vec2 roll = vec2(fbm(q * 0.8 + vec2(0.0, t * 0.5)), fbm(q * 0.8 + vec2(7.0, -t * 0.4))) - 0.5;
    float bank = smoothstep(0.3, 0.75, fbm(q + roll * 1.6));
    thick += mix(1.0, bank * 1.9, u_patches) * smoothstep(at - 0.2, at + 0.25, far + 0.12);
  }
  float fog = 1.0 - exp(-thick * low * u_density * 1.1);
  vec3 c = src(p);
  // Light spreads in the fog around what is bright.
  vec3 spread = vec3(0.0);
  float r = u_res.y * 0.05;
  for (int i = 0; i < 12; i++) {
    float a = float(i) * 2.39996;
    vec3 one = src(p + vec2(cos(a), sin(a)) * r * sqrt((float(i) + 0.5) / 3.0));
    spread += one * smoothstep(0.45, 1.0, lum(one));
  }
  vec3 mist = u_color * (0.9 + 0.1 * (1.0 - down)) + spread / 12.0 * u_glow;
  return mix(c, mist, fog);
}`;

const filter = shaderFilter({
  name: "Rolling Fog",
  description: "Fog that drifts through the picture and hides what is far away",
  shader,
  animated: true,
  shape: true,
  optionTypes: {
    density: { type: RANGE, range: [0, 3], step: 0.05, default: 0.6, desc: "How thick the fog is" },
    ground: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.6,
      desc: "How much the fog keeps to the ground",
    },
    top: {
      type: RANGE,
      range: [0, 1],
      step: 0.01,
      default: 0.45,
      label: "Top of the fog",
      desc: "How high the fog on the ground reaches, from the top",
    },
    patches: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.8,
      desc: "Even haze, or banks with gaps between them",
    },
    size: { type: RANGE, range: [0.1, 2], step: 0.05, default: 0.5, desc: "Size of the banks" },
    color: { type: COLOR, default: [196, 206, 216], desc: "Color of the fog" },
    glow: {
      type: RANGE,
      range: [0, 2],
      step: 0.05,
      default: 0.7,
      desc: "How far bright things light the fog",
    },
    speed: {
      type: RANGE,
      range: [0, 3],
      step: 0.1,
      default: 1,
      desc: "How fast the fog drifts",
      rate: true,
    },
    surface: { ...SURFACE_OPTION, default: SURFACE.SHAPE },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
