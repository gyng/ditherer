import { BOOL, COLOR, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 shade(vec2 p) {
  vec2 cell = floor(p / u_size), q = fract(p / u_size);
  float turned = step(0.5, hash(cell + u_seed * 13.7));
  if (u_guide > 0.5) {
    vec2 m = (cell + 0.5) * u_size;
    float s = u_size;
    float dx = lum(area(m + vec2(s, 0), s)) - lum(area(m - vec2(s, 0), s));
    float dy = lum(area(m + vec2(0, s), s)) - lum(area(m - vec2(0, s), s));
    // Unturned arcs rise to the right, as contours do where it brightens to the lower right.
    if (abs(dx * dy) > 0.0008) turned = step(dx * dy, 0.0);
  }
  if (turned > 0.5) q.x = 1.0 - q.x;
  float d = min(abs(length(q) - 0.5), abs(length(q - 1.0) - 0.5)) * u_size;
  float dark = 1.0 - lum(area(p, u_size * 0.4));
  return mix(u_paper, u_ink, inside(d - 0.2 - dark * dark * u_size * 0.34 * u_weight));
}`;

const filter = shaderFilter({
  name: "Truchet Tiles",
  description: "Draw the picture with quarter-circle tiles that join into loops",
  shader,
  optionTypes: {
    size: { type: RANGE, range: [6, 60], step: 1, default: 16, desc: "Size of a tile in pixels" },
    weight: {
      type: RANGE,
      range: [0.2, 1.4],
      step: 0.05,
      default: 1,
      desc: "Thickness of the lines in the dark parts",
    },
    guide: {
      type: BOOL,
      default: false,
      label: "Follow shapes",
      desc: "Turn the tiles to follow the shapes in the picture",
    },
    seed: {
      type: RANGE,
      range: [0, 99],
      step: 1,
      default: 7,
      desc: "Another arrangement of the tiles",
    },
    ink: { type: COLOR, label: "Line color", default: [22, 30, 60], desc: "Color of the lines" },
    paper: { type: COLOR, default: [246, 240, 226], desc: "Color of the background" },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
