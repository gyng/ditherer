import { BOOL, COLOR, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
float blurred(vec2 p) {
  float sum = lum(src(p)) * 2.0, weight = 2.0;
  for (int i = 0; i < 20; i++) {
    float a = float(i) * 2.399963, r = sqrt((float(i) + 0.5) / 20.0);
    float w = 1.0 - 0.6 * r;
    sum += lum(area(p + vec2(cos(a), sin(a)) * r * u_smooth * 1.6, u_smooth * 0.5)) * w;
    weight += w;
  }
  return sum / weight;
}
float level(vec2 p) { return min(floor(blurred(p) * u_layers), u_layers - 1.0); }
vec3 shade(vec2 p) {
  float here = level(p), dark = 0.0;
  for (int i = 1; i <= 5; i++) {
    float far = float(i) / 5.0;
    float over = level(p - vec2(0.6, 0.8) * u_shadow * far) - here;
    dark = max(dark, step(0.5, over) * (1.0 - 0.75 * far / max(over, 1.0)));
  }
  float edge = step(0.5, here - level(p + vec2(1.0, 1.3)));
  float t = here / max(u_layers - 1.0, 1.0);
  vec3 c = mix(u_low, u_high, t);
  if (u_useColor > 0.5) { c = area(p, u_smooth * 6.0); c *= (0.25 + 0.75 * t) / max(lum(c), 0.12); }
  float grain = (noise(p * 0.8 + here * 31.0) - 0.5) * 0.07 + (noise(p * vec2(0.09, 0.4) + here * 7.0) - 0.5) * 0.05;
  return (c + grain) * (1.0 - 0.6 * dark) + edge * 0.12;
}`;

const filter = shaderFilter({
  name: "Layered Paper",
  description: "Cut the picture from stacked sheets of paper that cast shadows",
  shader,
  optionTypes: {
    layers: { type: RANGE, range: [2, 12], step: 1, default: 6, desc: "Number of sheets" },
    smooth: {
      type: RANGE,
      range: [1, 30],
      step: 1,
      default: 8,
      label: "Smoothness",
      desc: "How simple the cut shapes are",
    },
    shadow: {
      type: RANGE,
      range: [0, 20],
      step: 1,
      default: 8,
      desc: "How far apart the sheets are",
    },
    useColor: {
      type: BOOL,
      default: false,
      label: "Picture colors",
      desc: "Color each sheet from the picture",
    },
    low: { type: COLOR, default: [24, 44, 84], label: "Bottom", desc: "Color of the lowest sheet" },
    high: {
      type: COLOR,
      default: [250, 226, 190],
      label: "Top",
      desc: "Color of the highest sheet",
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
