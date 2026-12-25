import { ENUM, RANGE } from "../constants/controlTypes";
import { CALM } from "../utils/paintStrokes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `${CALM}
float lit(vec2 p) {
  float l = lum(calm(p, 7.0));
  return u_where < 0.5 ? l - (1.0 - u_amount) : u_amount - l;
}
/** Height of the ornament that is pressed into the gold. */
float ornament(vec2 p) {
  float s = 46.0 * u_size;
  vec2 id = floor(p / s), q = fract(p / s) - 0.5;
  float pick = hash(id + 3.0), r = length(q), d;
  if (pick < 0.4) {
    float a = atan(q.y, q.x) / (2.0 * PI);
    d = abs(fract(r * 6.5 + a * (hash(id) < 0.5 ? 1.0 : -1.0)) - 0.5) * 2.0;
    d = smoothstep(0.35, 0.6, d) * smoothstep(0.48, 0.44, r);
  } else if (pick < 0.65) {
    vec2 k = abs(q);
    d = step(0.5, fract(max(k.x, k.y) * 5.0)) * step(max(k.x, k.y), 0.46);
  } else if (pick < 0.85) {
    vec2 k = (fract(q * 3.0 + 0.5) - 0.5);
    d = smoothstep(0.36, 0.3, length(k)) - smoothstep(0.2, 0.14, length(k));
  } else d = step(0.5, fract(q.x * 6.0)) * step(abs(q.y), 0.44);
  return d;
}
vec3 shade(vec2 p) {
  vec2 torn = (vec2(fbm(p * 0.06), fbm(p * 0.06 + 40.0)) - 0.5) * 14.0;
  float gilt = smoothstep(-0.012, 0.012, lit(p + torn));
  // Below the gold lies paint in flat, deep colors.
  vec3 c = calm(p, 6.0);
  float l = lum(c);
  c = clamp(mix(vec3(l), c, 1.25), 0.0, 1.0) * (0.9 + 0.16 * noise(p * vec2(0.08, 0.5)));
  // Leaves are laid in rows and overlap a little.
  float leaf = 92.0 * u_size;
  vec2 cell = p / leaf; cell.x += 0.5 * mod(floor(cell.y), 2.0);
  vec2 id = floor(cell), f = fract(cell) + (vec2(noise(p * 0.05), noise(p * 0.05 + 12.0)) - 0.5) * 0.05;
  float seam = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)) * leaf;
  float tilt = hash(id + 2.0) - 0.5;
  float crinkle = fbm(p * 0.035 + id * 7.0) + 0.5 * fbm(p * 0.14 + 5.0);
  float e = 1.0, h0 = ornament(p);
  vec2 slope = vec2(ornament(p + vec2(e, 0.0)) - ornament(p - vec2(e, 0.0)), ornament(p + vec2(0.0, e)) - ornament(p - vec2(0.0, e)));
  float shine = 0.42 + 0.35 * (crinkle - 0.7) + 0.22 * tilt + 0.32 * l - dot(slope, vec2(0.6, 0.7)) * 0.45 * u_pattern + (h0 - 0.4) * 0.12 * u_pattern;
  shine += 0.3 * exp(-pow((dot(p / u_res, vec2(0.8, 0.6)) - 0.55) * 4.0, 2.0)) - 0.1;
  vec3 gold = mix(vec3(0.27, 0.15, 0.04), vec3(0.8, 0.56, 0.18), smoothstep(0.05, 0.55, shine));
  gold = mix(gold, vec3(1.0, 0.93, 0.62), smoothstep(0.5, 1.0, shine));
  gold *= 1.0 - 0.25 * smoothstep(1.6, 0.2, seam);
  // Where the leaf cracked or rubbed off, the red clay under it shows.
  float crack = abs(fbm(p * 0.045 + 21.0) - 0.5) * 60.0 + noise(p * 0.3) * 1.5;
  float worn = max(smoothstep(1.4, 0.4, crack), smoothstep(0.66, 0.74, fbm(p * 0.09 + 60.0) + 0.1 * noise(p * 0.7)));
  gold = mix(gold, vec3(0.42, 0.13, 0.08) * (0.8 + 0.4 * noise(p * 0.5)), worn * u_wear);
  float rim = smoothstep(0.05, 0.0, abs(lit(p + torn))) * (1.0 - gilt);
  return mix(c * (1.0 - 0.35 * rim), gold, gilt);
}`;

const filter = shaderFilter({
  name: "Gold Leaf",
  description:
    "Gild the light or the dark parts with leaf, seams, cracks and pressed patterns, as Klimt did",
  shader,
  optionTypes: {
    where: {
      type: ENUM,
      options: [
        { name: "Light parts", value: "LIGHT", desc: "Gild what is bright" },
        { name: "Dark parts", value: "DARK", desc: "Gild what is dark" },
      ],
      default: "LIGHT",
      label: "Gild",
      desc: "What is covered with gold",
    },
    amount: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.5,
      desc: "How much of the picture is gilded",
    },
    pattern: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.6,
      label: "Ornament",
      desc: "How deep spirals, squares and rings are pressed into the gold",
    },
    size: {
      type: RANGE,
      range: [0.4, 3],
      step: 0.1,
      default: 1,
      desc: "Size of the leaves and the ornament",
    },
    wear: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.5,
      desc: "How much red clay shows through cracks",
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
