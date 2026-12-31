import { BOOL, COLOR, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 shade(vec2 p) {
  float h = u_size * 0.5;
  float top = floor(p.y / h) + 2.0;
  vec2 center = vec2(0.0), id = vec2(0.0);
  // The rows above lie over the rows below.
  for (int k = 0; k < 4; k++) {
    float row = top - 3.0 + float(k);
    float shift = mod(row, 2.0) * 0.5;
    float column = floor(p.x / u_size - shift);
    center = vec2(column + 0.5 + shift, row) * vec2(u_size, h);
    id = vec2(column, row);
    if (length(p - center) < u_size * 0.56) break;
  }
  vec2 q = (p - center) / (u_size * 0.56);
  vec3 c = area(center, u_size * 0.8);
  if (u_twoSided > 0.5) c = (lum(c) > 0.45 ? u_front : u_back) * (0.55 + 0.6 * lum(c));
  float r = length(q);
  float lean = hash(id) * 6.283 + u_time;
  float glint = pow(max(0.0, cos(dot(q, vec2(cos(lean), sin(lean))) * 2.2 + sin(lean) * 1.6)), 10.0);
  c *= 0.62 + 0.3 * hash(id + 4.0) - 0.35 * smoothstep(0.75, 1.0, r) + 0.2 * -q.y;
  c = mix(c, c * 1.5 + 0.35, glint * u_shine);
  float hole = length(q + vec2(0.0, 0.62)) - 0.11;
  return c * mix(0.25, 1.0, smoothstep(0.0, 0.06, hole));
}`;

const filter = shaderFilter({
  name: "Sequins",
  description: "Cover the picture in overlapping sequins that catch the light",
  shader,
  animated: true,
  optionTypes: {
    size: {
      type: RANGE,
      range: [8, 48],
      step: 1,
      default: 18,
      desc: "Width of a sequin in pixels",
    },
    twoSided: {
      type: BOOL,
      default: false,
      label: "Two-sided",
      desc: "Flip the sequins to a second color where the picture is dark",
    },
    front: {
      type: COLOR,
      label: "Front color",
      default: [235, 60, 120],
      desc: "Color where the picture is light",
    },
    back: {
      type: COLOR,
      label: "Back color",
      default: [40, 190, 200],
      desc: "Color where the picture is dark",
    },
    shine: {
      type: RANGE,
      range: [0, 1.5],
      step: 0.05,
      default: 0.8,
      desc: "Strength of the reflections",
    },
    speed: {
      type: RANGE,
      rate: true,
      range: [0, 3],
      step: 0.1,
      default: 0.6,
      desc: "How fast the light moves",
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
