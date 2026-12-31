import { COLOR, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
float line(float at, float dark) {
  float d = abs(fract(at / u_spacing) - 0.5) * u_spacing;
  return inside(d - 0.15 - dark * u_spacing * 0.42);
}
vec3 shade(vec2 p) {
  float dark = 1.0 - lum(area(p, u_spacing));
  vec2 q = p - u_res * 0.5;
  float a = atan(q.y, q.x), r = length(q);
  float swing = u_amplitude * smoothstep(0.0, u_amplitude * 4.0 + 1.0, r);
  float rosette = line(r + swing * sin(a * u_waves), dark * dark);
  float other = line(r + swing * sin(a * u_waves + PI) + u_spacing * 0.5, dark * dark * 0.7);
  float wave = line(p.y + u_amplitude * sin(p.x / u_res.x * u_waves * PI), max(dark - 0.45, 0.0));
  vec3 c = u_paper * (0.97 + 0.05 * noise(p * 0.7));
  c = mix(c, c * u_second, other * 0.75);
  c = mix(c, u_ink, rosette * 0.9);
  return mix(c, u_ink, wave);
}`;

const filter = shaderFilter({
  name: "Guilloché",
  description: "Engrave the picture with the woven curves of a banknote",
  shader,
  optionTypes: {
    spacing: {
      type: RANGE,
      range: [3, 16],
      step: 0.5,
      default: 5,
      desc: "Space between lines in pixels",
    },
    waves: {
      type: RANGE,
      range: [2, 40],
      step: 1,
      default: 14,
      desc: "Number of petals in the rosettes",
    },
    amplitude: {
      type: RANGE,
      range: [0, 40],
      step: 1,
      default: 14,
      desc: "How far the lines swing",
    },
    ink: { type: COLOR, label: "Line color", default: [28, 74, 62], desc: "Color of the lines" },
    second: {
      type: COLOR,
      default: [150, 60, 50],
      label: "Second ink",
      desc: "Color of the crossing lines",
    },
    paper: { type: COLOR, default: [240, 236, 218], desc: "Color of the paper" },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
