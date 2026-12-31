import { RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 shade(vec2 p) {
  vec2 size = u_res / vec2(u_across, u_down);
  vec2 q = p / size, cell = floor(q), f = fract(q);
  // Folds go up and down in turn, so each part of the sheet leans another way.
  vec2 up = mod(cell, 2.0) * 2.0 - 1.0;
  vec2 lean = (f - 0.5) * 2.0;
  vec3 c = src(p + lean * up * u_depth * 3.0 * (1.0 - abs(lean)));
  float light = 1.0 + u_depth * 0.2 * (up.x * (0.6 + 0.4 * lean.x) + 0.7 * up.y * (0.6 + 0.4 * lean.y));
  light += u_depth * 0.05 * (fbm(p * 0.012 + 3.0) - 0.5) * 4.0;
  vec2 near = min(f, 1.0 - f) * size;
  vec2 line = floor(q + 0.5);
  bvec2 inner = bvec2(line.x > 0.0 && line.x < u_across, line.y > 0.0 && line.y < u_down);
  float wear = 0.0, ridge = 0.0;
  for (int k = 0; k < 2; k++) {
    if (!(k == 0 ? inner.x : inner.y)) continue;
    float along = k == 0 ? p.y : p.x, seed = (k == 0 ? line.x : line.y + 40.0) * 13.0;
    float d = (k == 0 ? f.x < 0.5 ? near.x : -near.x : f.y < 0.5 ? near.y : -near.y) + (noise(vec2(along * 0.08, seed)) - 0.5) * 2.5;
    float worn = u_wear * (0.5 + 1.1 * fbm(vec2(along * 0.03, seed)));
    // Ink comes off along the fold, most of all where two of them cross.
    float cross_ = exp(-(k == 0 ? near.y : near.x) / 14.0) * float(k == 0 ? inner.y : inner.x);
    float width = 0.4 + 3.2 * worn * worn + 5.0 * u_wear * cross_ * noise(p * 0.2);
    wear = max(wear, smoothstep(width, width * 0.3, abs(d) + 1.6 * (noise(p * 0.5) - 0.3)) * step(0.01, u_wear));
    ridge += (d > 0.0 ? 1.0 : -1.0) * exp(-abs(d) / 5.0) * (k == 0 ? up.x : up.y) * 0.5;
  }
  light += ridge * 0.22 * u_depth;
  // The rim is scuffed.
  float rim = min(min(p.x, u_res.x - p.x), min(p.y, u_res.y - p.y));
  wear = max(wear, u_wear * smoothstep(7.0 * noise(p * 0.07), 0.0, rim));
  float scuff = smoothstep(0.8, 0.88, fbm(p * vec2(0.05, 0.4) + 5.0)) * u_wear * 0.5;
  c = mix(c, c * vec3(1.0, 0.955, 0.84) + vec3(0.04, 0.03, 0.0), u_age);
  c = mix(c, vec3(0.93, 0.91, 0.86), clamp(max(wear, scuff), 0.0, 1.0));
  return c * light;
}`;

const filter = shaderFilter({
  name: "Folded Poster",
  description:
    "A poster that was folded and kept in a pocket: creases, worn corners and uneven light",
  shader,

  optionTypes: {
    across: {
      type: RANGE,
      range: [1, 8],
      step: 1,
      default: 4,
      label: "Columns",
      desc: "Parts from left to right",
    },
    down: {
      type: RANGE,
      range: [1, 8],
      step: 1,
      default: 3,
      label: "Rows",
      desc: "Parts from top to bottom",
    },
    depth: {
      type: RANGE,
      range: [0, 2],
      step: 0.05,
      default: 1,
      desc: "How much the folds stand up",
    },
    wear: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.5,
      desc: "How much ink has come off",
    },
    age: { type: RANGE, range: [0, 1], step: 0.05, default: 0.4, desc: "How yellow the paper is" },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
