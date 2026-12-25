import { RANGE } from "../constants/controlTypes";
import { CALM } from "../utils/paintStrokes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `${CALM}
float web(vec2 p) {
  vec2 q = p + (vec2(fbm(p * 1.7), fbm(p * 1.7 + 20.0)) - 0.5) * 0.7, id = floor(q);
  float a = 9.0, b = 9.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 i = id + vec2(x, y);
    float d = length(q - i - hash2(i + 3.0));
    if (d < a) { b = a; a = d; } else b = min(b, d);
  }
  return b - a;
}
float lost(vec2 p) {
  float w = fbm(p / (90.0 * u_size)) * 0.72 + fbm(p / (26.0 * u_size) + 8.0) * 0.28;
  return w - (0.78 - 0.36 * u_flaking);
}
vec3 shade(vec2 p) {
  float s = u_size;
  float rough = 0.5 * noise(p * 0.35) + 0.3 * noise(p * 0.8 + 4.0) + 0.2 * fbm(p * 0.02);
  vec3 plaster = mix(vec3(0.82, 0.76, 0.65), vec3(0.93, 0.89, 0.8), fbm(p * 0.012 + 3.0)) * (0.9 + 0.17 * rough);
  vec3 c = calm(p, 5.0);
  float l = lum(c);
  // Lime takes the strength out of every pigment.
  c = mix(vec3(l), c, 1.0 - 0.45 * u_fading);
  c = mix(c, vec3(0.86, 0.8, 0.69) * (0.42 + 0.68 * l) * vec3(1.03, 0.98, 0.9), 0.5 * u_fading);
  c = c * (1.0 - 0.12 * u_fading) + 0.1 * u_fading;
  float worn = smoothstep(0.42, 0.75, fbm(p * vec2(0.02, 0.03) + 14.0) * 0.6 + rough * 0.45);
  c = mix(c, plaster, worn * 0.5 * u_fading);
  c *= 0.9 + 0.18 * rough;
  float fine = web(p / (34.0 * s)), wide = web(p / (150.0 * s) + 7.0);
  float some = smoothstep(0.35, 0.6, fbm(p / (120.0 * s) + 30.0));
  float crack = max(smoothstep(0.045, 0.01, fine) * 0.55 * some, smoothstep(0.02, 0.004, wide)) * u_cracks;
  float gone = lost(p), e = 2.0;
  vec2 slope = vec2(lost(p + vec2(e, 0.0)) - lost(p - vec2(e, 0.0)), lost(p + vec2(0.0, e)) - lost(p - vec2(0.0, e)));
  float hole = u_flaking > 0.0 ? smoothstep(-0.002, 0.004, gone) : 0.0;
  // The coat has a thickness: its upper left edge casts a shadow into the hole.
  float edge = exp(-abs(gone) * 60.0) * (u_flaking > 0.0 ? 1.0 : 0.0);
  float slant = dot(normalize(slope + 1e-6), vec2(0.6, 0.8));
  vec3 bare = plaster * vec3(0.86, 0.82, 0.76) * (0.86 + 0.24 * noise(p * 0.9 + 2.0));
  c = mix(c, bare, hole);
  c *= 1.0 - edge * hole * 0.55 * max(slant, 0.0);
  c += edge * (0.1 * hole * max(-slant, 0.0) + 0.05 * (1.0 - hole));
  return c * (1.0 - 0.62 * crack);
}`;

const filter = shaderFilter({
  name: "Fresco",
  description:
    "An old wall painting: faded earth colors on cracked plaster that flakes off in places",
  shader,
  optionTypes: {
    fading: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.6,
      desc: "How pale the colors have become",
    },
    cracks: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.6,
      desc: "How dark the cracks in the plaster are",
    },
    flaking: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.35,
      desc: "How much of the painting has come off",
    },
    size: {
      type: RANGE,
      range: [0.4, 3],
      step: 0.1,
      default: 1,
      desc: "Size of the cracks and the bare places",
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
