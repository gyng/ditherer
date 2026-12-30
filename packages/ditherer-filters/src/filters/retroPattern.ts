import { ENUM, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
float within(float d, float r) { return clamp(r - d + 0.5, 0.0, 1.0); }
float segment(vec2 p, vec2 a, vec2 b) {
  vec2 d = b - a;
  return length(p - a - d * clamp(dot(p - a, d) / dot(d, d), 0.0, 1.0));
}
/** A squiggle along x with round ends. */
float squiggle(vec2 p, float s) {
  float x = clamp(p.x, -s * 0.36, s * 0.36);
  float y = sin(x / s * 17.0) * s * 0.09;
  return length(p - vec2(x, y)) * (abs(p.x) < s * 0.36 ? 0.72 : 1.0);
}
float zigzag(float x) { return abs(fract(x) - 0.5) * 4.0 - 1.0; }

vec3 shade(vec2 p) {
  int style = int(u_style + 0.5);
  float s = max(8.0, u_size);
  float l = clamp((lum(area(p, 3.0)) - 0.5) * u_contrast + 0.5, 0.0, 1.0);
  float band = min(3.0, floor(l * 4.0));
  vec3 c;
  if (style == 0) {
    // Laminate of the 1980s: a pattern for each tone, and confetti in between.
    vec3 black = vec3(0.07), white = vec3(0.97, 0.96, 0.93);
    vec2 base = floor(p / s);
    vec2 d = p - (base + 0.5) * s;
    float draw_ = hash(base + 7.0);
    vec2 e = turn(draw_ * 6.283) * d;
    if (band < 1.0) {
      c = black;
      c = mix(c, vec3(1.0, 0.36, 0.55), within(squiggle(e, s), s * 0.06) * step(0.35, draw_));
      c = mix(c, vec3(0.10, 0.78, 0.78), within(length(e), s * 0.15) * step(draw_, 0.35));
    } else if (band < 2.0) {
      c = mix(vec3(0.05, 0.62, 0.68), vec3(0.45, 0.28, 0.75), step(0.5, hash(floor(p / (s * 5.0)) + 3.0)));
      float stripe = abs(fract((p.x + p.y) / (s * 0.5)) - 0.5) * s * 0.354;
      c = mix(c, black, within(stripe, s * 0.045));
    } else if (band < 3.0) {
      c = mix(vec3(1.0, 0.55, 0.62), vec3(1.0, 0.80, 0.22), step(0.5, hash(floor(p / (s * 6.0)) + 1.0)));
      vec2 g = p / (s * 0.5);
      g.x += mod(floor(g.y), 2.0) * 0.5;
      c = mix(c, black, within(length(fract(g) - 0.5) * s * 0.5, s * 0.075));
    } else {
      c = white;
      float kind = floor(draw_ * 5.0);
      float far = kind < 1.0 ? squiggle(e, s) - s * 0.05
        : kind < 2.0 ? max(abs(e.x) * 0.866 + e.y * 0.5, -e.y) - s * 0.14
        : kind < 3.0 ? abs(length(e) - s * 0.16) - s * 0.04 : 1e3;
      vec3 tint = kind < 1.0 ? vec3(0.05, 0.66, 0.70) : kind < 2.0 ? vec3(1.0, 0.42, 0.42) : vec3(0.96, 0.72, 0.10);
      c = mix(c, tint, within(far, 0.0));
    }
  } else if (style == 1) {
    // Paper cup of the 1990s: a rough teal brush with a purple scribble over it.
    c = vec3(0.975, 0.975, 0.965);
    vec2 q = turn(0.24) * p;
    float row = floor(q.y / s);
    float along = q.x / s + hash(vec2(row, 4.0)) * 9.0;
    float y = (fract(q.y / s) - 0.5) * s;
    float ink = 1.0 - l;
    float bristle = noise(vec2(q.x / s * 1.3, q.y * 0.9)) * 0.6 + noise(vec2(q.x / s * 4.0, q.y * 0.45)) * 0.4;
    float edge = s * (ink * 0.95 - 0.06) * 0.62 + zigzag(along * 1.1) * s * 0.10 * min(1.0, ink * 3.0);
    float brush = within(abs(y), edge) * smoothstep(0.20, 0.42, bristle + ink * 0.35);
    c = mix(c, mix(vec3(0.02, 0.70, 0.72), vec3(0.0, 0.52, 0.60), ink), brush);
    float line_ = abs(y - zigzag(along * 2.3 + noise(vec2(along, row)) * 0.5) * s * 0.2 * (0.6 + 0.4 * ink)) * 0.42;
    c = mix(c, vec3(0.38, 0.16, 0.58), within(line_, s * 0.085 * smoothstep(0.35, 0.95, ink)) * step(0.3, ink));
  } else if (style == 3) {
    // Fans of the 1920s: gold arcs on black, more of them where the picture is bright.
    vec3 black = vec3(0.05, 0.055, 0.075), gold = vec3(0.86, 0.68, 0.32);
    float t = s * 1.6, d = 1e5;
    // The lowest row in front hides the ones behind it.
    for (int i = 0; i < 2; i++) {
      float row = floor(p.y / (t * 0.25)) + 2.0 - float(i);
      float x = p.x / t + 0.5 * mod(row, 2.0);
      vec2 e = vec2((fract(x) - 0.5) * t, p.y - row * t * 0.25);
      if (length(e) <= t * 0.5) { d = length(e) / (t * 0.5); break; }
    }
    float arcs = 1.0 + floor(l * 4.99);
    float ring = abs(fract(d * arcs + 0.5) - 0.5) / arcs * t * 0.5;
    if (d > 1.0) ring = 0.0;
    float line_ = within(ring, t * mix(0.012, 0.045, l));
    c = mix(mix(black, vec3(0.04, 0.24, 0.25), smoothstep(0.25, 0.7, l)), gold * mix(0.55, 1.12, l), line_);
  } else if (style == 4) {
    // Diner counter of the 1950s: overlapping boomerang outlines on pastel laminate.
    vec3 ground = band < 1.0 ? vec3(0.17, 0.20, 0.23) : band < 2.0 ? vec3(0.36, 0.70, 0.68)
      : band < 3.0 ? vec3(0.96, 0.66, 0.66) : vec3(0.985, 0.95, 0.86);
    c = ground;
    for (int i = 0; i < 3; i++) {
      float k = float(i), t = s * 1.7;
      vec2 g = turn(0.5 + k * 1.1) * p / t + k * 3.7;
      vec2 base = floor(g);
      float draw_ = hash(base + k * 13.0);
      vec2 e = turn(draw_ * 6.283) * (fract(g) - 0.5) * t;
      vec2 tip = vec2(0.0, 0.10) * t;
      float far = min(segment(e, vec2(-0.24, -0.12) * t, tip), segment(e, vec2(0.24, -0.12) * t, tip)) - t * 0.085;
      vec3 tint = band < 1.0 ? (k < 1.0 ? vec3(0.93, 0.42, 0.45) : k < 2.0 ? vec3(0.45, 0.78, 0.75) : vec3(0.80, 0.80, 0.76))
        : (k < 1.0 ? ground * 0.62 : k < 2.0 ? mix(ground, vec3(1.0), 0.65) : vec3(0.20, 0.22, 0.25));
      c = mix(c, tint, within(abs(far), t * 0.02 + 0.35));
    }
  } else if (style == 5) {
    // Op art of the 1960s: black and white bands that swell with the tone and bend with it.
    vec2 q = p + vec2(0.0, sin(p.x / (s * 3.4)) * s * 0.9 + sin(p.x / (s * 1.7) + p.y / (s * 6.0)) * s * 0.35);
    float wide = lum(area(p, s * 0.613));
    float wave = abs(fract((q.y + (wide - 0.5) * s * 2.2) / s) - 0.5) * s;
    c = mix(vec3(0.03), vec3(0.98), within(wave, s * 0.5 * mix(0.10, 0.92, l)));
  } else if (style == 6) {
    // Wallpaper of the 1970s: nested round squares, whose rings take turns with the tone.
    float t = s * 2.2;
    vec2 g = p / t;
    g.x += 0.5 * mod(floor(g.y), 2.0);
    vec2 e = abs(fract(g) - 0.5) * 2.0;
    float d = length(max(e - 0.45, 0.0)) / 0.55 * 0.62 + min(max(e.x, e.y), 0.45) / 0.45 * 0.38;
    float ring = min(3.0, floor(d * 4.0));
    float pick = mod(ring + band, 4.0);
    vec3 dark = pick < 1.0 ? vec3(0.22, 0.11, 0.07) : pick < 2.0 ? vec3(0.44, 0.20, 0.09) : pick < 3.0 ? vec3(0.62, 0.27, 0.09) : vec3(0.36, 0.33, 0.12);
    vec3 pale = pick < 1.0 ? vec3(0.98, 0.89, 0.70) : pick < 2.0 ? vec3(0.95, 0.70, 0.24) : pick < 3.0 ? vec3(0.93, 0.50, 0.16) : vec3(0.74, 0.68, 0.32);
    c = mix(dark, pale, smoothstep(0.25, 0.75, l));
  } else {
    // Arcade carpet of the 1990s: fluorescent shapes on black, bright under ultraviolet light.
    c = vec3(0.045, 0.03, 0.09) + 0.02 * noise(p * 0.8);
    float shine = smoothstep(0.05, 0.75, l);
    for (int i = 0; i < 3; i++) {
      float k = float(i), t = s * (1.0 + 0.55 * k);
      vec2 g = turn(0.4 + k * 0.9) * p / t + k * 5.3;
      vec2 base = floor(g);
      float draw_ = hash(base + k * 17.0);
      vec2 e = turn(draw_ * 6.283) * (fract(g) - 0.5) * t;
      float kind = floor(hash(base + 31.0 + k) * 4.0);
      float far = kind < 1.0 ? squiggle(e, t) - t * 0.035
        : kind < 2.0 ? abs(length(e) - t * 0.2) - t * 0.03
        : kind < 3.0 ? min(segment(e, vec2(-0.2, -0.2) * t, vec2(0.0, 0.05) * t), segment(e, vec2(0.0, 0.05) * t, vec2(0.05, -0.12) * t)) - t * 0.03
        : max(abs(e.x) * 0.866 + e.y * 0.5, -e.y) - t * 0.12;
      if (kind > 2.5) far = abs(far) - t * 0.022;
      float pick = fract(draw_ * 7.3) * 5.0;
      vec3 tint = pick < 1.0 ? vec3(1.0, 0.12, 0.62) : pick < 2.0 ? vec3(0.10, 0.95, 0.90)
        : pick < 3.0 ? vec3(0.98, 0.95, 0.15) : pick < 4.0 ? vec3(0.42, 1.0, 0.25) : vec3(1.0, 0.45, 0.08);
      c = mix(c, tint * mix(0.16, 1.0, shine), within(far, t * 0.03 * shine) );
      c += tint * exp(-max(far, 0.0) * 6.0 / t) * 0.22 * shine * shine;
    }
    c = mix(c, vec3(0.30, 0.10, 0.62), 0.45 * shine * (1.0 - smoothstep(0.0, 0.5, max(c.r, max(c.g, c.b)))));
  }
  return mix(c, c * mix(vec3(1.0), src(p) * 1.4, 0.85), u_photo);
}`;

const filter = shaderFilter({
  name: "Retro Pattern",
  description: "Draw the tones of the picture with patterns of the 1920s to the 1990s",
  shader,
  optionTypes: {
    style: {
      type: ENUM,
      default: "LAMINATE",
      desc: "Where the pattern is from",
      options: [
        {
          name: "Eighties laminate",
          value: "LAMINATE",
          desc: "Squiggles, dots, stripes and confetti, after the Memphis group",
        },
        {
          name: "Paper cup",
          value: "CUP",
          desc: "Teal brush strokes and purple scribbles, as on cups of the 1990s",
        },
        {
          name: "Arcade carpet",
          value: "CARPET",
          desc: "Fluorescent shapes on black, as on the floors of bowling alleys",
        },
        { name: "Deco fans", value: "FANS", desc: "Gold arcs on black, as on walls of the 1920s" },
        {
          name: "Diner counter",
          value: "BOOMERANG",
          desc: "Boomerang outlines on pastel laminate of the 1950s",
        },
        {
          name: "Op art",
          value: "OPART",
          desc: "Black and white bands that seem to move, after the 1960s",
        },
        {
          name: "Seventies wallpaper",
          value: "WALLPAPER",
          desc: "Nested rounded squares in orange, gold and brown",
        },
      ],
    },
    size: {
      type: RANGE,
      range: [8, 80],
      step: 1,
      default: 20,
      desc: "Size of the pattern in pixels",
    },
    contrast: { type: RANGE, range: [0.5, 2.5], step: 0.05, default: 1.3, desc: "Contrast" },
    photo: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0,
      label: "Picture colors",
      desc: "How much of the colors of the picture shows through",
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
