import { RANGE } from "../constants/controlTypes";
import { CALM } from "../utils/paintStrokes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `${CALM}
vec3 shade(vec2 p) {
  float s = u_size;
  // The brush does not keep to the lines.
  vec2 shake = (vec2(fbm(p / (s * 3.0)), fbm(p / (s * 3.0) + 31.0)) - 0.5) * s * 2.2 * u_loose;
  vec3 c = calm(p + shake, s);
  float l = lum(c);
  // Washes lie over each other in steps with soft shoulders.
  float bands = 5.0, at = l * bands + (fbm(p / (s * 6.0) + 9.0) - 0.5) * 0.9;
  float stepped = (floor(at) + smoothstep(0.35, 0.65, fract(at))) / bands;
  c *= mix(1.0, clamp(stepped / max(l, 0.02), 0.6, 1.5), 0.6);
  c = mix(vec3(lum(c)), c, 1.35);
  high = stepped;
  return c;
}`;

const finish = `
vec3 finish(vec2 p) {
  float s = u_size;
  vec3 paper = vec3(0.985, 0.975, 0.95);
  float tooth = 0.6 * noise(p * 0.45) + 0.4 * noise(p * 0.9 + 9.0);
  vec4 own = painted(p);
  vec3 around = vec3(0.0);
  float level = 0.0;
  for (int k = 0; k < 8; k++) {
    float a = float(k) * PI / 4.0;
    vec4 n = painted(p + vec2(cos(a), sin(a)) * s * 0.45);
    around += n.rgb; level += n.a;
  }
  around /= 8.0; level /= 8.0;
  // Paint gathers on the dark side of an edge, right where the wash ended.
  float rim = clamp((lum(around) - lum(own.rgb)) * 5.0 + (level - own.a) * 2.0, 0.0, 1.0);
  float bloom = fbm(p / (s * 11.0) + 3.0) + 0.25 * (fbm(p / (s * 2.0)) - 0.5);
  float ring = smoothstep(0.05, 0.0, abs(bloom - 0.54)) * u_water;
  float thin = mix(1.0, 0.35 + 1.15 * fbm(p / (s * 7.0) + 17.0), u_water);
  vec3 ink = -log(clamp(own.rgb, 0.02, 1.0));
  // The lightest parts are bare paper.
  float bare = smoothstep(0.7, 0.86, lum(own.rgb) + (tooth - 0.5) * 0.12);
  ink *= thin * (1.0 - 0.32 * u_water) * (1.0 - bare) * (1.0 + rim * 1.5 * u_edge) * (1.0 + 0.5 * ring) * (1.0 - 0.3 * u_water * smoothstep(0.56, 0.7, bloom));
  ink *= 1.0 + (0.5 - tooth) * 1.1 * u_grain * smoothstep(0.05, 0.6, ink.r + ink.g + ink.b);
  if (u_margin > 0.0) {
    float m = u_margin * min(u_res.x, u_res.y);
    vec2 d = min(p, u_res - p);
    float side = min(d.x, d.y) - m + (fbm(p / (s * 4.0) + 50.0) - 0.5) * m * 1.4;
    ink *= smoothstep(0.0, 1.5, side) * (1.0 + 0.6 * u_edge * smoothstep(s * 0.7, 0.0, side));
  }
  return paper * (0.97 + 0.045 * tooth) * exp(-ink);
}`;

const filter = shaderFilter({
  name: "Watercolor",
  description: "Washes of thin paint that dry darker at the edge, bloom, and settle in the paper",
  shader,
  finish,
  optionTypes: {
    size: {
      type: RANGE,
      range: [2, 24],
      step: 1,
      default: 8,
      label: "Brush size",
      desc: "Size of the smallest wash in pixels",
    },
    water: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.5,
      desc: "How far the paint is thinned and runs into blooms",
    },
    edge: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.6,
      label: "Dried edges",
      desc: "How dark a wash dries at its edge",
    },
    grain: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.5,
      desc: "How much the pigment settles in the paper",
    },
    loose: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.5,
      desc: "How far the washes stray from the shapes",
    },
    margin: {
      type: RANGE,
      range: [0, 0.15],
      step: 0.01,
      default: 0.04,
      label: "Bare edge",
      desc: "Width of the bare paper around the picture",
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
