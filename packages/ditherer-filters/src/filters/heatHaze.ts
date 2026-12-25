import { ENUM, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
float heatAt(vec2 p) {
  float down = p.y / u_res.y;
  if (u_where < 0.5) {
    // Hot air rises, so it is also over what glows.
    float most = 0.0;
    for (int i = 0; i < 6; i++)
      most = max(most, lum(area(p + vec2(0.0, float(i) * u_res.y * 0.045), 14.0)) - float(i) * 0.07);
    return smoothstep(0.45, 0.85, most);
  }
  return u_where < 1.5 ? smoothstep(0.25, 0.95, down) : 1.0;
}
vec3 shade(vec2 p) {
  float heat = heatAt(p) * u_strength;
  vec2 q = p / u_size;
  float t = u_time * 1.4;
  vec2 rise = vec2(q.x, q.y * 0.55 + t);
  vec2 wobble = vec2(fbm(rise * 2.0 + vec2(0.0, t * 0.4)), fbm(rise * 2.0 + vec2(31.0, t * 0.7))) - 0.5;
  wobble += 0.5 * (vec2(noise(rise * 7.0), noise(rise * 7.0 + 50.0)) - 0.5);
  vec2 move = wobble * vec2(1.0, 0.6) * heat;
  vec3 c = vec3(0.0);
  float all_ = 0.0;
  for (int i = 0; i < 6; i++) {
    float a = float(i) * 2.4;
    vec4 one = raw(p + move + vec2(cos(a), sin(a)) * heat * 0.09 * sqrt(float(i) / 6.0));
    c += one.rgb * one.a;
    all_ += one.a;
  }
  c /= max(all_, 0.001);
  seen = all_ / 6.0;
  return c * (1.0 + 0.012 * heat * wobble.y);
}`;

const filter = shaderFilter({
  name: "Heat Haze",
  description: "Air that shimmers over hot ground, or over whatever glows in the picture",
  shader,
  animated: true,
  optionTypes: {
    where: {
      type: ENUM,
      default: "GROUND",
      options: [
        { name: "Bright things", value: "BRIGHT", desc: "Over lamps, fire and sunlit places" },
        { name: "The ground", value: "GROUND", desc: "Stronger towards the bottom" },
        { name: "Everywhere", value: "ALL" },
      ],
      desc: "What is hot",
    },
    strength: {
      type: RANGE,
      range: [0, 60],
      step: 1,
      default: 16,
      desc: "How far it bends, in pixels",
    },
    size: {
      type: RANGE,
      range: [10, 200],
      step: 5,
      default: 60,
      desc: "Size of the waves in pixels",
    },
    speed: {
      type: RANGE,
      range: [0, 3],
      step: 0.1,
      default: 1,
      desc: "How fast the air rises",
      rate: true,
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
