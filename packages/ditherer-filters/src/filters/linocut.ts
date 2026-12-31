import { COLOR, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
float tone(vec2 p, float r) {
  float sum = lum(src(p)) * 2.0;
  for (int i = 0; i < 8; i++) { float a = float(i) * PI / 4.0; sum += lum(src(p + r * vec2(cos(a), sin(a)))); }
  return sum / 10.0;
}
vec3 shade(vec2 p) {
  vec3 paper = vec3(0.95, 0.925, 0.87) * (0.96 + 0.06 * fbm(p * 0.6));
  vec3 c = paper;
  // The gouge follows the form, and leaves marks that begin wide and end in a point.
  float e = 6.0;
  vec2 g = vec2(tone(p + vec2(e, 0.0), 4.0) - tone(p - vec2(e, 0.0), 4.0), tone(p + vec2(0.0, e), 4.0) - tone(p - vec2(0.0, e), 4.0));
  float flat_ = smoothstep(0.08, 0.01, length(g));
  vec2 along = normalize(mix(vec2(-g.y, g.x) / max(length(g), 1e-4), vec2(0.8, -0.6), flat_));
  float bend = atan(along.y, along.x);
  bend = floor(bend / (PI / 8.0) + 0.5) * PI / 8.0;
  vec2 q = turn(-bend) * p / u_gouge;
  float lane = floor(q.y), run = q.x * 0.16 + hash(vec2(lane, 3.0)) * 9.0;
  float mark = (1.0 - abs(fract(q.y) - 0.5) * 2.0) * (0.35 + 0.65 * fract(run)) * step(0.12, hash(vec2(lane, floor(run))));
  for (int k = 0; k < 3; k++) {
    float at = k == 0 ? 0.74 : k == 1 ? 0.5 : 0.27;
    at += (u_dark - 0.5) * 0.4;
    vec3 ink = k == 0 ? u_first : k == 1 ? u_second : u_third;
    vec2 off = (hash2(vec2(float(k) + 2.0, 5.0)) - 0.5) * 2.0 * u_shift;
    float l = tone(p + off, 1.6) + (mark - 0.42) * u_carve * 0.24;
    float print = 1.0 - smoothstep(at - 0.012, at + 0.012, l);
    // Ridges the gouge left standing also catch ink.
    float ridge = step(0.965, noise(turn(-bend) * p * vec2(0.05, 0.42) + float(k) * 40.0)) * smoothstep(0.3, 0.05, l - at) * step(at, l);
    print = max(print, ridge * u_carve);
    float dry = smoothstep(0.2, 0.42, fbm(p * 0.8 + float(k) * 13.0) + (1.0 - u_dry) * 0.4);
    c = mix(c, ink * mix(vec3(1.0), c, 0.16), print * mix(1.0, dry, 0.85));
  }
  return c;
}`;

const filter = shaderFilter({
  name: "Linocut",
  description: "Print the picture from carved lino blocks, one for each ink",
  shader,

  optionTypes: {
    first: {
      type: COLOR,
      default: [232, 186, 92],
      label: "Light ink",
      desc: "Ink of the first block",
    },
    second: {
      type: COLOR,
      default: [196, 78, 52],
      label: "Middle ink",
      desc: "Ink of the second block",
    },
    third: { type: COLOR, default: [34, 38, 58], label: "Dark ink", desc: "Ink of the last block" },
    dark: {
      type: RANGE,
      range: [0, 1],
      step: 0.01,
      default: 0.5,
      label: "Ink amount",
      desc: "How much of the picture is inked",
    },
    gouge: {
      type: RANGE,
      range: [2, 16],
      step: 0.5,
      default: 5,
      desc: "Width of the gouge in pixels",
    },
    carve: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.6,
      label: "Carving",
      desc: "How much the carving shows",
    },
    dry: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.45,
      label: "Dry ink",
      desc: "How thin the ink is rolled",
    },
    shift: {
      type: RANGE,
      range: [0, 8],
      step: 0.25,
      default: 1,
      label: "Misregistration",
      desc: "How far the blocks are apart, in pixels",
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
