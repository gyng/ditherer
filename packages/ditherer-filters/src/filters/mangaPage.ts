import { ENUM, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
float smooth_(vec2 p, float r) {
  float sum = lum(src(p)) * 2.0;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * PI / 4.0;
    sum += lum(src(p + r * vec2(cos(a), sin(a))));
  }
  return sum / 10.0;
}
/** A sheet of printed dots that covers this share of the paper. */
float tone(vec2 p, float cover) {
  if (cover <= 0.0) return 0.0;
  vec2 g = fract(turn(PI / 4.0) * p / u_dots) - 0.5;
  float r = cover < 0.5 ? sqrt(cover / PI) : sqrt((1.0 - cover) / PI);
  if (cover < 0.5) return clamp((r - length(g)) * u_dots + 0.5, 0.0, 1.0);
  vec2 h = fract(g + 1.0) - 0.5;
  return clamp((length(h) - r) * u_dots + 0.5, 0.0, 1.0);
}
/** Distance to the nearest gutter between panels, below zero in it. */
float panel(vec2 p) {
  float d = min(min(p.x, u_res.x - p.x), min(p.y, u_res.y - p.y)) - u_gutter;
  if (u_layout < 0.5) return 1e4;
  if (u_layout < 1.5) return d;
  vec2 n = p / u_res;
  float slope = 0.06, h = u_res.y, w = u_res.x, half_ = u_gutter * 0.5;
  float first = (n.y - (0.42 + slope * (n.x - 0.5))) * h;
  d = min(d, abs(first) - half_);
  if (u_layout < 2.5) {
    if (first > 0.0) d = min(d, abs((n.x - (0.56 - slope * 1.4 * (n.y - 0.7))) * w) - half_);
    return d;
  }
  if (first < 0.0) return min(d, abs((n.x - (0.38 + slope * 1.6 * (n.y - 0.2))) * w) - half_);
  float second = (n.y - (0.72 - slope * (n.x - 0.5))) * h;
  d = min(d, abs(second) - half_);
  if (second > 0.0) d = min(d, abs((n.x - (0.6 - slope * 1.6 * (n.y - 0.85))) * w) - half_);
  return d;
}
vec3 shade(vec2 p) {
  const vec3 PAPER = vec3(0.97, 0.965, 0.95), INK = vec3(0.05, 0.05, 0.06);
  float fine = smooth_(p, 0.8 * u_line), wide = smooth_(p, 2.6 * u_line);
  float ink = smoothstep(0.018, 0.05, (wide - fine) * (0.4 + u_detail * 1.6));
  float l = clamp((smooth_(p, 3.0) - 0.5) * 1.2 + 0.54, 0.0, 1.0);
  // Tone comes in sheets, so there are only a few kinds of gray.
  float dark = 1.0 - l;
  float cover = dark < 0.26 ? 0.0 : dark >= u_black ? 1.0
              : (floor((dark - 0.26) / (u_black - 0.26) * u_sheets) + 0.6) / u_sheets * 0.52 + 0.05;
  ink = max(ink, cover >= 1.0 ? 1.0 : tone(p, cover));
  float d = panel(p);
  ink *= inside(-d);
  ink = max(ink, inside(abs(d - 1.2) - 1.3));
  return mix(PAPER, INK, ink);
}`;

const filter = shaderFilter({
  name: "Manga Page",
  description: "Ink lines, solid blacks and sheets of screentone, cut into the panels of a page",
  shader,
  optionTypes: {
    layout: {
      type: ENUM,
      default: "NONE",
      options: [
        { name: "Whole picture", value: "NONE" },
        { name: "One panel", value: "ONE" },
        { name: "Three panels", value: "THREE" },
        { name: "Five panels", value: "FIVE" },
      ],
      desc: "How the page is divided",
    },
    dots: {
      type: RANGE,
      range: [2.5, 16],
      step: 0.5,
      default: 5,
      label: "Dot spacing",
      desc: "Size of the tone",
    },
    sheets: {
      type: RANGE,
      range: [1, 6],
      step: 1,
      default: 3,
      label: "Tones",
      desc: "Kinds of gray",
    },
    black: {
      type: RANGE,
      range: [0.4, 1],
      step: 0.01,
      default: 0.76,
      desc: "What is this dark is solid ink",
    },
    line: {
      type: RANGE,
      range: [0.5, 4],
      step: 0.1,
      default: 1.3,
      label: "Pen",
      desc: "Width of the lines",
    },
    detail: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.5,
      desc: "How many lines are drawn",
    },
    gutter: {
      type: RANGE,
      range: [2, 60],
      step: 1,
      default: 14,
      desc: "White between the panels in pixels",
      visibleWhen: (options: Record<string, unknown>) => options.layout !== "NONE",
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
