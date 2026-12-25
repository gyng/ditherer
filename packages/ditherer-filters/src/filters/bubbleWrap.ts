import { RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 shade(vec2 p) {
  vec2 grid = vec2(u_size, u_size * 0.866);
  vec2 base = floor(p / grid), center = vec2(0.0), id = vec2(0.0);
  float best = 1e5;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 cell = base + vec2(x, y);
    vec2 m = (cell + vec2(0.5 + mod(cell.y, 2.0) * 0.5, 0.5)) * grid;
    float d = length(p - m);
    if (d < best) { best = d; center = m; id = cell; }
  }
  vec2 q = (p - center) / (u_size * 0.45);
  float r = length(q);
  vec3 flat_ = src(p) * 0.93 + 0.04;
  flat_ += 0.05 * (noise(p * 0.06) - 0.3);
  if (r > 1.0) return flat_ * (0.86 + 0.14 * smoothstep(1.0, 1.12, r));
  float up = sqrt(max(1.0 - r * r, 0.0));
  if (hash(id + 6.0) < u_popped) {
    float crease = fbm(p / u_size * 5.0 + id * 9.0);
    float fold = pow(1.0 - abs(crease * 2.0 - 1.0), 7.0);
    vec3 c = src(p + (crease - 0.5) * u_size * 0.12);
    return c * (0.88 + 0.12 * up) + fold * 0.3 * u_shine;
  }
  vec3 c = src(center + (p - center) * (1.0 - u_bend * up * 0.75));
  float edge = pow(r, 5.0);
  c *= 1.0 - 0.45 * edge * (0.55 + 0.45 * dot(q, vec2(0.6, 0.8)));
  float window_ = 1.0 - smoothstep(0.2, 0.34, length((q - vec2(-0.38, -0.42)) * vec2(1.0, 1.5)));
  float bounce = (1.0 - smoothstep(0.0, 0.12, abs(r - 0.8))) * smoothstep(0.5, 1.0, dot(q / max(r, 0.01), vec2(0.6, 0.8)));
  return c + u_shine * (window_ * 0.75 + bounce * 0.4) + 0.04 * up;
}`;

const filter = shaderFilter({
  name: "Bubble Wrap",
  description: "Put the picture under a sheet of bubble wrap",
  shader,
  optionTypes: {
    size: {
      type: RANGE,
      range: [10, 80],
      step: 1,
      default: 28,
      desc: "Width of a bubble in pixels",
    },
    bend: {
      type: RANGE,
      range: [0, 1.5],
      step: 0.05,
      default: 0.7,
      desc: "How strongly the bubbles bend the picture",
    },
    shine: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.6,
      desc: "Strength of the reflections",
    },
    popped: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.12,
      desc: "Share of the bubbles that are popped",
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
