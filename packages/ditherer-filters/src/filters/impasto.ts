import { ENUM, RANGE } from "../constants/controlTypes";
import { LIT_PAINT, STROKES } from "../utils/paintStrokes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `${STROKES}
vec3 shade(vec2 p) {
  float s = u_size, knife = u_tool;
  float hairs = mix(6.0, 1.6, knife), ragged = mix(0.35, 0.22, knife), swing = mix(0.7, 1.5, knife);
  vec4 c = vec4(dab(p, s), 0.2);
  c = strokesOver(p, c, Brush(s * mix(1.3, 1.7, knife), mix(2.8, 1.7, knife), 4.0, hairs, ragged, swing, 0.2, 0.0));
  c = strokesOver(p, c, Brush(s * mix(0.7, 0.95, knife), mix(3.0, 2.0, knife), 5.0, hairs, ragged, swing * 0.6, 0.16, 0.06));
  c = strokesOver(p, c, Brush(s * mix(0.4, 0.5, knife), mix(3.2, 2.2, knife), 8.0, hairs * 0.7, ragged, swing * 0.4, 0.12, 0.13));
  // Paint is thickest where it is light, as the old masters did it.
  high = c.a * (0.65 + 0.45 * lum(c.rgb));
  float g = lum(c.rgb);
  return mix(vec3(g), c.rgb, 1.12);
}`;

const finish = `${LIT_PAINT}
vec3 finish(vec2 p) { return litPaint(p, u_depth * 1.6, u_shine); }`;

const filter = shaderFilter({
  name: "Impasto",
  description: "Thick paint laid on with a brush or a knife, whose ridges catch the light",
  shader,
  finish,
  flow: true,
  optionTypes: {
    tool: {
      type: ENUM,
      options: [
        { name: "Brush", value: "BRUSH", desc: "Grooves of the bristles" },
        { name: "Palette knife", value: "KNIFE", desc: "Short, smooth slabs with sharp edges" },
      ],
      default: "BRUSH",
      desc: "What the paint is laid on with",
    },
    size: {
      type: RANGE,
      range: [6, 60],
      step: 1,
      default: 16,
      label: "Stroke width",
      desc: "Width of a stroke in pixels",
    },
    depth: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.45,
      label: "Thickness",
      desc: "How thick the paint is",
    },
    shine: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.4,
      label: "Gloss",
      desc: "How wet the paint looks",
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
