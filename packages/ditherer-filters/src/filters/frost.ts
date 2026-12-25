import { BOOL, COLOR, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
/** Feathers: ridges that branch off at 60 degrees, smaller each time. */
float feather(vec2 q) {
  float sum = 0.0, weight = 0.55;
  for (int i = 0; i < 4; i++) {
    vec2 bent = q + (vec2(noise(q * 1.3), noise(q * 1.3 + 9.0)) - 0.5) * 0.9;
    float spine = abs(fract(bent.x) - 0.5) * 2.0;
    float barb = abs(fract(bent.y * 2.0 + spine * 1.7) - 0.5) * 2.0;
    sum += weight * max(pow(1.0 - spine, 5.0), pow(1.0 - barb, 3.0) * (1.0 - spine * 0.6));
    q = turn(1.0472) * q * 1.9 + 4.7;
    weight *= 0.62;
  }
  return sum;
}
vec3 shade(vec2 p) {
  vec2 near = min(p, u_res - p) / min(u_res.x, u_res.y);
  float reach = u_fromDark > 0.5 ? lum(area(p, u_size * 0.2)) : min(near.x, near.y) * 2.0;
  vec2 q = p / u_size;
  // Each patch of crystals grows in its own direction.
  float patch_ = floor(noise(q * 0.7 + 3.0) * 6.0);
  vec2 local = turn(patch_ * 1.0472 + 0.3) * q;
  float f = feather(local);
  float e = 1.5 / u_size;
  vec2 slope = vec2(feather(local + vec2(e, 0)) - f, feather(local + vec2(0, e)) - f) / e;
  float edge = reach + (0.5 - f) * 0.35 + (fbm(q * 1.5) - 0.5) * 0.4;
  float ice = (1.0 - smoothstep(u_amount * 1.25 - 0.3, u_amount * 1.25, edge)) * step(0.005, u_amount);
  vec3 through = area(p + slope * u_refraction * 0.12 * ice, 1.0 + 9.0 * ice);
  float glint = clamp(dot(slope, vec2(-0.09, -0.11)), -0.25, 0.6);
  vec3 c = mix(through, u_ice, ice * u_white * (0.35 + 0.85 * f));
  return c + ice * glint * 0.4;
}`;

const filter = shaderFilter({
  name: "Frost",
  description: "Grow ice crystals over the picture from the edges in",
  shader,
  optionTypes: {
    amount: {
      type: RANGE,
      range: [0, 1],
      step: 0.01,
      default: 0.5,
      desc: "How far the ice has grown",
    },
    size: {
      type: RANGE,
      range: [20, 200],
      step: 5,
      default: 80,
      desc: "Size of the crystals in pixels",
    },
    refraction: {
      type: RANGE,
      range: [0, 40],
      step: 1,
      default: 12,
      desc: "How strongly the ice bends the picture",
    },
    white: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.55,
      label: "Whiteness",
      desc: "How white the ice is",
    },
    fromDark: {
      type: BOOL,
      default: false,
      label: "Grow on dark parts",
      desc: "Grow on the dark parts of the picture instead of from the edges",
    },
    ice: { type: COLOR, default: [222, 238, 250], desc: "Color of the ice" },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
