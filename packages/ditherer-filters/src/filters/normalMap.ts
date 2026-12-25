import { BOOL, RANGE } from "../constants/controlTypes";
import { SURFACE, SURFACE_OPTION } from "../utils/shape";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const filter = shaderFilter({
  name: "Normal Map",
  description: "Shows which way each place faces as colors, for games and 3D programs",
  shape: true,
  optionTypes: {
    surface: { ...SURFACE_OPTION, default: SURFACE.SHAPE },
    strength: {
      type: RANGE,
      range: [0.1, 4],
      step: 0.1,
      default: 1,
      desc: "How steep the slopes are",
    },
    smoothness: {
      type: RANGE,
      range: [1, 24],
      step: 1,
      default: 4,
      desc: "Evens out the surface over this many pixels",
    },
    detail: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.25,
      desc: "How much of the fine texture is felt as well",
    },
    flipGreen: {
      type: BOOL,
      default: false,
      label: "DirectX style",
      desc: "Turns green around. Unity, Blender and OpenGL want it off, Unreal and DirectX on",
    },
  },
  shader: `
vec3 shade(vec2 p) {
  vec3 n = normalAt(p, u_smoothness, u_strength * 0.5);
  vec2 fine = vec2(lum(src(p + vec2(1.0, 0.0))) - lum(src(p - vec2(1.0, 0.0))),
                   lum(src(p + vec2(0.0, 1.0))) - lum(src(p - vec2(0.0, 1.0))));
  n = normalize(n + vec3(-fine * u_detail * u_strength * 2.0, 0.0));
  // Green is up, but rows count down.
  if (u_flipGreen < 0.5) n.y = -n.y;
  return n * 0.5 + 0.5;
}`,
});

export default defineFilter(filter);
