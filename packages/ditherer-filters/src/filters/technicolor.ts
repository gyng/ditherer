import { RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
/** What one of the three negatives sees, through its filter. */
float record(vec2 p, vec3 through) {
  vec3 c = pow(src(p), vec3(2.2));
  return clamp(dot(c, through), 0.0, 1.0);
}
vec3 shade(vec2 p) {
  vec2 weave = vec2(noise(vec2(u_time * 6.0, 1.0)), noise(vec2(u_time * 6.0, 9.0))) - 0.5;
  vec2 off = u_shift * vec2(0.8, 0.45) + weave * u_shift * 0.6;
  // Nearest sampling already moves by whole pixels. Resolve half-pixel
  // ties once so interpolation error cannot split a strip across a frame.
  off = floor(off + 0.5);
  // The strips are sharper in their color than the eye is.
  float red = record(p + off, vec3(1.18, -0.12, -0.06));
  float green = record(p, vec3(-0.12, 1.2, -0.08));
  float blue = record(p - off, vec3(-0.05, -0.12, 1.17));
  float key = record(p, vec3(0.3, 0.6, 0.1));
  vec3 density = -log(max(vec3(red, green, blue), 0.004)) / 2.3026;
  density = pow(density, vec3(1.0 + 0.25 * u_contrast)) * (0.85 + 0.35 * u_contrast);
  density += (vec3(fbm(p * 0.9 + u_time * 91.0), fbm(p * 0.9 + 50.0 + u_time * 77.0),
                   fbm(p * 0.9 + 90.0 + u_time * 63.0)) - 0.5) * u_grain * 0.22;
  density = max(density, 0.0);
  // Dyes are not pure: each takes a little of the light that is meant for the others.
  vec3 stop = density.r * vec3(1.0, 0.16, 0.05) + density.g * vec3(0.08, 1.0, 0.18)
            + density.b * vec3(0.02, 0.07, 1.0);
  // Prints are balanced so that equal amounts of the three make a gray.
  stop *= 1.18 / vec3(1.1, 1.23, 1.23);
  stop = mix(vec3(dot(stop, vec3(0.33))), stop, 0.9 + 0.55 * u_dye);
  stop += u_key * 0.35 * smoothstep(0.35, 0.0, key);
  vec3 c = pow(vec3(10.0), -max(stop, 0.0));
  return pow(c * vec3(1.0, 0.975, 0.93), vec3(1.0 / 2.2));
}`;

const filter = shaderFilter({
  name: "Technicolor",
  description:
    "Three black and white strips printed over each other in cyan, magenta and yellow dye",
  shader,
  animated: true,
  optionTypes: {
    dye: { type: RANGE, range: [0, 1], step: 0.05, default: 0.6, desc: "How rich the dyes are" },
    contrast: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.4,
      desc: "Contrast of the print",
    },
    shift: {
      type: RANGE,
      range: [0, 8],
      step: 0.25,
      default: 1,
      label: "Misregistration",
      desc: "How far the three strips are apart, in pixels",
    },
    key: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.5,
      label: "Gray print",
      desc: "Black and white print under the dyes, which deepens the shadows",
    },
    grain: { type: RANGE, range: [0, 1], step: 0.05, default: 0.35, desc: "Grain of the strips" },
    speed: {
      type: RANGE,
      range: [0, 3],
      step: 0.1,
      default: 1,
      desc: "Speed of the grain and the weave",
      rate: true,
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
