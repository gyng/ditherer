import { COLOR, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
/** How dark the drawing should be here, from 0 for bare paper to 1. */
float shadeAt(vec2 p, float r) {
  float l = lum(src(p)) * 2.0;
  for (int i = 0; i < 6; i++) l += lum(src(p + vec2(cos(float(i) * 1.0472), sin(float(i) * 1.0472)) * r));
  float d = clamp(1.0 - l / 8.0, 0.0, 1.0);
  return clamp(0.4 + (d - 0.48) * (0.45 + 0.5 * u_contrast), 0.0, 1.0);
}
/**
 * Shading as a hand does it: patches of quick lines, each patch from one position of the wrist.
 * Lines sway, end where they like, and are pressed harder where it is dark.
 */
float hatch(vec2 p, float gap, float size, float seed, float lean, float from, float to, float dark) {
  float press = smoothstep(from, to, dark);
  if (press <= 0.0) return 0.0;
  vec2 base = floor(p / size);
  float bare = 1.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 id = base + vec2(x, y), j = hash2(id + seed);
    vec2 middle = (id + 0.2 + 0.6 * j) * size;
    float own = hash(id + seed + 5.0), angle = -0.85 + lean + (own - 0.5) * 0.55;
    // Lines lean towards the shape, as far as it is clear there.
    vec4 shape = flowAt(middle);
    vec2 along = (shape.rg * 2.0 - 1.0) * shape.b * 2.2 * u_follow, usual = vec2(cos(2.0 * angle), sin(2.0 * angle));
    float way = heading(middle);
    vec2 both = usual + vec2(cos(2.0 * way), sin(2.0 * way)) * length(along);
    angle = 0.5 * atan(both.y, both.x);
    vec2 q = turn(-angle) * (p - middle);
    q.y += q.x * q.x / size * (j.y - 0.5) * 0.5 + (noise(vec2(q.x / (gap * 11.0) + own * 50.0, q.y / (gap * 6.0))) - 0.5) * gap * 1.5;
    float row = floor(q.y / gap), r1 = hash(vec2(row, own * 91.0)), r2 = hash(vec2(row + 40.0, own * 57.0));
    float reach = size * (0.55 + 0.35 * r1), at = q.x - (r2 - 0.5) * size * 0.3;
    float ends = smoothstep(reach, reach * 0.55, abs(at)) * smoothstep(size * 0.75, size * 0.55, abs(q.y));
    if (ends <= 0.0) continue;
    float off = abs(fract(q.y / gap) - 0.5 + (r2 - 0.5) * 0.4) * gap;
    float width = mix(0.35, gap * 0.36, press) * (0.75 + 0.5 * r1);
    float weight = (0.35 + 0.65 * press) * (0.65 + 0.35 * r2) * (0.8 + 0.4 * noise(vec2(at / 9.0, row)));
    bare *= 1.0 - clamp(width - off + 0.5, 0.0, 1.0) * ends * weight;
  }
  return 1.0 - bare;
}
/** A contour drawn with a loose hand. */
float contour(vec2 p, float seed, float loose) {
  p += (vec2(fbm(p / 38.0 + seed), fbm(p / 38.0 + seed + 31.0)) - 0.5) * loose;
  float near = 0.0, wide = 0.0;
  for (int i = 0; i < 12; i++) {
    float a = float(i) * 0.5236;
    vec2 d = vec2(cos(a), sin(a));
    wide += lum(src(p + d * ((i & 1) == 0 ? 5.0 : 3.0)));
    if ((i & 1) == 0) near += lum(src(p + d));
  }
  float edge = wide / 12.0 - near / 6.0;
  float pressure = 0.45 + 0.9 * noise(p / 27.0 + seed);
  return smoothstep(0.012, 0.085, edge) * clamp(pressure, 0.0, 1.0);
}
vec3 shade(vec2 p) {
  float gap = 2.0 + 10.0 / (u_strokeDensity + 1.0), size = gap * 11.0;
  float dark = shadeAt(p, gap);
  // Graphite rubbed into the paper, then three goes of lines, each across the last.
  float bare = 1.0 - 0.3 * smoothstep(0.2, 1.0, dark);
  bare *= 1.0 - 0.5 * hatch(p, gap, size, 1.0, 0.0, 0.12, 0.8, dark);
  bare *= 1.0 - 0.55 * hatch(p, gap * 0.9, size * 0.85, 20.0, 0.45, 0.42, 0.95, dark);
  bare *= 1.0 - 0.62 * hatch(p, gap * 0.8, size * 0.7, 45.0, -0.6, 0.66, 1.05, dark);
  bare *= 1.0 - u_outline * 0.85 * contour(p, 3.0, 3.0);
  bare *= 1.0 - u_outline * 0.45 * contour(p, 60.0, 9.0);
  float ink = 1.0 - bare;
  // It catches on the raised parts of the paper, and fills the hollows only where pressed.
  float tooth = noise(p * 0.8) * 0.55 + noise(p * 1.9 + 9.0) * 0.45;
  ink = clamp(ink * (1.0 + 0.45 * u_grain) - u_grain * 0.9 * tooth * (1.0 - 0.75 * ink * ink) * smoothstep(0.0, 0.25, ink), 0.0, 1.0);
  vec3 paper = u_paperColor * (1.0 - 0.05 * u_grain * (fbm(p / 3.0) - 0.3));
  return mix(paper, u_pencilColor, ink * 0.94);
}`;

const filter = shaderFilter({
  name: "Pencil Sketch",
  description: "A drawing in pencil: loose outlines, and lines that cross where it is dark",
  shader,
  flow: true,
  optionTypes: {
    strokeDensity: {
      type: RANGE,
      range: [1, 10],
      step: 1,
      default: 4,
      label: "Line density",
      desc: "How close together the lines are",
    },
    contrast: {
      type: RANGE,
      range: [0.5, 3],
      step: 0.1,
      default: 1.5,
      desc: "How much darker the shade gets than the light",
    },
    outline: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.8,
      label: "Outlines",
      desc: "How strongly the shapes are drawn around",
    },
    follow: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.5,
      label: "Follow shapes",
      desc: "How much the lines run along the shapes instead of all one way",
    },
    grain: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.6,
      label: "Paper grain",
      desc: "How rough the paper is",
    },
    pencilColor: { type: COLOR, default: [58, 57, 62], desc: "Color of the pencil" },
    paperColor: { type: COLOR, default: [250, 248, 242], desc: "Color of the paper" },
  },
});

export default defineFilter(filter);
