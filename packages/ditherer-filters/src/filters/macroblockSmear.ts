import { BOOL, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
/** Where the motion of a block says that its pixels came from, since the last whole picture. */
vec2 motion(vec2 block, float age, float gop) {
  vec2 flow = vec2(noise(block * 0.13 + gop * 5.0), noise(block * 0.13 + 40.0 + gop * 5.0)) - 0.5;
  vec2 own = hash2(block + gop * 3.0) - 0.5;
  // Codecs store whole quarters of a pixel, and most blocks move with their neighbors.
  return floor((flow * 7.0 + own * 0.8) * age * u_drag * 4.0 + 0.5) / 4.0;
}
vec3 yuv(vec3 c) {
  return vec3(dot(c, vec3(0.299, 0.587, 0.114)), dot(c, vec3(-0.169, -0.331, 0.5)), dot(c, vec3(0.5, -0.419, -0.081)));
}
vec3 rgb(vec3 y) { return vec3(y.x + 1.402 * y.z, y.x - 0.344 * y.y - 0.714 * y.z, y.x + 1.772 * y.y); }
vec3 shade(vec2 p) {
  float clock = floor(u_time * 25.0) + 14.0;
  float gop = floor(clock / 48.0), age = mod(clock, 48.0) / 14.0;
  vec2 block = floor(p / u_block);
  // Losses come in slices: runs of blocks along a row.
  vec2 slice = vec2(floor((block.x + floor(hash(vec2(block.y, gop)) * 9.0)) / 9.0), block.y);
  float lost = step(1.13 * (1.0 - u_damage), 0.55 * hash(slice + gop * 11.0) + 0.45 * noise(block * vec2(0.09, 0.2) + gop * 9.0) + 0.12);
  if (lost < 0.5) return src(p);
  vec2 q = p;
  // Each step carries on from where the last one left off, so shapes smear out.
  for (int i = 0; i < 4; i++) q += motion(floor(q / u_block), age * 0.5, gop) * u_block * 0.5;
  seen = raw(q).a;
  vec3 c = yuv(src(q));
  // The color is kept at half the size, and its last blocks are often gone.
  float half_ = u_block * 0.5;
  vec3 coarse = yuv(area((floor(q / half_) + 0.5) * half_, half_));
  c.yz = mix(c.yz, coarse.yz, 0.85) * (1.0 + 0.7 * u_color * hash(slice + 21.0));
  float off = hash(slice + 31.0 + gop);
  if (off > 0.86) c.yz = mix(c.yz, vec2(off - 0.93, hash(slice) - 0.5) * 0.8, u_color);
  // What is left of the detail is a few coarse waves in each block.
  vec2 f = (fract(p / u_block) - 0.5) * PI * 2.0;
  float kind = hash(block + gop);
  c.x += u_ringing * 0.09 * (kind > 0.6 ? cos(f.x * 2.0) : kind > 0.35 ? cos(f.y * 1.5) : 0.0) * step(0.5, hash(block + 3.0));
  if (u_blend > 0.5) c.x = mix(c.x, yuv(src(p)).x, 0.25);
  return rgb(c);
}`;

const filter = shaderFilter({
  name: "Macroblock Smear",
  description:
    "A damaged video stream: blocks slide along old motion and drag the picture with them",
  shader,
  animated: true,
  optionTypes: {
    damage: {
      type: RANGE,
      range: [0, 1],
      step: 0.01,
      default: 0.5,
      desc: "How much of the stream is lost",
    },
    drag: { type: RANGE, range: [0, 3], step: 0.05, default: 1, desc: "How far blocks slide" },
    block: { type: RANGE, range: [4, 64], step: 4, default: 16, desc: "Size of a block in pixels" },
    color: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.5,
      label: "Wrong colors",
      desc: "Lost color",
    },
    ringing: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.5,
      desc: "Coarse waves in the blocks",
    },
    blend: {
      type: BOOL,
      default: false,
      label: "New picture bleeds in",
      desc: "Mix the undamaged picture back in",
    },
    speed: {
      type: RANGE,
      range: [0, 3],
      step: 0.1,
      default: 1,
      desc: "How fast the damage grows",
      rate: true,
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
