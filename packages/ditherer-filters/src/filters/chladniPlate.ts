import { COLOR, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 shade(vec2 p) {
  vec2 q = (p - u_res * 0.5) / max(u_res.x, u_res.y) + 0.5;
  float n = u_modeX, m = u_modeY == u_modeX ? u_modeX + 1.0 : u_modeY;
  float still = abs(cos(n * PI * q.x) * cos(m * PI * q.y) - cos(m * PI * q.x) * cos(n * PI * q.y));
  float light = smoothstep(0.08, 0.7, lum(area(p, u_grain * 2.0)));
  float line = exp(-still * mix(9.0, 12.0 * pow(1.0 - light, 2.0) + 0.35, u_influence));
  float amount = line * mix(1.0, 0.45 + 0.65 * light, u_influence);
  vec2 cell = floor(p / u_grain);
  float here = step(hash(cell), amount * amount * 1.15);
  float up = step(hash(cell - 1.0), amount * amount * 1.15);
  vec3 metal = u_plate * (0.85 + 0.35 * noise(vec2(length(p - u_res * 0.5) * 0.7, 1.0)));
  metal *= 1.0 - 0.45 * up;
  return mix(metal, u_sand * (0.7 + 0.45 * hash(cell + 17.0)), here);
}`;

const filter = shaderFilter({
  name: "Chladni Plate",
  description: "Shake sand on a ringing plate into patterns that carry the picture",
  shader,
  optionTypes: {
    modeX: {
      type: RANGE,
      range: [1, 20],
      step: 1,
      default: 13,
      label: "Mode N",
      desc: "Waves in one direction",
    },
    modeY: {
      type: RANGE,
      range: [1, 20],
      step: 1,
      default: 8,
      label: "Mode M",
      desc: "Waves in the other direction",
    },
    influence: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.8,
      label: "Picture",
      desc: "How much sand the picture gathers, against the pure figure",
    },
    grain: {
      type: RANGE,
      range: [1, 5],
      step: 0.5,
      default: 1.5,
      desc: "Size of a grain in pixels",
    },
    sand: { type: COLOR, default: [236, 214, 170], desc: "Color of the sand" },
    plate: { type: COLOR, default: [24, 22, 28], desc: "Color of the plate" },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
