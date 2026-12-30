import { COLOR, RANGE } from "../constants/controlTypes";
import { SURFACE, SURFACE_OPTION } from "../utils/shape";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
/** The folded sheet of light seen from below: bright along winding lines. */
float curtain(vec2 w, float t) {
  vec2 bend = vec2(fbm(w * 0.45 + vec2(t * 0.11, 0.0)), fbm(w * 0.45 + vec2(9.0, -t * 0.09))) - 0.5;
  w += bend * 3.2;
  float a = abs(noise(w * vec2(0.55, 1.1) + vec2(t * 0.05, 0.0)) - 0.5);
  float rays = 0.55 + 0.45 * noise(vec2(w.x * 7.0 + t * 0.4, w.y * 1.5));
  return exp(-a * 17.0) * rays;
}
vec3 shade(vec2 p) {
  vec3 c = src(p);
  float y = p.y / u_res.y, line = u_horizon;
  vec3 night = mix(vec3(lum(c)), c, 0.45) * vec3(0.26, 0.36, 0.58);
  vec3 base = mix(c, night, u_night);
  float up = (line - y) / max(line, 0.05);
  float sky = smoothstep(-0.02, 0.22, up) * (1.0 - u_behind * smoothstep(0.42, 0.72, nearAt(p)));
  vec3 sum = vec3(0.0);
  float aspect = u_res.x / u_res.y;
  vec3 ray = normalize(vec3((p.x / u_res.x - 0.5) * aspect, max(up, 0.0) * 0.75 + 0.16, 0.8));
  // Interpolated UVs can land a fraction of a texel off center. Use the
  // pixel center so the same ray starts in the same place on both backends.
  float start = hash(floor(p) + 0.5);
  for (int i = 0; i < 28; i++) {
    float h = (float(i) + start) / 28.0;
    vec2 w = ray.xz / ray.y * (1.0 + h * 0.85) * 1.6 / u_size;
    float on = curtain(w, u_time);
    // Sharp below, fading far up, where the color changes.
    float fade = smoothstep(0.0, 0.08, h) * exp(-h * 2.7);
    sum += mix(u_low, u_high, smoothstep(0.12, 0.75, h)) * on * fade;
  }
  sum *= 0.36 * u_strength;
  vec2 cell = p / (u_res.y / 90.0), id = floor(cell);
  vec2 at = (fract(cell) - 0.15 - 0.7 * hash2(id)) * u_res.y / 90.0 / max(1.0, u_res.y / 400.0);
  float star = step(0.86, hash(id + 5.0)) * exp(-dot(at, at) * 1.6) * (0.55 + 0.45 * sin(u_time * 3.0 + hash(id) * 50.0));
  base += star * u_stars * sky * (1.0 - smoothstep(0.15, 0.5, lum(base)));
  // The snow and the water below take on its color.
  vec3 tint = mix(u_low, u_high, 0.2) * u_strength * (0.6 + 0.4 * noise(vec2(p.x / u_res.x * 3.0 + u_time * 0.2, 2.0)));
  base += c * tint * 0.32 * u_night;
  return base + sum * sky * (1.0 - 0.5 * lum(base));
}`;

const filter = shaderFilter({
  name: "Aurora",
  description: "Curtains of northern lights over a night version of the picture",
  shader,
  animated: true,
  shape: true,
  optionTypes: {
    strength: {
      type: RANGE,
      range: [0, 3],
      step: 0.05,
      default: 1,
      desc: "How bright the lights are",
    },
    size: { type: RANGE, range: [0.3, 3], step: 0.05, default: 1, desc: "Size of the folds" },
    horizon: {
      type: RANGE,
      range: [0.1, 1.2],
      step: 0.01,
      default: 0.75,
      desc: "Where the sky ends, from the top to the bottom",
    },
    night: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.85,
      desc: "Turns the picture into night",
    },
    stars: { type: RANGE, range: [0, 1], step: 0.05, default: 0.6, desc: "Stars in the dark sky" },
    behind: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.7,
      desc: "Keeps the lights behind what is near",
    },
    low: {
      type: COLOR,
      default: [62, 255, 150],
      label: "Lower color",
      desc: "Color of the lower edge",
    },
    high: { type: COLOR, default: [150, 70, 255], label: "Upper color", desc: "Color far up" },
    speed: {
      type: RANGE,
      range: [0, 3],
      step: 0.1,
      default: 1,
      desc: "How fast the curtains move",
      rate: true,
    },
    surface: { ...SURFACE_OPTION, default: SURFACE.SHAPE },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
