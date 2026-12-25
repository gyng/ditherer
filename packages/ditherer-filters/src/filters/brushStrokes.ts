import { RANGE } from "../constants/controlTypes";
import { LIT_PAINT, STROKES } from "../utils/paintStrokes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `${STROKES}
vec3 shade(vec2 p) {
  float s = u_size;
  vec4 c = vec4(dab(p, s) * 0.8 + vec3(0.1, 0.07, 0.04), 0.1);
  float loose = 1.0 - u_detail;
  c = strokesOver(p, c, Brush(s * 1.5, 3.0, 1.0, 7.0, 0.5, 0.9, u_vary * 0.5, 0.0));
  c = strokesOver(p, c, Brush(s * 0.8, 3.4, 2.0, 5.0, 0.55, 0.5, u_vary * 0.45, 0.03 + loose * 0.14));
  if (u_detail > 0.0) c = strokesOver(p, c, Brush(max(s * 0.4, 1.5), 3.4, 3.0, 4.0, 0.5, 0.3, u_vary * 0.3, 0.035 + loose * 0.2));
  high = c.a;
  return c.rgb;
}`;

const finish = `${LIT_PAINT}
vec3 finish(vec2 p) { return litPaint(p, u_relief, u_relief * 0.5); }`;

const filter = shaderFilter({
  name: "Brush Strokes",
  description: "Paint the picture over, from broad strokes to fine ones that follow the shapes",
  shader,
  finish,
  flow: true,
  optionTypes: {
    size: {
      type: RANGE,
      range: [4, 48],
      step: 1,
      default: 14,
      label: "Brush size",
      desc: "Width of the middle strokes in pixels",
    },
    detail: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.65,
      desc: "How much is gone over with finer brushes",
    },
    vary: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.4,
      label: "Color variety",
      desc: "How much the color differs from stroke to stroke",
    },
    relief: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.25,
      desc: "How much the light picks out the paint",
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
