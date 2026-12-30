import { COLOR, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
/** The average of a box, and how much its parts differ. */
vec4 patch_(vec2 low, vec2 high_) {
  vec3 sum = vec3(0.0);
  float least = 1.0, most = 0.0;
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) {
    vec3 c = src(mix(low, high_, (vec2(x, y) + 0.5) / 4.0));
    float l = lum(c);
    sum += c; least = min(least, l); most = max(most, l);
  }
  return vec4(sum / 16.0, most - least);
}
vec3 shade(vec2 p) {
  vec2 low = vec2(0.0), high_ = u_res;
  float name_ = u_seed + 1.0;
  float line_ = 1e5;
  vec4 box = patch_(low, high_);
  // Cut each plane in two unequal parts, until it is plain or small.
  for (int i = 0; i < 14; i++) {
    vec2 size = high_ - low;
    if (max(size.x, size.y) < u_smallest * 1.6) break;
    if (i > 2 && box.a < u_plain) break;
    float at = mix(0.28, 0.72, hash(vec2(name_, 3.7)));
    bool upright = size.x * (0.75 + 0.5 * hash(vec2(name_, 9.1))) > size.y;
    float cut = floor(upright ? mix(low.x, high_.x, at) : mix(low.y, high_.y, at)) + 0.5;
    float where_ = upright ? p.x : p.y;
    line_ = min(line_, abs(where_ - cut));
    bool after = where_ > cut;
    if (upright) { if (after) low.x = cut; else high_.x = cut; }
    else { if (after) low.y = cut; else high_.y = cut; }
    name_ = mod(name_ * 2.0 + (after ? 1.0 : 0.0), 4093.0);
    box = patch_(low, high_);
  }
  vec3 c = box.rgb;
  float l = lum(c), most = max(c.r, max(c.g, c.b)), least = min(c.r, min(c.g, c.b));
  float strong = (most - least) / max(most, 0.08);
  float draw_ = hash(vec2(name_, 21.3));
  vec3 fill_ = l > 0.62 ? u_white : l > 0.36 ? mix(u_white, vec3(0.78, 0.81, 0.84), 0.75) : l > 0.13 ? vec3(0.62, 0.65, 0.68) : u_black;
  if (strong * 0.75 + u_color * 0.9 - 0.45 > draw_ * 0.6 && l > 0.06) {
    float blue = c.b - max(c.r, c.g) * 0.92;
    fill_ = blue > 0.0 ? u_blue : c.g > c.r * 0.72 && c.g > c.b ? u_yellow : u_red;
  }
  // Paint laid on by hand is never quite even.
  fill_ *= 1.0 + (fbm(p * vec2(0.03, 0.35)) - 0.5) * 0.05;
  return mix(fill_, u_black, clamp(u_line * 0.5 - line_ + 0.5, 0.0, 1.0) * min(u_line, 1.0));
}`;

const filter = shaderFilter({
  name: "Neoplastic Grid",
  description: "Reduce the picture to upright planes of primary color between black lines",
  shader,
  optionTypes: {
    smallest: {
      type: RANGE,
      range: [12, 200],
      step: 2,
      default: 34,
      label: "Smallest plane",
      desc: "Where to stop cutting, in pixels",
    },
    plain: {
      type: RANGE,
      range: [0.02, 0.8],
      step: 0.02,
      default: 0.3,
      label: "Calm",
      desc: "How much a plane may differ within before it is cut again. Higher leaves larger planes",
    },
    line: { type: RANGE, range: [0, 24], step: 1, default: 6, desc: "Width of the black lines" },
    color: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.35,
      desc: "How readily a plane takes red, yellow or blue instead of white or gray",
    },
    seed: { type: RANGE, range: [0, 99], step: 1, default: 12, desc: "Another composition" },
    red: { type: COLOR, default: [204, 42, 32], desc: "Red" },
    yellow: { type: COLOR, default: [242, 200, 48], desc: "Yellow" },
    blue: { type: COLOR, default: [28, 70, 148], desc: "Blue" },
    white: { type: COLOR, default: [238, 236, 226], desc: "White" },
    black: { type: COLOR, default: [22, 22, 24], desc: "Black, for lines and the darkest planes" },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
