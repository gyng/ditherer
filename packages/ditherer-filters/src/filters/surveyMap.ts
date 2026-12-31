import { BOOL, ENUM, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

// The height of the land is the brightness, without what is smaller than u_smooth. It is worked
// out once for each pixel, and kept in two bytes, as contours need fine steps.
const shader = `
vec3 shade(vec2 p) {
  float sum = 0.0, all_ = 0.0;
  for (int i = 0; i < 72; i++) {
    float r = sqrt((float(i) + 0.5) / 72.0), a = float(i) * 2.39996;
    float w = exp(-3.0 * r * r);
    sum += lum(src(p + vec2(cos(a), sin(a)) * r * u_smooth * 2.4)) * w;
    all_ += w;
  }
  float h = clamp(sum / all_, 0.0, 1.0) * 255.0;
  high = 1.0;
  return vec3(floor(h) / 255.0, fract(h), 0.0);
}`;

const finish = `
float land(vec2 p) {
  vec2 kept = painted(clamp(floor(p), vec2(0.0), u_res - 1.0) + 0.5).rg;
  return (floor(kept.r * 255.0 + 0.5) + kept.g) / 255.0;
}
/** A line of a width in pixels, whose middle is so far away. */
float line_(float away, float width) { return clamp(0.5 + width * 0.5 - away, 0.0, 1.0); }

/** The way up, and as its length how steep it is: 1 for a sudden edge. */
vec2 rise_(vec2 p) {
  float e = max(1.0, floor(u_smooth * 0.4));
  return vec2(land(p + vec2(e, 0.0)) - land(p - vec2(e, 0.0)),
              land(p + vec2(0.0, e)) - land(p - vec2(0.0, e))) * u_smooth / e;
}

/** Strokes down the slope, thicker where it is steeper, as the engravers drew them. */
float hachures(vec2 p, float most) {
  float s = max(3.0, u_spacing * 0.42), ink = 0.0;
  vec2 base = floor(p / s);
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    vec2 cell = base + vec2(x, y);
    vec2 at = (cell + 0.3 + 0.4 * hash2(cell + 5.0)) * s;
    vec2 way = rise_(at);
    float steep = smoothstep(0.02, 0.5, length(way));
    if (steep <= 0.0) continue;
    vec2 along = way / length(way), d = p - at;
    float reach = s * mix(1.7, 1.0, steep);
    float t = dot(d, along);
    float side = abs(dot(d, vec2(-along.y, along.x)));
    // Each stroke tapers to its lower end.
    float width = s * most * steep * (1.0 - 0.5 * abs(t) / reach);
    ink = max(ink, line_(side, width) * step(abs(t), reach) * min(1.0, width * 1.6));
  }
  return ink;
}
/** Small round trees, each with its shadow. */
float trees(vec2 p) {
  float s = max(6.0, u_spacing * 0.8), ink = 0.0;
  vec2 base = floor(p / s);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 cell = base + vec2(x, y);
    vec2 d = p - (cell + 0.2 + 0.6 * hash2(cell + 9.0)) * s;
    float r = s * (0.2 + 0.1 * hash(cell + 3.0));
    ink = max(ink, line_(abs(length(d) - r), 0.8) * (d.x + d.y > -r * 0.4 ? 1.0 : 0.35));
  }
  return ink;
}
vec3 ramp5(float t, vec3 a, vec3 b, vec3 c, vec3 d, vec3 e) {
  t = clamp(t, 0.0, 1.0) * 4.0;
  if (t < 1.0) return mix(a, b, t);
  if (t < 2.0) return mix(b, c, t - 1.0);
  if (t < 3.0) return mix(c, d, t - 2.0);
  return mix(d, e, t - 3.0);
}
/** The colors that William Smith's colorists laid over the strata, in no order of tone. */
vec3 stratum(float i) {
  float k = mod(i, 8.0);
  if (k < 1.0) return vec3(0.93, 0.80, 0.45);
  if (k < 2.0) return vec3(0.55, 0.66, 0.50);
  if (k < 3.0) return vec3(0.80, 0.62, 0.66);
  if (k < 4.0) return vec3(0.52, 0.62, 0.74);
  if (k < 5.0) return vec3(0.85, 0.55, 0.38);
  if (k < 6.0) return vec3(0.70, 0.63, 0.75);
  if (k < 7.0) return vec3(0.76, 0.72, 0.42);
  return vec3(0.52, 0.48, 0.46);
}

vec3 finish(vec2 p) {
  int style = int(u_style + 0.5);
  float e = max(1.0, floor(u_smooth * 0.4));
  float h = land(p);
  vec2 slope = vec2(land(p + vec2(e, 0.0)) - land(p - vec2(e, 0.0)),
                    land(p + vec2(0.0, e)) - land(p - vec2(0.0, e))) / (2.0 * e);
  float steep = length(slope);
  // The light comes from the top left, so what falls away from it is dark.
  float lit = dot(slope, vec2(0.7071)) / max(steep, 1e-6);
  float wet = u_water;
  bool sea = h < wet;
  float up = clamp((h - wet) / max(0.02, 1.0 - wet), 0.0, 1.0);
  float depth = sea ? (wet - h) / max(wet, 0.02) : 0.0;
  // Beds of rock are thicker than the steps of a contour.
  float n = max(2.0, style == 7 ? floor(u_contours * 0.5) : u_contours);
  float level = up * n;
  float nearest = floor(level + 0.5);
  // On flat ground a line would spread out to a blot.
  float rise = max(steep / max(0.02, 1.0 - wet) * n, 1e-5);
  float away = abs(level - nearest) / rise;
  float drawn = smoothstep(0.002, 0.012, rise) * step(0.5, nearest) * (sea ? 0.0 : 1.0);
  bool index_ = mod(nearest, 5.0) < 0.5;
  float shore = wet > 0.0 ? line_(abs(h - wet) / max(steep, 1e-5), 1.4) * smoothstep(0.0001, 0.0008, steep) : 0.0;
  float woods = !sea && up < u_woods * 0.5 ? smoothstep(0.0, 0.02, u_woods * 0.5 - up) : 0.0;
  float shadow = clamp(lit * min(1.0, steep * u_smooth * (style == 3 ? 14.0 : 5.0)), -1.0, 1.0) * u_relief;

  vec3 paper = vec3(0.95, 0.92, 0.84), ink = vec3(0.16, 0.14, 0.13), c = paper;
  if (style == 0) {
    // One-inch Old Series: engraved in black, with the hills on a plate of their own.
    c = mix(paper, vec3(0.42, 0.27, 0.17), hachures(p, 0.55) * u_relief * (sea ? 0.0 : 1.0));
    c = mix(c, ink, woods * trees(p) * 0.85);
    if (sea) c = mix(c, vec3(0.45, 0.55, 0.60), line_(abs(fract(sqrt(depth) * 9.0) - 0.5) * 12.0, 0.6) * 0.5);
    c = mix(c, ink, shore);
  } else if (style == 1) {
    // Popular Edition: seven flat colors, with orange contours and green woods.
    c = vec3(0.965, 0.945, 0.875);
    c = mix(c, vec3(0.62, 0.75, 0.50), woods * 0.75);
    c = mix(c, vec3(0.28, 0.40, 0.25), woods * trees(p) * 0.8);
    c = mix(c, vec3(0.78, 0.42, 0.20), line_(away, index_ ? 1.5 : 0.7) * drawn * 0.9);
    if (sea) c = mix(vec3(0.70, 0.84, 0.90), vec3(0.52, 0.73, 0.84), floor(depth * 3.0) / 3.0);
    c = mix(c, vec3(0.20, 0.38, 0.55), shore);
  } else if (style == 2) {
    // Half-inch layers: green low ground, buff and brown hills, then mauve and white.
    float t = (floor(level) + 0.5) / n;
    c = t < 0.8
      ? ramp5(t / 0.8, vec3(0.66, 0.78, 0.55), vec3(0.83, 0.87, 0.66), vec3(0.95, 0.90, 0.72), vec3(0.85, 0.69, 0.49), vec3(0.69, 0.50, 0.36))
      : mix(vec3(0.75, 0.66, 0.70), vec3(0.97, 0.96, 0.95), clamp((t - 0.8) / 0.18, 0.0, 1.0));
    c = mix(c, vec3(0.50, 0.36, 0.26), line_(away, index_ ? 1.0 : 0.5) * drawn * 0.6);
    if (sea) c = mix(vec3(0.78, 0.89, 0.93), vec3(0.45, 0.68, 0.80), floor(depth * 4.0) / 4.0);
    c = mix(c, vec3(0.25, 0.42, 0.55), shore * 0.8);
  } else if (style == 3) {
    // Swiss relief: warm where the light falls, blue-gray in the shade, clearer higher up.
    c = mix(vec3(0.80, 0.86, 0.74), vec3(0.98, 0.96, 0.90), smoothstep(0.0, 0.8, up));
    float air = mix(0.55, 1.0, up);
    c = shadow < 0.0 ? mix(c, vec3(0.36, 0.42, 0.54), -shadow * 0.85 * air) : mix(c, vec3(1.0, 0.95, 0.76), shadow * 0.7 * air);
    float rock = smoothstep(0.12, 0.35, length(rise_(p))) * smoothstep(0.3, 0.6, up);
    c = mix(c, vec3(0.25, 0.25, 0.28), hachures(p, 0.4) * rock * 0.75);
    c = mix(c, up > 0.75 ? vec3(0.32, 0.45, 0.62) : vec3(0.55, 0.38, 0.24), line_(away, index_ ? 1.1 : 0.5) * drawn * (1.0 - rock) * 0.6);
    if (sea) c = vec3(0.72, 0.84, 0.91);
    c = mix(c, vec3(0.22, 0.42, 0.62), shore);
  } else if (style == 4) {
    // American quadrangle: brown contours with every fifth one heavy, woods in a flat green.
    c = vec3(0.985, 0.98, 0.96);
    c = mix(c, vec3(0.78, 0.89, 0.72), woods);
    c = mix(c, vec3(0.60, 0.38, 0.22), line_(away, index_ ? 1.8 : 0.7) * drawn);
    if (sea) c = vec3(0.74, 0.87, 0.95);
    c = mix(c, vec3(0.10, 0.40, 0.70), shore);
  } else if (style == 5) {
    // Tanaka: steps of gray, with lines that are white toward the light and black away from it.
    c = mix(vec3(0.42, 0.45, 0.46), vec3(0.74, 0.74, 0.70), sea ? 0.0 : (floor(level) + 0.5) / n);
    float width = 0.35 + 2.6 * abs(lit) * max(0.2, u_relief);
    c = mix(c, lit > 0.0 ? vec3(0.97, 0.96, 0.92) : vec3(0.08, 0.09, 0.10), line_(away, width) * drawn);
    if (sea) c = vec3(0.30, 0.36, 0.40);
  } else if (style == 6) {
    // Sea chart: buff land, green between the tides, and blue where a ship would run aground.
    float shoal = depth;
    c = vec3(0.95, 0.86, 0.64);
    c = mix(c, vec3(0.45, 0.38, 0.28), line_(away, 0.6) * drawn * 0.5);
    if (!sea && up < 0.05) c = vec3(0.70, 0.80, 0.60);
    if (sea) {
      c = shoal < 0.22 ? vec3(0.58, 0.79, 0.89) : shoal < 0.45 ? vec3(0.80, 0.91, 0.95) : vec3(0.98, 0.98, 0.97);
      float fathoms = shoal * 6.0;
      float far = abs(fathoms - floor(fathoms + 0.5)) / max(steep / max(wet, 0.02) * 6.0, 1e-5);
      c = mix(c, vec3(0.25, 0.45, 0.62), line_(far, 0.6) * smoothstep(0.0003, 0.001, steep) * step(0.35, fract((p.x + p.y) / 9.0)) * 0.8);
    }
    c = mix(c, ink, shore);
  } else if (style == 8) {
    // Neon: contours that glow pink on violet black, and cyan water.
    float shine = exp(-away * 0.45) * drawn;
    vec3 pink = mix(vec3(0.66, 0.16, 1.0), vec3(1.0, 0.14, 0.58), up);
    c = mix(vec3(0.05, 0.012, 0.10), vec3(0.20, 0.03, 0.27), up);
    c += pink * shine * (index_ ? 0.6 : 0.35) * (0.4 + u_relief);
    c = mix(c, mix(pink, vec3(1.0, 0.85, 0.95), index_ ? 0.55 : 0.15), line_(away, index_ ? 1.6 : 0.8) * drawn);
    if (sea) {
      c = mix(vec3(0.0, 0.14, 0.22), vec3(0.0, 0.03, 0.09), depth);
      float lane = abs(fract(p.y / max(4.0, u_spacing * 0.5)) - 0.5) * max(4.0, u_spacing * 0.5);
      c = mix(c, vec3(0.05, 0.55, 0.68), line_(lane, 0.5) * 0.45);
    }
    c = mix(c, vec3(0.12, 0.93, 1.0), shore);
  } else {
    // The strata of 1815: each wash is strongest at the foot of its bed and fades upward.
    float bed = floor(level), rest = fract(level);
    c = mix(paper, stratum(bed * 3.0 + 1.0), mix(1.0, 0.25, smoothstep(0.0, 0.9, rest)) * 0.95);
    c *= 0.95 + 0.1 * fbm(p / 23.0);
    c = mix(c, ink, line_(away, 0.6) * drawn * 0.55);
    if (sea) c = mix(vec3(0.80, 0.86, 0.85), paper, smoothstep(0.0, 0.5, depth));
    c = mix(c, ink, shore);
  }
  if (style != 3 && style != 5 && style != 8) c *= 1.0 + min(0.0, shadow) * (style == 0 ? 0.0 : 0.16);
  if (u_grid > 0.5) {
    float size = max(24.0, min(u_res.x, u_res.y) / 6.0);
    vec2 g = abs(fract((p - u_res * 0.5) / size + 0.5) - 0.5) * size;
    vec3 tint = style == 8 ? vec3(0.45, 0.20, 0.85) : style == 1 || style == 6 ? vec3(0.62, 0.25, 0.40) : ink;
    c = mix(c, tint, line_(min(g.x, g.y), 0.6) * 0.55);
  }
  // Paper that was folded, handled and has yellowed.
  float old = style == 8 ? 0.0 : u_age * (0.5 + 0.8 * fbm(p / 140.0));
  c = mix(c, c * vec3(0.93, 0.85, 0.68), clamp(old, 0.0, 1.0));
  return c * (1.0 + (noise(p * 0.9) - 0.5) * 0.05);
}`;

const filter = shaderFilter({
  name: "Survey Map",
  description: "Survey the picture as land, where bright is high, and draw it like a printed map",
  shader,
  finish,
  optionTypes: {
    style: {
      type: ENUM,
      default: "POPULAR",
      desc: "The kind of map. The colors are inspired by printed sheets, not measured",
      options: [
        {
          name: "Engraved hachures",
          value: "ENGRAVED",
          desc: "Strokes down each slope, as on the first British one-inch maps",
        },
        {
          name: "Popular touring map",
          value: "POPULAR",
          desc: "Orange contours, green woods and blue water, as on British maps of the 1920s",
        },
        {
          name: "Layer tints",
          value: "LAYERS",
          desc: "Green valleys and brown hills, as on Bartholomew's half-inch maps",
        },
        {
          name: "Swiss relief",
          value: "SWISS",
          desc: "Shaded mountains with cool shadows and drawn rock",
        },
        {
          name: "American quadrangle",
          value: "QUADRANGLE",
          desc: "Brown contours, every fifth one heavy, on white and green",
        },
        {
          name: "Lit contours",
          value: "TANAKA",
          desc: "White lines toward the light and black ones away from it, after Tanaka",
        },
        {
          name: "Sea chart",
          value: "CHART",
          desc: "Buff land and blue shallows. Raise Water to see more of the sea",
        },
        {
          name: "Geological map",
          value: "GEOLOGY",
          desc: "Hand-colored strata, dark at the foot, after William Smith's map of 1815",
        },
        { name: "Neon contours", value: "NEON", desc: "Pink contours that glow on violet black" },
      ],
    },
    contours: {
      type: RANGE,
      range: [3, 40],
      step: 1,
      default: 14,
      desc: "How many contours lie between the water and the highest ground",
    },
    smooth: {
      type: RANGE,
      label: "Smoothing",
      range: [1, 24],
      step: 0.5,
      default: 6,
      desc: "How much small detail the surveyor leaves out, in pixels",
    },
    relief: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.8,
      desc: "Strength of the hill shading or the hachures",
    },
    spacing: {
      type: RANGE,
      range: [6, 30],
      step: 1,
      default: 12,
      label: "Symbol size",
      desc: "Size of the hachures and trees",
    },
    water: {
      type: RANGE,
      range: [0, 0.8],
      step: 0.01,
      default: 0.18,
      desc: "What is darker than this lies under water",
    },
    woods: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.35,
      desc: "How far up from the water the woods reach",
    },
    grid: { type: BOOL, default: false, desc: "Rule the sheet into squares" },
    age: { type: RANGE, range: [0, 1], step: 0.05, default: 0.15, desc: "How yellow the paper is" },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
