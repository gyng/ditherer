import { ENUM, RANGE } from "../constants/controlTypes";
import { CALM } from "../utils/paintStrokes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `${CALM}
float lit(vec2 p) {
  float l = lum(calm(p, 7.0));
  return u_where < 0.5 ? l - (1.0 - u_amount) : u_amount - l;
}
/** The ornament on the gold. Alpha tells where it covers it. */
vec4 ornament(vec2 p, float l) {
  float s = u_size;
  vec4 c = vec4(0.0);
  float field = fbm(p / (230.0 * s) + 11.0) + (0.5 - l) * 0.35;
  if (field > 0.5) {
    // Upright blocks of black, white and silver in uneven rows.
    float column = floor(p.x / (17.0 * s)), up = hash(vec2(column, 2.0)) * 40.0 * s;
    float tall = (20.0 + 26.0 * hash(vec2(column, 5.0))) * s;
    vec2 id = vec2(column, floor((p.y + up) / tall));
    vec2 q = vec2(fract(p.x / (17.0 * s)) * 17.0 * s, fract((p.y + up) / tall) * tall);
    float pick = hash(id + 7.0);
    vec2 low = vec2(1.5 + 3.0 * hash(id + 1.0), 1.5 + 5.0 * hash(id + 2.0)) * s, top = vec2(17.0 * s, tall) - low.yx * vec2(0.5, 1.0);
    vec2 off = max(low - q, q - top);
    vec3 tint = pick < 0.24 ? vec3(0.09, 0.08, 0.08) : pick < 0.34 ? vec3(0.9, 0.88, 0.8) : vec3(0.6, 0.59, 0.55);
    c = vec4(tint, step(pick, 0.42) * inside(max(off.x, off.y)));
    // Some are only an outline.
    if (hash(id + 9.0) < 0.3) c.a *= inside(-max(off.x, off.y) - 2.2 * s);
  } else {
    float w = 44.0 * s;
    vec2 id = floor(p / w), q = p - (id + 0.5 + (hash2(id + 4.0) - 0.5) * 0.3) * w;
    float r = length(q), big = w * (0.24 + 0.16 * hash(id + 6.0)), pick = hash(id + 8.0);
    float a = atan(q.y, q.x) / (2.0 * PI);
    if (pick < 0.6) {
      float wind = abs(fract(r / (5.2 * s) + a * (pick < 0.3 ? 1.0 : -1.0)) - 0.5) * 5.2 * s;
      c = vec4(0.45, 0.27, 0.06, inside(wind - 0.75 * s) * inside(r - big * 1.25) * 0.75);
    } else {
      vec3 heart = pick < 0.7 ? vec3(0.78, 0.2, 0.12) : pick < 0.8 ? vec3(0.17, 0.25, 0.62) : pick < 0.9 ? vec3(0.5, 0.33, 0.6) : vec3(0.93, 0.9, 0.82);
      float small = big * 0.62;
      c = vec4(0.4, 0.24, 0.06, inside(abs(r - small * 1.35) - 0.7 * s) * 0.8);
      c = mix(c, vec4(heart, 1.0), inside(r - small));
      c = mix(c, vec4(0.95, 0.86, 0.55, 1.0), inside(r - small * 0.45));
      c = mix(c, vec4(heart * 0.5, 1.0), inside(r - small * 0.2));
    }
  }
  return c;
}
vec3 shade(vec2 p) {
  vec2 torn = (vec2(fbm(p * 0.05), fbm(p * 0.05 + 40.0)) - 0.5) * 8.0;
  // At the full amount nothing stays bare, not even pure black or white.
  float at = u_amount > 0.999 ? 1.0 : lit(p + torn), gilt = smoothstep(-0.012, 0.012, at) * step(0.001, u_amount);
  vec3 c = calm(p, 6.0);
  float l = lum(c);
  // The rest is painted thinly, in soft colors.
  c = clamp(mix(vec3(l), c, 1.05), 0.0, 1.0) * (0.92 + 0.14 * noise(p * vec2(0.3, 0.12)));
  float leaf = 74.0 * u_size;
  vec2 cell = p / leaf; cell.x += 0.5 * mod(floor(cell.y), 2.0);
  vec2 id = floor(cell), f = fract(cell);
  float seam = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)) * leaf;
  float cloudy = fbm(p * 0.02 + 3.0) * 0.6 + fbm(p * 0.09 + id * 7.0) * 0.4;
  float shine = 0.3 + 0.5 * (cloudy - 0.35) + 0.1 * (hash(id + 2.0) - 0.5) + 0.34 * l;
  vec3 gold = mix(vec3(0.31, 0.21, 0.07), vec3(0.83, 0.64, 0.22), smoothstep(0.1, 0.6, shine));
  gold = mix(gold, vec3(0.98, 0.88, 0.5), smoothstep(0.55, 0.95, shine));
  gold *= 1.0 - 0.13 * smoothstep(1.4, 0.2, seam);
  // Gold dust.
  vec2 grit = floor(p / 2.5);
  gold += (step(0.985, hash(grit)) * 0.28 - step(hash(grit + 5.0), 0.02) * 0.12) * vec3(1.0, 0.9, 0.55);
  vec4 set_ = ornament(p, l);
  gold = mix(gold, set_.rgb * (0.85 + 0.3 * cloudy) , set_.a * u_pattern * smoothstep(0.012, 0.03, at));
  float crack = abs(fbm(p * 0.045 + 21.0) - 0.5) * 60.0 + noise(p * 0.3) * 1.5;
  float worn = max(smoothstep(1.2, 0.4, crack) * 0.7, smoothstep(0.68, 0.75, fbm(p * 0.09 + 60.0) + 0.1 * noise(p * 0.7)));
  gold = mix(gold, vec3(0.42, 0.15, 0.09) * (0.8 + 0.4 * noise(p * 0.5)), worn * u_wear);
  float rim = smoothstep(0.03, 0.0, abs(at));
  return mix(c, gold, gilt) * (1.0 - 0.3 * rim * step(0.001, u_amount));
}`;

const filter = shaderFilter({
  name: "Gold Leaf",
  description:
    "Gild the light or the dark parts and set them with spirals, blocks and colored rings, as Klimt did",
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
      default: 0.85,
      label: "Ornament",
      desc: "How strongly spirals, blocks and rings are set into the gold",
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
      default: 0.25,
      desc: "How much red clay shows where the gold cracked",
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
