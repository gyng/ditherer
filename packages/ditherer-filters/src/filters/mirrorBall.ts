import { RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 shade(vec2 p) {
  float r = u_size * min(u_res.x, u_res.y) * 0.5;
  vec2 mid = u_res * vec2(u_x, u_y), d = (p - mid) / r;
  float far = length(d);
  float spin = u_time * 0.35;
  if (far < 1.0) {
    vec3 n = vec3(d, sqrt(1.0 - far * far));
    // An odd number of rows has one across the middle, not half a row at each pole.
    float middle = 0.5 * mod(u_tiles, 2.0);
    float row = asin(clamp(n.y, -1.0, 1.0)) / PI * u_tiles + middle;
    float lat = (floor(row) + 0.5 - middle) / u_tiles * PI;
    float around = max(3.0, floor(2.0 * u_tiles * cos(lat)));
    float col = (atan(n.x, n.z) + spin) / (2.0 * PI) * around;
    float lon = (floor(col) + 0.5) / around * 2.0 * PI - spin;
    vec2 cell = vec2(mod(floor(col), around), floor(row));
    // A mirror is flat, so all of it looks nearly the same way. None sits quite straight.
    vec2 crooked = (hash2(cell + 3.0) - 0.5) * 0.14;
    vec3 flat_ = vec3(cos(lat) * sin(lon + crooked.x), sin(lat + crooked.y), cos(lat) * cos(lon + crooked.x));
    vec3 look = reflect(vec3(d * 0.12, -1.0), normalize(mix(flat_, n, 0.12)));
    vec2 at = u_res * (0.5 + 0.5 * look.xy * vec2(0.98, 0.98));
    if (look.z < 0.0) at = u_res * (0.5 + 0.5 * normalize(look.xy + 1e-4) * (2.0 - length(look.xy)) * 0.7);
    seen = 1.0;
    vec3 c = src(at) * (0.35 + 0.75 * max(flat_.z, 0.0));
    vec3 lamp = normalize(vec3(-0.45, -0.65, 0.62));
    float hit = max(dot(flat_, lamp), 0.0);
    c += pow(hit, 26.0) * 1.1 + pow(hit, 5.0) * 0.12;
    c += step(0.975, hash(cell + floor(u_time * 5.0))) * 0.5 * max(flat_.z, 0.0);
    vec2 f = vec2(fract(col), fract(row)), size = vec2(2.0 * PI * r * cos(lat) / around * max(cos(lon), 0.1), PI * r / u_tiles * max(cos(lat), 0.1));
    vec2 gap = min(f, 1.0 - f) * size;
    c *= mix(0.2, 1.0, smoothstep(0.2, 1.2, min(gap.x, gap.y)));
    return mix(c, vec3(0.02), smoothstep(1.0 - 1.5 / r, 1.0, far));
  }
  vec3 c = src(p) * (1.0 - u_dim * 0.75);
  // Each mirror throws its own spot on the wall, and they all wander together.
  float light = 0.0;
  vec3 tint = vec3(0.0);
  vec2 w = d * 1.7;
  float a = atan(w.y, w.x) + spin * 0.7, ring = length(w) * 2.1;
  for (int k = -1; k <= 1; k++) {
    float line = floor(ring) + float(k), many = floor(6.0 + line * 6.0);
    float step_ = (a / (2.0 * PI)) * many + hash(vec2(line, 4.0));
    vec2 cell = vec2(mod(floor(step_), many), line);
    vec2 off = vec2((fract(step_) - 0.5) / many * 2.0 * PI * ring, ring - line - 0.5) - (hash2(cell) - 0.5) * 0.4;
    float s = smoothstep(0.24, 0.12, max(abs(off.x) * 0.9, abs(off.y))) * step(hash(cell + 8.0), 0.75);
    light += s;
    tint += s * (0.5 + 0.5 * cos(hash(cell + 2.0) * 6.28 + vec3(0.0, 2.1, 4.2)));
  }
  return c + u_spots * mix(vec3(light), tint, 0.55) * (0.15 + 0.85 * src(p)) * 1.1;
}`;

const filter = shaderFilter({
  name: "Mirror Ball",
  description:
    "A ball of little mirrors that shows the picture in pieces and throws spots of light",
  shader,
  animated: true,
  optionTypes: {
    size: { type: RANGE, range: [0.1, 1.6], step: 0.05, default: 0.8, desc: "Size of the ball" },
    tiles: {
      type: RANGE,
      range: [6, 60],
      step: 1,
      default: 22,
      label: "Mirrors",
      desc: "Rows of mirrors",
    },
    x: {
      type: RANGE,
      range: [0, 1],
      step: 0.01,
      default: 0.5,
      label: "Place across",
      desc: "Place of the ball",
    },
    y: {
      type: RANGE,
      range: [0, 1],
      step: 0.01,
      default: 0.5,
      label: "Place down",
      desc: "Place of the ball",
    },
    spots: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.6,
      label: "Light spots",
      desc: "Light on the wall",
    },
    dim: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.6,
      label: "Dark room",
      desc: "How dark the room is",
    },
    speed: {
      type: RANGE,
      range: [0, 3],
      step: 0.1,
      default: 1,
      desc: "How fast it turns",
      rate: true,
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
