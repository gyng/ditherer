import { BOOL, COLOR, ENUM, RANGE } from "../constants/controlTypes";
import { SURFACE_OPTION } from "../utils/shape";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 shade(vec2 p) {
  float row = floor(p.y) + 0.5, x = floor(p.x) + 0.5;
  // Step back one repeat at a time to the first strip. Shapes shorten the step.
  for (int i = 0; i < 160; i++) {
    if (x < u_separation) break;
    vec2 at = vec2(x - u_separation * 0.5, row);
    float z = u_hasShape > 0.5 ? nearAt(at) * 1.3 - 0.1 : u_smooth < 0.5 ? lum(src(at)) : lum(area(at, u_smooth * 2.0));
    if (u_crossEyed > 0.5) z = 1.0 - z;
    x -= floor(u_separation * (1.0 - u_depth * smoothstep(0.1, 0.8, z)));
  }
  x = mod(x, u_separation);
  if (u_pattern > 1.5) return area(vec2(x * u_res.x / u_separation * 0.5 + u_res.x * 0.25, row), 2.0);
  if (u_pattern > 0.5) {
    vec2 q = vec2(x, row) * 0.05;
    float swirl = sin(fbm(q + fbm(q * 1.7) * 3.0) * 26.0) * 0.5 + 0.5;
    return mix(u_colorA, u_colorB, swirl) * (0.8 + 0.35 * noise(vec2(x, row) * 0.6));
  }
  vec2 dot_ = floor(vec2(x, row) / u_dot);
  float pick = hash(dot_);
  return mix(u_colorA, u_colorB, step(0.5, pick)) * (0.45 + 0.75 * hash(dot_ + 91.0));
}`;

const filter = shaderFilter({
  name: "Autostereogram",
  description: "Hide the picture's shapes in a pattern that turns 3D when you relax your eyes",
  shader,
  shape: true,
  optionTypes: {
    surface: SURFACE_OPTION,
    separation: {
      type: RANGE,
      range: [50, 200],
      step: 5,
      default: 100,
      desc: "Width of the repeating pattern in pixels",
    },
    depth: {
      type: RANGE,
      range: [0, 0.5],
      step: 0.01,
      default: 0.2,
      desc: "How far light parts stand out",
    },
    smooth: {
      type: RANGE,
      range: [0, 40],
      step: 1,
      default: 14,
      label: "Smoothness",
      desc: "Simplify the shapes, which makes them easier to see",
    },
    pattern: {
      type: ENUM,
      default: "DOTS",
      desc: "What the pattern is made of",
      options: [
        { name: "Dots", value: "DOTS", desc: "Random colored dots" },
        { name: "Marble", value: "MARBLE", desc: "Soft colored swirls" },
        { name: "Picture", value: "PICTURE", desc: "A strip of the picture itself" },
      ],
    },
    dot: { type: RANGE, range: [1, 8], step: 1, default: 2, desc: "Size of a dot in pixels" },
    crossEyed: {
      type: BOOL,
      default: false,
      label: "Cross-eyed",
      desc: "For viewing with crossed eyes instead of relaxed ones",
    },
    colorA: {
      type: COLOR,
      default: [30, 60, 120],
      label: "Color 1",
      desc: "First color of the pattern",
    },
    colorB: {
      type: COLOR,
      default: [240, 190, 90],
      label: "Color 2",
      desc: "Second color of the pattern",
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
