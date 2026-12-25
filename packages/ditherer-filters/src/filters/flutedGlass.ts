import { ENUM, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 shade(vec2 p) {
  vec2 mid = u_res * 0.5;
  mat2 to = turn(radians(u_angle));
  vec2 q = to * (p - mid);
  float rib = floor(q.x / u_width), x = fract(q.x / u_width) * 2.0 - 1.0;
  // A rib is a lens: a full one turns what is behind it around.
  float bend = u_profile < 0.5 ? x : u_profile < 1.5 ? x * x * x : sign(x) * (1.0 - abs(x));
  float slope = u_profile < 0.5 ? x : u_profile < 1.5 ? x * x * x : x > 0.0 ? 0.6 : -0.6;
  vec3 c = vec3(0.0), all_ = vec3(0.0);
  for (int k = 0; k < 9; k++) {
    float t = (float(k) - 4.0) / 4.0;
    vec2 at = q + vec2(-bend * u_bend * u_width, t * u_frost * 14.0);
    at.x += (hash(p + float(k) * 9.0) - 0.5) * u_frost * 5.0;
    vec2 split = vec2(bend * u_split * 0.12 * u_width, 0.0);
    mat2 back = turn(-radians(u_angle));
    vec4 one = raw(back * (at - split) + mid), two = raw(back * at + mid), three = raw(back * (at + split) + mid);
    c += vec3(one.r * one.a, two.g * two.a, three.b * three.a);
    all_ += vec3(one.a, two.a, three.a);
  }
  c /= max(all_, 0.001);
  seen = all_.g / 9.0;
  float edge = 1.0 - abs(x);
  c *= 1.0 - 0.35 * u_shine * (1.0 - smoothstep(0.0, 0.22, edge));
  c += u_shine * (0.16 * smoothstep(0.16, 0.0, abs(slope + 0.55)) + 0.07 * smoothstep(0.1, 0.0, abs(slope - 0.72)));
  return c * (1.0 + 0.04 * (hash(vec2(rib, 2.0)) - 0.5));
}`;

const filter = shaderFilter({
  name: "Fluted Glass",
  description: "Look through a pane of ribbed glass that repeats and stretches what is behind it",
  shader,
  optionTypes: {
    width: {
      type: RANGE,
      range: [4, 200],
      step: 1,
      default: 36,
      label: "Rib width",
      desc: "In pixels",
    },
    bend: {
      type: RANGE,
      range: [-3, 3],
      step: 0.05,
      default: 1.1,
      desc: "How strongly a rib bends light",
    },
    profile: {
      type: ENUM,
      default: "ROUND",
      options: [
        { name: "Round", value: "ROUND" },
        { name: "Flat with soft edges", value: "FLAT" },
        { name: "Prisms", value: "PRISM", desc: "Two flat sides that meet in a ridge" },
      ],
      desc: "Shape of a rib",
    },
    angle: { type: RANGE, range: [-90, 90], step: 1, default: 0, desc: "Turn the ribs" },
    frost: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.15,
      desc: "How rough the glass is",
    },
    split: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.3,
      label: "Color fringes",
      desc: "Color split",
    },
    shine: { type: RANGE, range: [0, 1], step: 0.05, default: 0.6, desc: "Light on the ribs" },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
