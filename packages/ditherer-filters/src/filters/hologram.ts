import { COLOR, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
float edge(vec2 p) {
  float e = 1.5;
  float x = lum(src(p + vec2(e, 0.0))) - lum(src(p - vec2(e, 0.0)));
  float y = lum(src(p + vec2(0.0, e))) - lum(src(p - vec2(0.0, e)));
  return length(vec2(x, y));
}
vec3 shade(vec2 p) {
  float beat = floor(u_time * 14.0);
  // Now and then a band of rows slips sideways.
  float band = floor(p.y / (6.0 + 22.0 * hash(vec2(beat, 1.0))));
  float slip = step(1.0 - 0.16 * u_glitch, hash(vec2(band, beat))) * (hash(vec2(band, beat + 5.0)) - 0.5) * 60.0;
  slip *= step(hash(vec2(floor(beat / 5.0), 8.0)), 0.25 + 0.5 * u_glitch);
  vec2 q = p + vec2(slip + sin(p.y * 0.03 + u_time * 2.0) * 1.2 * u_glitch, 0.0);
  float split = 1.5 + abs(slip) * 0.1;
  float l = lum(src(q)), left = lum(src(q - vec2(split, 0.0))), right = lum(src(q + vec2(split, 0.0)));
  float rim = smoothstep(0.03, 0.3, edge(q));
  vec3 c = u_tint * (0.12 + 0.95 * pow(l, 1.2)) + vec3(right, 0.0, left) * 0.12;
  c += rim * mix(u_tint, vec3(1.0), 0.55) * 0.8 * u_glow;
  vec3 soft = area(q, 26.0);
  c += u_tint * lum(soft) * 0.25 * u_glow;
  float line = 0.5 + 0.5 * sin((p.y + u_time * 14.0) / u_lines * 2.0 * PI);
  c *= 0.62 + 0.5 * line;
  // A brighter bar travels up through the light.
  float bar = fract(p.y / u_res.y + u_time * 0.22);
  c *= 1.0 + 0.5 * exp(-121.0 * (bar - 0.5) * (bar - 0.5));
  c *= 1.0 - 0.18 * u_glitch * hash(vec2(beat, 3.0)) - 0.35 * u_glitch * step(0.94, hash(vec2(beat, 4.0)));
  c *= 0.9 + 0.2 * hash(floor(p / 2.0) + beat);
  return mix(c, c + src(p) * 0.5, u_solid);
}`;

const filter = shaderFilter({
  name: "Hologram",
  description:
    "A hologram from science fiction: a flickering blue projection with scan lines and dropouts",
  shader,
  animated: true,
  optionTypes: {
    tint: { type: COLOR, default: [70, 190, 255], desc: "Color of the light" },
    lines: {
      type: RANGE,
      range: [2, 16],
      step: 0.5,
      default: 4,
      label: "Scan lines",
      desc: "Distance of the scan lines in pixels",
    },
    glow: { type: RANGE, range: [0, 2], step: 0.05, default: 1, desc: "Light around edges" },
    glitch: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.4,
      desc: "Slips, flicker and dropouts",
    },
    solid: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0,
      label: "Real picture",
      desc: "Show the picture behind the light",
    },
    speed: {
      type: RANGE,
      range: [0, 3],
      step: 0.1,
      default: 1,
      desc: "Speed of the flicker",
      rate: true,
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
