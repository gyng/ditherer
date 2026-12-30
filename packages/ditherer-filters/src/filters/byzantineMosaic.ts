import { COLOR, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 shade(vec2 p) {
  float s = max(3.0, u_size);
  vec2 base = floor(p / s), at = p, id = base, from = vec2(0.0);
  float first = 1e5, second = 1e5;
  // Rows of stones follow the shapes. A stone is square in its own direction.
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    vec2 cell = base + vec2(x, y);
    vec2 middle = (cell + 0.5 + (hash2(cell + u_seed) - 0.5) * 0.34) * s;
    vec2 d = turn(-heading(clamp(middle, vec2(4.5), u_res - 4.5))) * (p - middle);
    float far = max(abs(d.x), abs(d.y));
    if (far < first) { second = first; first = far; at = middle; id = cell; from = p - middle; }
    else second = min(second, far);
  }
  vec3 c = area(clamp(at, vec2(s * 0.4 + 0.3), u_res - s * 0.4 - 0.3), s * 0.8);
  float l = lum(c);
  // No two stones are alike.
  c = mix(vec3(l), c, 1.1);
  c *= 0.86 + 0.28 * hash(id + 2.0);
  // What is pale and plain becomes gold leaf under glass.
  float most = max(c.r, max(c.g, c.b)), least = min(c.r, min(c.g, c.b));
  float plain = 1.0 - (most - least) / max(most, 0.05);
  float gilt = smoothstep(0.25, 0.95, l) * mix(0.55, 1.0, plain) + (hash(id + 6.0) - 0.5) * 0.12;
  float gold = u_gold <= 0.0 ? 0.0 : smoothstep(-0.05, 0.05, gilt - 1.0 + u_gold);
  vec2 tilt = (hash2(id + 4.0) - 0.5) * 2.0 * u_tilt;
  float flash = pow(max(0.0, 1.0 - length(tilt - vec2(-0.35, -0.4)) * 1.1), 3.0);
  vec3 leaf = mix(vec3(0.50, 0.33, 0.10), vec3(0.96, 0.77, 0.34), 0.45 + 0.35 * l + 0.35 * tilt.y) + flash * vec3(0.75, 0.65, 0.40);
  c = mix(c * (1.0 + 0.3 * tilt.x) + flash * 0.18, leaf, gold);
  // Each stone is a little rounded, and stands in the mortar.
  float edge = (second - first) * 0.5;
  float joint = max(0.4, s * u_joint * 0.5);
  float bevel = clamp((edge - joint) / (s * 0.16), 0.0, 1.0);
  c *= 0.78 + 0.22 * bevel + 0.10 * (1.0 - bevel) * dot(from, vec2(-0.7, -0.7)) / s;
  vec3 mortar = u_mortar * (0.8 + 0.3 * noise(p * 0.6));
  return mix(mortar, c, clamp(edge - joint + 0.5, 0.0, 1.0));
}`;

const filter = shaderFilter({
  name: "Byzantine Mosaic",
  description: "Lay the picture in glass and gold, in rows of tilted stones that follow the shapes",
  shader,
  flow: true,
  optionTypes: {
    size: { type: RANGE, range: [4, 40], step: 1, default: 10, desc: "Size of a stone in pixels" },
    joint: {
      type: RANGE,
      range: [0, 0.5],
      step: 0.02,
      default: 0.16,
      desc: "Width of the mortar, as a share of a stone",
    },
    gold: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.5,
      desc: "How much of what is pale turns to gold leaf",
    },
    tilt: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.6,
      desc: "How unevenly the stones are set, so that some catch the light",
    },
    seed: { type: RANGE, range: [0, 99], step: 1, default: 8, desc: "Another way to lay them" },
    mortar: { type: COLOR, default: [92, 82, 70], desc: "Color of the mortar" },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
