import { COLOR, RANGE } from "../constants/controlTypes";
import { STROKES } from "../utils/paintStrokes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `${STROKES}
vec3 shade(vec2 p) {
  float s = u_size;
  float tooth = 0.3 * noise(p * 0.6) + 0.4 * noise(p * 1.1 + 9.0) + 0.3 * noise(vec2(p.x * 0.25, p.y * 1.1));
  vec3 paper = u_paper * (0.92 + 0.14 * tooth);
  // First rubbed in with a finger, then drawn over.
  vec3 rubbed = dab(p, s * 1.2);
  vec3 c = mix(paper, rubbed, (0.2 + 0.5 * u_cover) * smoothstep(0.25, 0.6, tooth + u_cover * 0.15));
  vec4 broad = strokesOver(p, vec4(c, 0.0), Brush(s * 1.4, 3.2, 6.0, 3.0, 0.25, 0.8, 0.22, 0.0));
  float dust = smoothstep(0.76 - u_cover * 0.5, 0.94 - u_cover * 0.42, tooth + 0.35 * broad.a);
  vec3 chalk = mix(vec3(lum(broad.rgb)), broad.rgb, 1.2);
  c = mix(c, chalk * 0.96 + 0.035, dust * 0.9 * step(0.001, broad.a));
  vec4 fine = strokesOver(p, vec4(c, 0.0), Brush(max(s * 0.5, 1.5), 3.5, 7.0, 3.0, 0.3, 0.5, 0.25, 0.09));
  float grain = smoothstep(0.6 - u_cover * 0.45, 0.76 - u_cover * 0.4, tooth + 0.3 * fine.a);
  c = mix(c, mix(vec3(lum(fine.rgb)), fine.rgb, 1.3) * 1.02, grain * step(0.001, fine.a));
  return c;
}`;

const filter = shaderFilter({
  name: "Soft Pastel",
  description: "Broad dusty strokes of chalk pastel on tinted paper that shows between them",
  shader,
  flow: true,
  optionTypes: {
    size: {
      type: RANGE,
      range: [3, 40],
      step: 1,
      default: 11,
      label: "Stroke width",
      desc: "Width of a broad stroke in pixels",
    },
    cover: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.5,
      label: "Coverage",
      desc: "How much of the paper is covered",
    },
    paper: { type: COLOR, default: [116, 104, 98], desc: "Color of the paper" },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
