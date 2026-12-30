import { RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 lightOf(vec3 c) { return pow(c, vec3(2.2)); }
/** The dyes of the starch: orange-red, green and blue-violet. Together they pass gray. */
vec3 dye(float kind) {
  if (kind < 0.5) return vec3(0.708, 0.230, 0.067);
  if (kind < 1.5) return vec3(0.125, 0.632, 0.133);
  return vec3(0.167, 0.138, 0.800);
}
/** What the emulsion gets of the scene through a dye. A dye blocks more in a thicker layer. */
float record(vec3 scene, vec3 dyed) {
  vec3 passes = dyed * dyed;
  return pow(dot(scene, passes) / (passes.r + passes.g + passes.b), u_contrast);
}
vec3 shade(vec2 p) {
  // One layer of round grains, scattered and pressed flat, with soot in the gaps.
  float size = max(1.0, u_grain);
  vec2 q = p / size;
  vec2 base = floor(q);
  float near = 9.0;
  float next = 9.0;
  vec2 mine = base;
  vec2 heart = q;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 c = base + vec2(x, y);
    vec2 at = c + 0.1 + 0.8 * hash2(c + u_seed * 17.0);
    float d = length(at - q);
    if (d < near) { next = near; near = d; mine = c; heart = at; }
    else if (d < next) next = d;
  }
  float kind = floor(min(0.9999, hash(mine * 1.7 + 41.3 + u_seed * 5.0)) * 3.0);
  vec3 color = dye(kind);
  // The emulsion behind a grain sees the scene through it, and after reversal lets as much
  // light back out through the same grain.
  vec3 scene = lightOf(area(heart * size, size));
  float soot = 1.0 - u_soot * (1.0 - smoothstep(0.0, 0.28, next - near));
  vec3 grains = color * 3.0 * record(scene, color) * soot;
  // From farther off the grains melt together, and only the veiled color is left.
  vec3 blend = vec3(0.0);
  for (int i = 0; i < 3; i++) {
    vec3 one = dye(float(i));
    blend += one * record(lightOf(area(p, size * 1.5)), one);
  }
  vec3 light = mix(blend, grains, u_visible) * u_light;
  return pow(clamp(light, 0.0, 1.0), vec3(1.0 / 2.2));
}`;

const filter = shaderFilter({
  name: "Autochrome",
  description:
    "Color photo on glass from 1907, made of dyed potato starch grains with soot between them",
  shader,
  optionTypes: {
    grain: {
      type: RANGE,
      range: [1, 12],
      step: 0.25,
      default: 2,
      desc: "Size of a grain in pixels. The real ones were about a hundredth of a millimeter",
    },
    visible: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.6,
      label: "Grain visibility",
      desc: "From seen at a distance to seen through a loupe",
    },
    soot: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.5,
      desc: "Black between the grains",
    },
    light: {
      type: RANGE,
      range: [0.2, 2],
      step: 0.05,
      default: 1,
      label: "Light behind the plate",
      desc: "The plates were dark, and needed a strong light",
    },
    contrast: { type: RANGE, range: [0.6, 2], step: 0.05, default: 1.1, desc: "Contrast" },
    seed: { type: RANGE, range: [0, 100], step: 1, default: 1, desc: "Another scatter of grains" },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
