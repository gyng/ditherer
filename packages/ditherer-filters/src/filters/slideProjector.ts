import { ENUM, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 film(vec3 c) {
  c = pow(c, vec3(2.2));
  float l = lum(c);
  if (u_film < 0.5) { // Kodachrome: deep, warm reds and dark blues
    c = mix(vec3(l), c, 1.35) * vec3(1.08, 0.97, 0.9);
    c.r += 0.05 * smoothstep(0.1, 0.6, c.r - c.b);
    c.b *= 0.92;
  } else if (u_film < 1.5) { // Ektachrome: clean and blue
    c = mix(vec3(l), c, 1.18) * vec3(0.93, 1.0, 1.12);
  } else { // Faded: the cyan dye went first
    c = mix(vec3(l), c, 0.62) * vec3(1.22, 0.9, 0.84) + vec3(0.05, 0.018, 0.02);
  }
  c = max(c, 0.0);
  c = c * c * (3.0 - 2.0 * min(c, 1.0)) * 0.45 + c * 0.62;
  return c;
}
vec3 shade(vec2 p) {
  vec2 n = (p - u_res * 0.5) / min(u_res.x, u_res.y);
  float far = dot(n, n);
  // A slide bows in the heat, so the middle and the edges are not sharp together.
  float blur = u_focus * (0.6 + 9.0 * abs(far - 0.12));
  vec3 c = vec3(0.0), wide = vec3(0.0);
  for (int i = 0; i < 12; i++) {
    float a = float(i) * 2.39996, r = sqrt((float(i) + 0.5) / 12.0);
    c += film(src(p + r * blur * vec2(cos(a), sin(a))));
    wide += film(src(p + r * 26.0 * vec2(cos(a), sin(a))));
  }
  c /= 12.0;
  c += wide / 12.0 * wide / 12.0 * 0.12;
  // Dust and hairs lie on the slide.
  float dirt = 0.0;
  for (int i = 0; i < 2; i++) {
    vec2 q = p / (70.0 + 60.0 * float(i)) + float(i) * 17.0;
    vec2 cell = floor(q), at = 0.2 + 0.6 * hash2(cell), f = fract(q) - at;
    if (hash(cell + 9.0) < u_dust * 0.45) {
      f = turn(hash(cell) * 6.28) * f;
      f.y += (noise(f * 14.0 + cell) - 0.5) * 0.1;
      float isHair = step(0.7, hash(cell + 4.0));
      float d = mix(length(f) - 0.012 - 0.02 * hash(cell + 2.0),
                    max(abs(f.y) - 0.006, abs(f.x) - 0.17), isHair);
      dirt = max(dirt, smoothstep(0.012, 0.0, d));
    }
  }
  c *= 1.0 - 0.75 * dirt;
  c *= mix(1.0, 1.25 * exp(-far * 2.1), u_lamp);
  c *= mix(vec3(1.0), vec3(1.05, 0.98, 0.86), u_lamp);
  c *= 1.0 + 0.03 * u_lamp * (noise(vec2(u_time * 9.0, 3.0)) - 0.5);
  // The mount has rounded corners.
  float small = min(u_res.x, u_res.y), round_ = min(18.0, small * 0.1);
  vec2 q = abs(p - u_res * 0.5) - u_res * 0.5 + min(u_mount, small * 0.15) + round_;
  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - round_;
  if (u_mount > 0.0) c *= smoothstep(2.0, -2.0, d);
  return pow(c, vec3(1.0 / 2.2));
}`;

const filter = shaderFilter({
  name: "Slide Projector",
  description: "A color slide thrown on the wall, with a hot lamp, soft edges and dust",
  shader,
  animated: true,
  optionTypes: {
    film: {
      type: ENUM,
      default: "KODACHROME",
      options: [
        { name: "Kodachrome", value: "KODACHROME", desc: "Deep, warm reds" },
        { name: "Ektachrome", value: "EKTACHROME", desc: "Clean and a little blue" },
        { name: "Faded", value: "FADED", desc: "Decades in the attic, turned red" },
      ],
      desc: "Film of the slide",
    },
    lamp: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.6,
      desc: "Bright middle and dark edges",
    },
    focus: {
      type: RANGE,
      range: [0, 6],
      step: 0.1,
      default: 1.2,
      label: "Out of focus",
      desc: "Blur",
    },
    dust: { type: RANGE, range: [0, 1], step: 0.05, default: 0.3, desc: "Dust and hairs" },
    mount: {
      type: RANGE,
      range: [0, 60],
      step: 1,
      default: 12,
      desc: "Width of the dark frame in pixels",
    },
    speed: {
      type: RANGE,
      range: [0, 3],
      step: 0.1,
      default: 1,
      desc: "Flicker of the lamp",
      rate: true,
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
