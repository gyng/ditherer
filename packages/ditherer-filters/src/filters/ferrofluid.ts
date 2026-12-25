import { COLOR, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
/** Height of the liquid and its slope. */
vec3 liquid(vec2 p) {
  vec2 q = p / u_size;
  q = vec2(q.x, q.y * 1.1547);
  float row0 = floor(q.y), height = 0.0;
  vec2 slope = vec2(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    float row = row0 + float(y), shift = 0.5 * mod(row, 2.0);
    float col = floor(q.x - shift) + float(x);
    vec2 cell = vec2(col, row);
    vec2 at = (vec2(col + 0.5 + shift, (row + 0.5) / 1.1547)) * u_size;
    at += 0.05 * u_size * vec2(sin(u_time * 1.3 + hash(cell) * 40.0), cos(u_time * 1.1 + hash(cell + 9.0) * 40.0));
    float dark = 1.0 - lum(area(at, u_size));
    float pull = smoothstep(1.02 - u_amount, 1.5 - u_amount, dark) * (0.92 + 0.08 * sin(u_time * 2.0 + hash(cell) * 30.0));
    if (pull <= 0.0) continue;
    vec2 d = (p - at) / u_size;
    float r = length(d), wide = 0.2 + 0.36 * pull;
    float foot = max(0.0, 1.0 - r / (wide * 1.7));
    float tip = foot * foot * (0.55 + 0.45 * foot) * pull;
    height += tip;
    slope -= normalize(d + 1e-5) * foot * (1.4 + 1.0 * foot) * pull / (wide * 1.7);
  }
  return vec3(height, slope);
}
vec3 shade(vec2 p) {
  vec3 h = liquid(p);
  vec3 plate = u_plate * (0.96 + 0.05 * noise(vec2(p.x * 0.02, p.y * 0.9)));
  float shadow = liquid(p - vec2(0.18, 0.24) * u_size).x;
  plate *= 1.0 - 0.5 * smoothstep(0.02, 0.3, shadow);
  vec3 n = normalize(vec3(-h.yz * 0.5, 1.0));
  vec3 r = reflect(vec3(0.0, 0.0, -1.0), n);
  // Two soft boxes and a horizon are what the liquid mirrors.
  float key = smoothstep(0.42, 0.2, length(r.xy - vec2(-0.5, -0.6)));
  float fill = smoothstep(0.28, 0.12, abs(r.x - 0.72)) * smoothstep(0.8, 0.3, abs(r.y - 0.1));
  float rim = pow(1.0 - n.z, 2.0);
  vec3 c = vec3(0.012, 0.012, 0.016) + key * vec3(1.0, 0.99, 0.96) + fill * vec3(0.18, 0.24, 0.34) + rim * vec3(0.1, 0.11, 0.14);
  c += u_tint * 0.5 * src(p) * rim;
  return mix(plate, c, smoothstep(0.012, 0.05, h.x));
}`;

const filter = shaderFilter({
  name: "Ferrofluid",
  description: "Magnetic liquid that rises in glossy spikes where the picture is dark",
  shader,
  animated: true,
  optionTypes: {
    size: {
      type: RANGE,
      range: [5, 60],
      step: 1,
      default: 14,
      desc: "Distance between the spikes in pixels",
    },
    amount: {
      type: RANGE,
      range: [0, 1],
      step: 0.01,
      default: 0.72,
      desc: "How strong the magnet is",
    },
    plate: { type: COLOR, default: [226, 226, 222], desc: "Color of what it lies on" },
    tint: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.3,
      label: "Color",
      desc: "Reflect the colors of the picture",
    },
    speed: {
      type: RANGE,
      range: [0, 3],
      step: 0.1,
      default: 1,
      desc: "How fast the spikes tremble",
      rate: true,
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
