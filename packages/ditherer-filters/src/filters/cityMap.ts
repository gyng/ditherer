import { ENUM, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

// The first pass lays the streets: red is the height of the land, green the small streets, blue
// the main roads and alpha the motorways. The second pass colors them and adds the glow.
const motorway = `
/** Two motorways sweep past the blocks. How far the nearer is, and how far along it. */
vec2 motorway(vec2 p) {
  vec2 near_ = vec2(1e5, 0.0);
  for (int i = 0; i < 2; i++) {
    float k = float(i);
    vec2 d = turn(0.5 + k * 1.75 + u_seed * 0.13) * (p - u_res * (0.42 + 0.16 * k));
    float sway = min(u_res.x, u_res.y) * 0.16;
    float away = abs(d.y + sway * sin(d.x / (sway * 2.1) + k * 2.0 + u_seed)) * 0.85;
    if (away < near_.x) near_ = vec2(away, d.x);
  }
  return near_;
}`;

const shader = `${motorway}
float stroke_(float away, float width) { return clamp(0.5 + width * 0.5 - away, 0.0, 1.0); }

vec3 shade(vec2 p) {
  float sum = 0.0, all_ = 0.0;
  for (int i = 0; i < 40; i++) {
    float r = sqrt((float(i) + 0.5) / 40.0), a = float(i) * 2.39996;
    float w = exp(-3.0 * r * r);
    sum += lum(src(p + vec2(cos(a), sin(a)) * r * u_smooth * 2.4)) * w;
    all_ += w;
  }
  float h = sum / all_;

  // Streets bend a little, and the town is turned on its sheet.
  vec2 bend = vec2(noise(p / 170.0 + u_seed) - 0.5, noise(p / 170.0 + u_seed + 40.0) - 0.5);
  vec2 q = turn(0.32) * (p - u_res * 0.5 + bend * 110.0 * u_wander);
  float reach = length(u_res) * 0.5 + 60.0;
  vec2 low = vec2(-reach), top = vec2(reach);
  float name_ = u_seed + 1.0, small_ = 0.0, main_ = 0.0;
  // Cut the town into blocks. The first cuts are the main roads.
  for (int i = 0; i < 22; i++) {
    vec2 size = top - low;
    vec2 middle = turn(-0.32) * ((low + top) * 0.5) + u_res * 0.5;
    float bright = lum(area(middle, min(size.x, size.y) * 0.5));
    // Bright places are the busy ones.
    float least = u_block * mix(3.2, 0.7, smoothstep(0.1, 0.8, bright));
    if (max(size.x, size.y) < least * 1.7) break;
    float at = mix(0.36, 0.64, hash(vec2(name_, 3.7)));
    bool upright = size.x * (0.8 + 0.4 * hash(vec2(name_, 9.1))) > size.y;
    float cut = upright ? mix(low.x, top.x, at) : mix(low.y, top.y, at);
    float where_ = upright ? q.x : q.y;
    float away = abs(where_ - cut);
    if (i < 7) main_ = max(main_, stroke_(away, u_road * (i < 4 ? 1.7 : 1.2)));
    else small_ = max(small_, stroke_(away, u_road * 0.6));
    bool after = where_ > cut;
    if (upright) { if (after) low.x = cut; else top.x = cut; }
    else { if (after) low.y = cut; else top.y = cut; }
    name_ = mod(name_ * 2.0 + (after ? 1.0 : 0.0), 4093.0);
  }
  vec2 far = motorway(p);
  high = stroke_(far.x, u_road * 2.6);
  return vec3(h, small_, main_);
}`;

const finish = `${motorway}
float stroke_(float away, float width) { return clamp(0.5 + width * 0.5 - away, 0.0, 1.0); }
/** The height of the land. A byte holds it in steps, which the average of a few pixels hides. */
float land(vec2 p) {
  float sum = painted(p).r;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.7854;
    sum += painted(p + vec2(cos(a), sin(a)) * (i % 2 == 0 ? 3.0 : 1.7)).r;
  }
  return sum / 9.0;
}
/** Small streets, main roads and motorways, which stop at the water but for the last. */
vec3 roads(vec2 p) {
  vec4 k = painted(p);
  float dry = u_water < 0.001 ? 1.0 : smoothstep(-0.004, 0.004, k.r - u_water);
  return vec3(k.g * dry, k.b * dry, k.a);
}
vec3 finish(vec2 p) {
  int style = int(u_style + 0.5);
  vec4 k = painted(p);
  vec3 way = roads(p);
  float h = land(p);
  float slope = length(vec2(land(p + vec2(2.0, 0.0)) - land(p - vec2(2.0, 0.0)),
                            land(p + vec2(0.0, 2.0)) - land(p - vec2(0.0, 2.0)))) / 4.0;
  float shore = clamp(1.4 - abs(h - u_water) / max(slope, 0.0006), 0.0, 1.0) * step(0.001, u_water)
    // Flat ground at the height of the water is no shore.
    * smoothstep(0.0001, 0.0008, slope);
  float dry = u_water < 0.001 ? 1.0 : clamp(0.5 + (h - u_water) / max(slope, 0.0006), 0.0, 1.0);
  float up = clamp((h - u_water) / max(0.05, 1.0 - u_water), 0.0, 1.0);
  vec3 photo = area(p, 9.0);
  float green = smoothstep(0.03, 0.09, photo.g - max(photo.r, photo.b));
  float park = max(green, smoothstep(0.62, 0.66, noise(p / (u_block * 2.2) + u_seed + 9.0))) * dry;

  // The edge of a road, for the lines that map makers draw along it.
  vec3 wide = vec3(0.0), glow = vec3(0.0);
  float all_ = 0.0;
  for (int i = 0; i < 40; i++) {
    float r = sqrt((float(i) + 0.5) / 40.0), a = float(i) * 2.39996;
    vec2 to = vec2(cos(a), sin(a));
    float w = exp(-4.0 * r * r);
    glow += roads(p + to * r * (u_road * 5.0 + 4.0)) * w;
    all_ += w;
    if (i < 12) wide = max(wide, roads(p + to * 1.4));
  }
  glow /= all_;

  vec3 c;
  if (style == 0) {
    // Neon: hot pink streets on violet black, and cyan along the water.
    c = mix(vec3(0.055, 0.015, 0.11), vec3(0.42, 0.07, 0.46), up * up);
    c = mix(vec3(0.0, 0.05, 0.12) + vec3(0.0, 0.16, 0.22) * h / max(u_water, 0.05), c, dry);
    vec3 pink = vec3(1.0, 0.13, 0.58), violet = vec3(0.72, 0.18, 1.0), cyan = vec3(0.10, 0.92, 1.0);
    float power = mix(0.25, 1.15, smoothstep(0.0, 0.8, up)) * dry;
    c += (violet * glow.x * 0.7 + pink * glow.y * 1.5) * power * u_glow + cyan * glow.z * 0.9 * u_glow;
    c = mix(c, mix(violet, pink, 0.55), way.x * min(1.0, 0.35 + power * 0.6));
    c = mix(c, mix(pink, vec3(1.0, 0.86, 0.94), 0.35 * u_glow), way.y * min(1.0, 0.5 + power * 0.5));
    c = mix(c, mix(cyan, vec3(1.0), 0.4), way.z);
    c = mix(c, cyan, shore * 0.85 * (1.0 - way.z));
  } else if (style == 1) {
    // Pastel beach town: pink land, turquoise sea and white roads.
    c = mix(vec3(0.95, 0.60, 0.72), vec3(1.0, 0.85, 0.84), up);
    c = mix(c, vec3(0.62, 0.86, 0.74), park * 0.8);
    float bank = smoothstep(0.0, 0.10, u_water - h);
    c = mix(mix(vec3(0.99, 0.90, 0.72), mix(vec3(0.45, 0.86, 0.87), vec3(0.18, 0.66, 0.80), smoothstep(0.1, 0.5, u_water - h)), bank), c, dry);
    c = mix(c, vec3(1.0, 0.97, 0.95), way.x * 0.75);
    c = mix(c, vec3(1.0), way.y);
    c = mix(c, vec3(0.93, 0.20, 0.55), wide.z);
    c = mix(c, vec3(1.0, 0.78, 0.36), way.z);
  } else if (style == 2) {
    // Street atlas: black lines along yellow and orange roads, and gray building blocks.
    c = mix(vec3(0.80, 0.79, 0.77), vec3(0.97, 0.96, 0.93), smoothstep(0.1, 0.8, up));
    c = mix(c, vec3(0.66, 0.83, 0.58), park);
    c = mix(vec3(0.60, 0.79, 0.90), c, dry);
    c = mix(c, vec3(0.22, 0.42, 0.62), shore * 0.7);
    vec3 line_ = vec3(0.16, 0.15, 0.17);
    c = mix(c, line_, max(wide.x * 0.7, wide.y));
    c = mix(c, vec3(1.0), way.x);
    c = mix(c, vec3(0.99, 0.82, 0.25), way.y);
    c = mix(c, line_, wide.z);
    c = mix(c, vec3(0.16, 0.40, 0.72), way.z);
    vec2 g = abs(fract((p - u_res * 0.5) / (min(u_res.x, u_res.y) / 4.0) + 0.5) - 0.5) * min(u_res.x, u_res.y) / 4.0;
    c = mix(c, vec3(0.35, 0.55, 0.80), stroke_(min(g.x, g.y), 0.7) * 0.6);
  } else if (style == 4) {
    // Pop: pink motorways, cream land, parks full of squiggles and water that throws a shadow.
    vec3 navy = vec3(0.10, 0.11, 0.36), black = vec3(0.07);
    float s = max(9.0, u_road * 7.0);
    c = mix(vec3(0.985, 0.945, 0.82), vec3(0.985, 0.885, 0.62), step(0.62, noise(p / (u_block * 1.6) + u_seed + 60.0)));
    c = mix(c, vec3(0.465, 0.75, 0.58), step(0.5, park));
    vec2 cell_ = floor(p / s);
    float draw_ = hash(cell_ + u_seed);
    vec2 e = p - (cell_ + 0.5) * s - (vec2(hash(cell_ + 3.0), hash(cell_ + 8.0)) - 0.5) * s * 0.3;
    if (draw_ > 0.5) e = vec2(e.y, -e.x);
    float x = clamp(e.x, -s * 0.27, s * 0.27);
    float line_ = length(e - vec2(x, sin(x / s * 11.6) * s * 0.11)) * 0.85;
    c = mix(c, black, stroke_(line_, max(1.0, s * 0.10)) * step(0.5, park));
    vec2 fall = vec2(1.0, 1.3) * max(1.5, u_road * 1.1);
    float shade_ = max(1.0 - smoothstep(-0.0008, 0.0008, land(p - fall) - u_water),
                       1.0 - smoothstep(-0.0008, 0.0008, land(p - fall * 0.5) - u_water));
    c = mix(c, navy, shade_ * step(0.001, u_water));
    vec2 wave = p / (s * 1.5);
    float crest = abs(fract(wave.x) - 0.5) * 0.55 + wave.y;
    float ripple = abs(fract(crest) - 0.5) * s * 1.5 * 0.67;
    c = mix(mix(vec3(0.48, 0.72, 0.91), vec3(0.70, 0.86, 0.97), stroke_(ripple, max(0.8, s * 0.07))), c, dry);
    c = mix(c, black, shore);
    c = mix(c, vec3(0.20, 0.19, 0.24), wide.x * 0.75);
    c = mix(c, vec3(1.0), way.x);
    c = mix(c, black, wide.y);
    c = mix(c, vec3(0.965, 0.82, 0.25), way.y);
    c = mix(c, black, wide.z);
    c = mix(c, vec3(0.91, 0.50, 0.69), way.z);
    vec2 far = motorway(p);
    c = mix(c, navy, stroke_(far.x, max(0.8, u_road * 0.45)) * step(fract(far.y / (u_road * 6.0)), 0.6));
  } else {
    // Early web map: pale land, white streets, yellow roads and orange motorways.
    c = mix(vec3(0.86, 0.84, 0.79), vec3(0.955, 0.94, 0.91), smoothstep(0.05, 0.7, up));
    c = mix(c, vec3(0.78, 0.89, 0.66), park);
    c = mix(vec3(0.62, 0.74, 0.86), c, dry);
    c = mix(c, vec3(0.72, 0.70, 0.67), wide.x * 0.6);
    c = mix(c, vec3(0.80, 0.66, 0.30), wide.y);
    c = mix(c, vec3(1.0), way.x);
    c = mix(c, vec3(1.0, 0.94, 0.55), way.y);
    c = mix(c, vec3(0.74, 0.42, 0.12), wide.z);
    c = mix(c, vec3(0.99, 0.72, 0.31), way.z);
  }
  return c;
}`;

const filter = shaderFilter({
  name: "City Map",
  description: "Lay streets over the picture, busy where it is bright, with water in the dark",
  shader,
  finish,
  optionTypes: {
    style: {
      type: ENUM,
      default: "POP",
      desc: "The kind of map",
      options: [
        {
          name: "Neon",
          value: "NEON",
          desc: "Glowing pink streets on violet black, in the taste of the 1980s",
        },
        {
          name: "Pastel beach",
          value: "BEACH",
          desc: "Pink land, turquoise water and white roads",
        },
        {
          name: "Street atlas",
          value: "ATLAS",
          desc: "Outlined yellow roads and a grid, as in a glove box of the 1990s",
        },
        {
          name: "Early web map",
          value: "WEB",
          desc: "Pale land with yellow and orange roads, as online in the 2000s",
        },
        {
          name: "Pop",
          value: "POP",
          desc: "Pink motorways, squiggled parks and water that throws a shadow",
        },
      ],
    },
    block: {
      type: RANGE,
      range: [10, 80],
      step: 1,
      default: 20,
      label: "City block size",
      desc: "Size of the smallest blocks in pixels",
    },
    road: {
      type: RANGE,
      range: [1, 8],
      step: 0.25,
      default: 2,
      label: "Road width",
      desc: "Width of the roads in pixels",
    },
    wander: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.45,
      label: "Bends",
      desc: "How much the streets bend. 0 is a straight grid",
    },
    water: {
      type: RANGE,
      range: [0, 0.8],
      step: 0.01,
      default: 0.22,
      desc: "What is darker than this lies under water",
    },
    smooth: {
      type: RANGE,
      range: [1, 24],
      step: 0.5,
      default: 6,
      label: "Smoothing",
      desc: "How much small detail the shore leaves out, in pixels",
    },
    glow: {
      type: RANGE,
      range: [0, 1.5],
      step: 0.05,
      default: 0.9,
      visibleWhen: (options) => options.style === "NEON",
      desc: "How far the neon shines",
    },
    seed: { type: RANGE, range: [0, 99], step: 1, default: 4, desc: "Another town" },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
