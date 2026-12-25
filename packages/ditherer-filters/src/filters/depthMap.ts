import { ENUM, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const filter = shaderFilter({
  name: "Depth Map",
  description: "Guesses how near everything is from its outlines, and shows near as bright",
  shape: true,
  optionTypes: {
    show: {
      type: ENUM,
      options: [
        { name: "Near is bright", value: "NEAR" },
        { name: "Far is bright", value: "FAR" },
        { name: "Heat colors", value: "HEAT", desc: "From blue for far to yellow for near." },
      ],
      default: "NEAR",
      desc: "How the depth is drawn",
    },
    contrast: {
      type: RANGE,
      range: [0.5, 4],
      step: 0.1,
      default: 1.9,
      desc: "How far apart near and far are",
    },
    middle: {
      type: RANGE,
      range: [0, 1],
      step: 0.01,
      default: 0.37,
      desc: "The depth that becomes middle gray",
    },
    detail: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.15,
      desc: "How much of the fine texture stands out as well",
    },
    layers: {
      type: RANGE,
      range: [0, 16],
      step: 1,
      default: 0,
      desc: "Cuts the depth into this many flat layers, as for paper cut-outs. 0 is smooth",
    },
  },
  shader: `
vec3 shade(vec2 p) {
  float s = max(2.0, min(u_res.x, u_res.y) / 90.0);
  float d = nearAt(p) + u_detail * 0.6 * (lum(src(p)) - lum(area(p, s)));
  d = clamp((d - u_middle) * u_contrast + 0.5, 0.0, 1.0);
  if (u_layers >= 1.5) d = min(floor(d * u_layers), u_layers - 1.0) / (u_layers - 1.0);
  if (u_show < 0.5) return vec3(d);
  if (u_show < 1.5) return vec3(1.0 - d);
  return clamp(vec3(1.6 * d - 0.15 + 0.35 * sin(d * PI), d * d * 1.05, 0.35 + 0.75 * sin(d * PI * 1.3) - 0.5 * d), 0.0, 1.0);
}`,
});

export default defineFilter(filter);
