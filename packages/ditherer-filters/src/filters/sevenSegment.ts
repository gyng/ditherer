import { BOOL, COLOR, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
float bar(vec2 q, vec2 a, vec2 b) {
  vec2 pa = q - a, ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
}
vec3 shade(vec2 p) {
  vec2 box = vec2(u_size, u_size * 1.65);
  float row = floor(p.y / box.y);
  float x = p.x + (p.y - (row + 0.5) * box.y) * u_slant;
  vec2 cell = vec2(floor(x / box.x), row);
  vec2 q = (vec2(x, p.y) / box - cell - 0.5) * vec2(1.0, 1.65);
  vec3 c = area((cell + 0.5) * box, box.y);
  // Segments a to g, in digits from few to many: none, 1, 7, 4, 2, 5, 0, 6, 8.
  int digits[9] = int[9](0, 6, 7, 102, 91, 109, 63, 125, 127);
  float light = smoothstep(0.03, 0.8, lum(c));
  int on = digits[int(clamp(sqrt(light) * 9.0, 0.0, 8.0))];
  float w = 0.28, h = 0.58, lit = 0.0, off = 0.0, glow = 0.0;
  vec2 k[6] = vec2[6](vec2(-w, -h), vec2(w, -h), vec2(w, 0.0), vec2(w, h), vec2(-w, h), vec2(-w, 0.0));
  for (int i = 0; i < 7; i++) {
    vec2 a = i == 6 ? k[5] : k[i], b = i == 6 ? k[2] : k[(i + 1) % 6];
    vec2 inset = normalize(b - a) * 0.085;
    float d = bar(q, a + inset, b - inset) - 0.062;
    float body = inside(d * u_size);
    if (((on >> i) & 1) == 1) { lit = max(lit, body); glow += exp(-max(d, 0.0) * 13.0); }
    else off = max(off, body);
  }
  vec3 lamp = u_useColor > 0.5 ? c / max(max(c.r, max(c.g, c.b)), 0.1) : u_lit;
  lamp *= 0.3 + 0.8 * light;
  vec3 back = vec3(0.028, 0.026, 0.03) + lamp * off * u_unlit;
  return mix(back + lamp * glow * 0.22 * u_glow, lamp * 1.05 + 0.08, lit);
}`;

const filter = shaderFilter({
  name: "Seven-Segment",
  description: "Show the picture on rows of seven-segment number displays",
  shader,
  optionTypes: {
    size: { type: RANGE, range: [5, 40], step: 1, default: 9, desc: "Width of a digit in pixels" },
    useColor: {
      type: BOOL,
      default: false,
      label: "Picture colors",
      desc: "Light the digits with the colors of the picture",
    },
    lit: { type: COLOR, default: [255, 56, 36], desc: "Color of a lit segment" },
    unlit: {
      type: RANGE,
      range: [0, 0.4],
      step: 0.01,
      default: 0.08,
      desc: "How visible the unlit segments are",
    },
    glow: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.4,
      desc: "Glow around lit segments",
    },
    slant: { type: RANGE, range: [0, 0.4], step: 0.01, default: 0.12, desc: "Lean of the digits" },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
