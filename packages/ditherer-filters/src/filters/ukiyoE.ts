import { RANGE } from "../constants/controlTypes";
import { CALM, INK_LINES } from "../utils/paintStrokes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `${CALM}
/** Each block prints one pigment, flat. These are the ones of Hokusai's and Hiroshige's time. */
const vec3 INKS[12] = vec3[12](
  vec3(0.945, 0.895, 0.77), vec3(0.075, 0.15, 0.3), vec3(0.16, 0.33, 0.53), vec3(0.47, 0.63, 0.7),
  vec3(0.75, 0.83, 0.79), vec3(0.76, 0.25, 0.17), vec3(0.9, 0.56, 0.42), vec3(0.88, 0.68, 0.32),
  vec3(0.27, 0.41, 0.3), vec3(0.6, 0.68, 0.42), vec3(0.45, 0.27, 0.2), vec3(0.86, 0.8, 0.68));
vec3 shade(vec2 p) {
  float s = u_size;
  // Carved curves are smooth.
  vec2 shake = (vec2(noise(p / (s * 2.2)), noise(p / (s * 2.2) + 31.0)) - 0.5) * s * 0.7;
  vec3 c = calm(p + shake - s * 0.175, s) * 0.5 + calm(p + shake + s * 0.175, s * 0.8) * 0.5;
  float l = lum(c);
  // Clear tones: paper for the light and dark blue for the shade.
  float lit = floor(clamp(l * 1.12, 0.0, 0.999) * u_blocks + 0.5) / u_blocks;
  vec3 want = clamp(vec3(lit) + (c - l) * 1.35, 0.0, 1.0);
  vec3 best = INKS[0];
  float least = 1e9;
  for (int i = 0; i < 12; i++) {
    vec3 d = want - INKS[i];
    float light = lum(d);
    vec3 tint = d - light;
    float far = light * light * 1.6 + dot(tint, tint) * 1.5;
    if (far < least) { least = far; best = INKS[i]; }
  }
  high = l;
  return best;
}`;

const finish = `${INK_LINES}
vec3 finish(vec2 p) {
  vec3 paper = vec3(0.945, 0.895, 0.77);
  // Each color comes from its own block, which never lies quite the same.
  vec3 c = vec3(0.0);
  for (int i = 0; i < 5; i++) c += painted(p + vec2(0.7, -0.4) + (i == 0 ? vec2(0.0) : vec2(cos(float(i) * 1.5708), sin(float(i) * 1.5708)) * 0.6)).rgb * 0.2;
  // The printer wipes the block, so that a dark band fades down from the top.
  float wave = (noise(vec2(p.x / u_res.x * 3.0, 3.0)) - 0.5) * 0.03;
  float top = smoothstep(0.26, 0.0, p.y / u_res.y + wave);
  float open = smoothstep(0.35, 0.75, lum(c));
  c = mix(c, vec3(0.1, 0.24, 0.45), top * top * u_sky * (0.35 + 0.6 * open));
  // Wood grain shows where the ink lies thin.
  vec2 g = vec2(p.x * 0.005, p.y * 0.045);
  float rings = fbm(g + 4.0) * 9.0 + p.y * 0.12;
  float grain = smoothstep(0.25, 0.95, abs(fract(rings) * 2.0 - 1.0)) * 0.6 + noise(vec2(p.x * 0.02, p.y * 0.9)) * 0.4;
  float baren = fbm(p / 60.0 + 12.0);
  float filled = smoothstep(0.02, 0.25, distance(c, paper));
  c = mix(c, paper, filled * u_grain * (0.3 * grain + 0.25 * smoothstep(0.45, 0.75, baren)));
  // The key block: lines that swell and taper like those of a brush.
  if (u_line > 0.01) {
    float swell = noise(p / 34.0 + 5.0);
    vec2 loose = (vec2(noise(p / 15.0), noise(p / 15.0 + 9.0)) - 0.5) * 1.2;
    float edge = inkLine(p + loose, u_line * mix(0.4, 1.15, swell), 3.0);
    float line = smoothstep(0.05, 0.085, edge);
    c = mix(c, vec3(0.06, 0.09, 0.17), line * (0.96 - 0.12 * u_grain * grain));
  }
  // The paper is pressed into the block and keeps its fibers.
  return c * (0.955 + 0.05 * noise(p * vec2(0.6, 0.15)) + 0.035 * noise(p * 0.9));
}`;

const filter = shaderFilter({
  name: "Ukiyo-e",
  description:
    "A Japanese woodblock print: flat old pigments, a brushed key line, wood grain and a graded sky",
  shader,
  flow: true,
  finish,
  optionTypes: {
    size: {
      type: RANGE,
      range: [2, 24],
      step: 1,
      default: 8,
      label: "Simplify",
      desc: "Size of the smallest area of color in pixels",
    },
    blocks: {
      type: RANGE,
      range: [2, 8],
      step: 1,
      default: 5,
      label: "Tones",
      desc: "Steps of light and dark",
    },
    line: {
      type: RANGE,
      range: [0, 4],
      step: 0.25,
      default: 1.25,
      label: "Key line",
      desc: "Width of the dark lines in pixels",
    },
    sky: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.6,
      label: "Graded sky",
      desc: "How dark the color fades in from the top",
    },
    grain: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.5,
      label: "Wood grain",
      desc: "How much the grain of the block shows",
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
