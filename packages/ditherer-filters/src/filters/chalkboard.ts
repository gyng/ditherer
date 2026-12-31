import { COLOR, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 shade(vec2 p) {
  vec2 q = turn(-radians(u_angle)) * p;
  q.y += (noise(q * vec2(0.02, 0.05)) - 0.5) * u_stroke * 2.0;
  vec3 seen = area(p, u_stroke * 0.6);
  float light = lum(seen);
  float s = 1.5;
  vec2 edge = vec2(lum(area(p + vec2(s, 0), 3.0)) - lum(area(p - vec2(s, 0), 3.0)),
                   lum(area(p + vec2(0, s), 3.0)) - lum(area(p - vec2(0, s), 3.0)));
  float outline = smoothstep(0.05, 0.28, length(edge) * u_lines);
  float lane = abs(fract(q.y / u_stroke) - 0.5) * 2.0;
  float hatch = (1.0 - smoothstep(light * 1.35 - 0.35, light * 1.35, lane)) * smoothstep(0.12, 0.4, light);
  float broad = smoothstep(0.62, 0.95, light);
  // Chalk only takes on the high spots of the board.
  float tooth = 0.6 * noise(p * 0.85) + 0.4 * noise(q * vec2(0.12, 1.3));
  float cover = max(max(hatch * 0.75, broad * 0.9), outline);
  cover *= smoothstep(0.62 - cover * 0.55, 0.78 - cover * 0.35, tooth + 0.18);
  float smear = fbm(p * vec2(0.006, 0.012) + 5.0) * fbm(turn(0.5) * p * vec2(0.01, 0.12));
  vec3 board = u_board * (0.85 + 0.2 * noise(p * 0.4)) + u_dust * (smear * 0.3 + light * 0.05);
  vec3 stick = mix(u_chalk, mix(vec3(lum(seen)), seen, 1.8) * 0.6 + 0.45, u_color);
  return mix(board, clamp(stick, 0.0, 1.0), clamp(cover, 0.0, 1.0));
}`;

const filter = shaderFilter({
  name: "Chalkboard",
  description: "Sketch the picture in chalk on a school blackboard",
  shader,
  optionTypes: {
    stroke: {
      type: RANGE,
      range: [2, 20],
      step: 1,
      default: 6,
      desc: "Width of the shading strokes in pixels",
    },
    angle: {
      type: RANGE,
      range: [0, 180],
      step: 1,
      default: 52,
      desc: "Direction of the shading strokes",
    },
    lines: {
      type: RANGE,
      range: [0, 3],
      step: 0.05,
      default: 1.3,
      label: "Outlines",
      desc: "Strength of the outlines",
    },
    color: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.25,
      desc: "How much colored chalk is used",
    },
    dust: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.5,
      desc: "Smudges left by the eraser",
    },
    board: { type: COLOR, label: "Board color", default: [34, 58, 48], desc: "Color of the board" },
    chalk: { type: COLOR, default: [244, 242, 232], desc: "Color of the chalk" },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
