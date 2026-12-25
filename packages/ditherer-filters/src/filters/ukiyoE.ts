import { RANGE } from "../constants/controlTypes";
import { CALM } from "../utils/paintStrokes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `${CALM}
float key_(vec2 p, float r) {
  // The difference of a narrow and a wide average finds the lines, light or dark.
  float small = 0.0, wide = 0.0;
  for (int k = 0; k < 8; k++) {
    float a = float(k) * PI / 4.0 + 0.3;
    vec2 d = vec2(cos(a), sin(a));
    small += lum(src(p + d * r * 0.6)); wide += lum(src(p + d * r * 2.2));
  }
  return (wide - small) / 8.0;
}
vec3 inkOf(vec3 c) {
  float l = lum(c);
  vec3 d = c - l;
  float strong = length(d);
  vec3 best = mix(vec3(0.08, 0.17, 0.33), vec3(0.95, 0.9, 0.78), smoothstep(0.06, 0.62, l));
  // The pigments of the time: indigo, red ocher, yellow, and green mixed from them.
  vec3 hue = d / max(strong, 0.001);
  float blue = max(dot(hue, normalize(vec3(-0.45, -0.1, 0.85))), 0.0);
  float red = max(dot(hue, normalize(vec3(0.85, -0.35, -0.4))), 0.0);
  float yellow = max(dot(hue, normalize(vec3(0.4, 0.3, -0.9))), 0.0);
  float green = max(dot(hue, normalize(vec3(-0.45, 0.6, -0.4))), 0.0);
  vec4 w = pow(vec4(blue, red, yellow, green), vec4(4.0));
  vec3 pigment = (w.x * vec3(0.16, 0.34, 0.52) + w.y * vec3(0.76, 0.28, 0.2) + w.z * vec3(0.87, 0.67, 0.29) + w.w * vec3(0.34, 0.47, 0.32)) / (w.x + w.y + w.z + w.w + 0.001);
  pigment = l < 0.3 ? mix(vec3(0.07, 0.15, 0.3), pigment, smoothstep(0.02, 0.26, l)) : mix(pigment, vec3(0.95, 0.9, 0.78), min((l - 0.3) * 1.35, 1.0));
  return mix(best, pigment, smoothstep(0.04, 0.2, strong));
}
vec3 shade(vec2 p) {
  float s = u_size;
  vec3 c = calm(p, s);
  float l = lum(c), at = l * u_blocks;
  float stepped = (floor(at) + smoothstep(0.4, 0.6, fract(at)) + 0.12) / u_blocks;
  c = inkOf(clamp(c * clamp(stepped / max(l, 0.03), 0.5, 1.8), 0.0, 1.0));
  // The printer wipes the block so that the color fades down from the top.
  float sky = smoothstep(0.24, 0.0, p.y / u_res.y + (noise(vec2(p.x * 0.01, 3.0)) - 0.5) * 0.02);
  c = mix(c, c * vec3(0.2, 0.34, 0.52), sky * u_sky);
  vec2 g = vec2(p.x * 0.006, p.y * 0.09);
  float knots = fbm(g + 4.0);
  float grain = noise(vec2(p.x * 0.012, p.y * 0.5 + knots * 26.0)) * 0.6 + noise(vec2(p.x * 0.03, p.y * 1.1)) * 0.4;
  vec3 paper = vec3(0.95, 0.9, 0.78);
  float thin = u_grain * (0.55 * smoothstep(0.45, 0.8, grain) + 0.15);
  c = mix(c, paper, thin * 0.42);
  float line = smoothstep(0.03, 0.062, key_(p + (vec2(noise(p * 0.08), noise(p * 0.08 + 9.0)) - 0.5) * 1.5, u_line)) * step(0.01, u_line);
  c = mix(c, vec3(0.07, 0.11, 0.23), line * 0.94);
  return c * (0.965 + 0.05 * noise(p * vec2(0.5, 0.12)));
}`;

const filter = shaderFilter({
  name: "Ukiyo-e",
  description:
    "A Japanese woodblock print: flat faded colors, a fine key line, wood grain and a graded sky",
  shader,
  optionTypes: {
    size: {
      type: RANGE,
      range: [2, 24],
      step: 1,
      default: 9,
      label: "Simplify",
      desc: "Size of the smallest area of color in pixels",
    },
    blocks: {
      type: RANGE,
      range: [2, 8],
      step: 1,
      default: 4,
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
      default: 0.45,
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
