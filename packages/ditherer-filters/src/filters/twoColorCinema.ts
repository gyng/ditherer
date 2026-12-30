import { RANGE } from "../constants/controlTypes";
import { historyPass } from "../utils/historyPass";
import { logFilterBackend } from "../utils/index";
import { defineFilter, type FilterCanvas } from "./types";

export const shader = `
vec3 shade(vec2 p) {
  // Black and white frames taken in turn through a red and a green filter. The two of a pair
  // are a moment apart, so what moves between them parts into its colors.
  bool redNow = mod(u_frame, 2.0) < 0.5;
  vec3 now = toLight(at(p).rgb);
  vec3 before = toLight(was(p).rgb);
  vec3 first = redNow ? now : before;
  vec3 second = redNow ? before : now;
  float red = dot(first, vec3(0.80, 0.19, 0.01));
  float green = dot(second, vec3(0.06, 0.74, 0.20));
  // The projector lights them through the same filters. No blue is left, and white is warm.
  vec3 screen = red * vec3(0.93, 0.16, 0.05) + green * vec3(0.05, 0.80, 0.62);
  float gray = 0.5 * (red + green);
  screen = mix(vec3(gray), screen, u_color);
  // Each color is dark while the other is shown.
  float turn = redNow ? 1.0 : -1.0;
  screen *= 1.0 + u_flicker * 0.5 * turn * vec3(1.0, -1.0, -1.0);
  return toScreen(screen);
}`;

export const optionTypes = {
  color: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 1,
    desc: "Strength of the two color filters",
  },
  flicker: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0,
    desc: "How much red and green take turns on the screen",
  },
};

export const defaults = {
  color: optionTypes.color.default,
  flicker: optionTypes.flicker.default,
};

type Options = Partial<typeof defaults> & {
  _frameIndex?: number;
  _prevInput?: Uint8ClampedArray | null;
};

export const values = (options: Options) => ({
  u_color: Number(options.color ?? defaults.color),
  u_flicker: Number(options.flicker ?? defaults.flicker),
});

const twoColorCinema = (input: FilterCanvas, options: Options = defaults) => {
  const output = historyPass(
    "twoColorCinema",
    shader,
    input,
    options._prevInput,
    values(options),
    Number(options._frameIndex ?? 0),
  );
  logFilterBackend("Two-Color Cinema", "WebGL2", "");
  return output;
};

export default defineFilter({
  name: "Two-Color Cinema",
  func: twoColorCinema,
  optionTypes,
  options: defaults,
  defaults,
  description:
    "Color film of 1908 in the manner of Kinemacolor: only red and green, which part at the edges of what moves",
  history: { prevInput: true },
  temporal: true,
  requiresGL: true,
});
