import { BOOL, COLOR, ENUM, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 shade(vec2 p) {
  vec2 grid = vec2(u_size, u_size * 0.866);
  float best = 1e5;
  vec3 seen = vec3(0.0);
  vec2 away = vec2(0.0);
  vec2 base = floor(p / grid);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 cell = base + vec2(x, y);
    vec2 center = (cell + vec2(0.5 + mod(cell.y, 2.0) * 0.5, 0.5)) * grid;
    vec3 c = area(center, u_size);
    float radius = u_size * 0.47 * sqrt(lum(c));
    vec2 q = p - center;
    float d = length(q);
    if (u_shape > 1.5) d = length(vec2(q.x * 1.7, max(abs(q.y) - radius * 0.35, 0.0)));
    else if (u_shape > 0.5) { vec2 a = abs(q); d = max(a.x, a.x * 0.5 + a.y * 0.866); }
    d -= radius;
    if (d < best) { best = d; seen = c; away = q; }
  }
  float hole = inside(best);
  vec3 lamp = u_useColor > 0.5 ? seen / max(max(seen.r, max(seen.g, seen.b)), 0.15) : u_light;
  float brushed = 0.85 + 0.3 * noise(vec2(p.x * 0.05, p.y * 1.7));
  vec3 sheet = u_metal * brushed * (1.1 - 0.4 * p.y / u_res.y);
  float rim = 1.0 - smoothstep(0.0, 2.0, abs(best - 1.0));
  sheet *= 1.0 + rim * 0.7 * dot(normalize(away + 0.001), vec2(0.6, 0.8));
  sheet += lamp * u_glow * exp(-max(best, 0.0) / (u_size * 0.14)) * lum(seen);
  return mix(sheet, lamp * (0.55 + 0.55 * lum(seen)), hole);
}`;

const filter = shaderFilter({
  name: "Perforated Metal",
  description: "Show the picture as light through holes in a metal sheet",
  shader,
  optionTypes: {
    size: {
      type: RANGE,
      range: [5, 40],
      step: 1,
      default: 12,
      desc: "Space between holes in pixels",
    },
    shape: {
      type: ENUM,
      default: "ROUND",
      desc: "Shape of the holes",
      options: [
        { name: "Round", value: "ROUND" },
        { name: "Hexagon", value: "HEXAGON" },
        { name: "Slot", value: "SLOT", desc: "Tall rounded slots" },
      ],
    },
    metal: { type: COLOR, default: [92, 96, 104], desc: "Color of the sheet" },
    useColor: {
      type: BOOL,
      default: true,
      label: "Picture colors",
      desc: "Light the holes with the colors of the picture",
    },
    light: {
      type: COLOR,
      label: "Light color",
      default: [255, 226, 170],
      desc: "Color of the light when it does not take the picture's",
    },
    glow: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.45,
      desc: "Light spilling onto the metal",
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
