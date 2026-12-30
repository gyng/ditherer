import { RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
/** The brightness of a stroke: a leader, then flickers that fade. */
float strokeAt(float age) {
  if (age < 0.0) return 0.0;
  return exp(-age * 5.0) * (0.72 + 0.28 * sin(age * 34.0)) + 0.6 * exp(-abs(age - 0.28) * 16.0);
}
float pathAt(float y, float seed) {
  return (noise(vec2(y * 3.0, seed)) - 0.5) * 0.3 + (noise(vec2(y * 11.0, seed + 5.0)) - 0.5) * 0.11
    + (noise(vec2(y * 37.0, seed + 9.0)) - 0.5) * 0.035 + (noise(vec2(y * 110.0, seed + 13.0)) - 0.5) * 0.012;
}
float line_(float d, float width) { return exp(-d * d / (width * width)) + 0.22 * width / (d + width) * exp(-d * 9.0); }
vec3 shade(vec2 p) {
  vec2 q = vec2(p.x / u_res.y, p.y / u_res.y);
  float aspect = u_res.x / u_res.y;
  // Flashes must stay below three a second at 60 frames a second, so a faster storm does not
  // bring them closer together, and the light on the picture only fades.
  float wait = 3.6 / max(u_strikes, 0.01), strikeTime = u_time / max(u_speed, 1.0);
  float flash = 0.0, bolt = 0.0;
  if (u_strikes > 0.0) {
    float turn_ = strikeTime / wait + 0.92, id = floor(turn_);
    float seed = id * 7.3 + u_seed * 3.7;
    float age = (fract(turn_) - 0.3 * hash(vec2(seed, 1.0))) * wait;
    // Some strike far away.
    bool away = hash(vec2(seed, 8.0)) < 0.35;
    float power = away ? 0.55 : 1.0, on = strokeAt(age) * power;
    float x0 = (0.12 + 0.76 * hash(vec2(seed, 2.0))) * aspect, foot = away ? u_ground * 0.6 : u_ground;
    float width = 0.0022 * (away ? 0.7 : 1.0);
    float x = x0 + pathAt(q.y, seed) - pathAt(0.0, seed);
    float one = line_(abs(q.x - x), width) * (1.0 - smoothstep(foot - 0.01, foot, q.y));
    for (int j = 0; j < 4; j++) {
      // Forks leave the trunk and die out.
      float s = seed + 3.0 + float(j) * 5.0, y0 = foot * (0.12 + 0.7 * hash(vec2(s, 3.0))), reach = min(0.12 + 0.22 * hash(vec2(s, 4.0)), foot - y0);
      float along = q.y - y0;
      if (along < 0.0 || along > reach) continue;
      float side = hash(vec2(s, 5.0)) < 0.5 ? -1.0 : 1.0;
      float fx = x0 + pathAt(y0, seed) - pathAt(0.0, seed) + side * along * (0.5 + 0.7 * hash(vec2(s, 6.0))) + pathAt(q.y, s) - pathAt(y0, s);
      one += line_(abs(q.x - fx), width * 0.6) * 0.6 * (1.0 - along / reach);
    }
    bolt += one * on;
    flash = (age < 0.0 ? 0.0 : exp(-age * 5.0)) * power * (0.55 + 0.45 * exp(-abs(q.x - x0) * 1.6));
  }
  flash *= u_flash;
  vec3 c = src(p);
  float gray = lum(c);
  vec3 night = mix(vec3(gray), c, 0.55) * vec3(0.62, 0.74, 0.95);
  c = mix(c, night * 0.45, u_dark);
  c *= 1.0 + flash * vec3(1.5, 1.7, 2.1);
  // The belly of the clouds, lit from inside by each stroke.
  vec2 w = vec2(q.x * 1.7 + u_time * 0.1, q.y * 3.6);
  float belly = fbm(w + fbm(w * 1.6 + u_time * 0.06) * 0.9);
  float cover = (1.0 - smoothstep(0.02, 0.55, q.y + (belly - 0.5) * 0.4)) * u_clouds;
  vec3 cloud = mix(vec3(0.07, 0.085, 0.11), vec3(0.34, 0.38, 0.44), belly * belly * 1.4) * (1.0 + flash * 3.2 * belly);
  c = mix(c, cloud, cover);
  c += bolt * vec3(0.78, 0.86, 1.15) * (1.0 - cover * 0.75);
  for (int i = 0; i < 4; i++) {
    float k = float(i), wide = 0.011 + 0.008 * k, tall = 0.16 + 0.12 * k;
    vec2 r = vec2(q.x - q.y * u_wind * 0.45, q.y);
    float column = floor(r.x / wide);
    float fall = r.y / tall - u_time * (3.0 + 0.7 * k) + hash(vec2(column, k)) * 9.0;
    // A hash can be 0, and no rain must mean no drops.
    float on = 1.0 - step(u_rain * 0.5, hash(vec2(column, floor(fall) + k * 17.0)));
    float true_ = (0.45 + 0.28 * k) * u_res.y / 480.0, width = max(0.5, true_);
    float drop = min(1.0, true_ / width) * exp(-pow((fract(r.x / wide) - 0.5) * wide * u_res.y / width, 2.0)) * smoothstep(0.0, 0.5, fract(fall)) * (1.0 - smoothstep(0.55, 0.6, fract(fall)));
    c += drop * on * (0.10 + 0.05 * k) * (vec3(0.6, 0.68, 0.78) + flash);
  }
  return c;
}`;

const filter = shaderFilter({
  name: "Thunderstorm",
  description: "Darkens the picture under storm clouds, with rain and lightning that lights it",
  shader,
  animated: true,
  optionTypes: {
    rain: { type: RANGE, range: [0, 1], step: 0.05, default: 0.6, desc: "How hard it rains" },
    wind: {
      type: RANGE,
      range: [-1.5, 1.5],
      step: 0.05,
      default: 0.35,
      desc: "How far the wind blows the rain to the side",
    },
    strikes: {
      type: RANGE,
      range: [0, 3],
      step: 0.1,
      default: 1,
      label: "Lightning",
      desc: "How often lightning strikes. 0 for none",
    },
    flash: {
      type: RANGE,
      range: [0, 1.5],
      step: 0.05,
      default: 0.7,
      desc: "How strongly lightning lights the picture. Lower it if flashes disturb you",
    },
    ground: {
      type: RANGE,
      range: [0.2, 1],
      step: 0.01,
      default: 0.8,
      label: "Lightning reach",
      desc: "How far down the lightning reaches",
    },
    clouds: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.85,
      desc: "Storm clouds at the top",
    },
    dark: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.75,
      label: "Darkness",
      desc: "How dark the storm makes it",
    },
    seed: { type: RANGE, range: [0, 99], step: 1, default: 3, desc: "Other strokes of lightning" },
    speed: {
      type: RANGE,
      range: [0, 3],
      step: 0.1,
      default: 1,
      desc: "How fast the storm goes",
      rate: true,
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
