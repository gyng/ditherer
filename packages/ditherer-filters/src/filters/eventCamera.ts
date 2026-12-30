import { ENUM, RANGE } from "../constants/controlTypes";
import { historyPass } from "../utils/historyPass";
import { logFilterBackend } from "../utils/index";
import { defineFilter, type FilterCanvas } from "./types";

export const shader = `
float brightness(vec3 c) { return log(lum(toLight(c)) + 0.004); }
vec3 shade(vec2 p) {
  // A pixel reports only that its light has changed by a set ratio since the last frame.
  vec2 shake = u_shake * vec2(0.8, 0.6);
  float change = brightness(at(p).rgb) - brightness(was(p - shake).rgb);
  // No two pixels have quite the same threshold, and a few fire for no reason.
  vec2 cell = floor(p);
  float limit = u_threshold * (1.0 + (hash(cell + 3.7) - 0.5) * 0.24);
  float events = min(3.0, floor(abs(change) / limit));
  float up = step(0.0, change);
  float stray = hash(cell + mod(u_frame, 509.0) * 17.3125);
  if (events < 1.0 && stray < u_noise * 0.02) {
    events = 1.0;
    up = step(stray, u_noise * 0.011);
  }
  float amount = events < 1.0 ? 0.0 : 0.55 + 0.15 * events;
  int look = int(u_colors + 0.5);
  if (look == 1) return mix(vec3(1.0), up > 0.5 ? vec3(0.05, 0.20, 0.85) : vec3(0.85, 0.08, 0.08), amount);
  if (look == 2) return mix(vec3(0.0), up > 0.5 ? vec3(0.20, 1.0, 0.35) : vec3(1.0, 0.20, 0.20), amount);
  return vec3(0.5 + (up - 0.5) * amount);
}`;

const COLORS = ["GRAY", "PAPER", "DARK"];

export const optionTypes = {
  threshold: {
    type: RANGE,
    range: [0.05, 1],
    step: 0.01,
    default: 0.28,
    desc: "How much the light must change. 0.28 is about a third more or a quarter less",
  },
  shake: {
    type: RANGE,
    range: [0, 6],
    step: 0.5,
    default: 1,
    desc: "Movement of the camera itself, in pixels. Without any, a still picture is empty",
  },
  noise: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.2,
    desc: "Pixels that fire at random",
  },
  colors: {
    type: ENUM,
    default: "GRAY",
    desc: "How brighter and darker are shown",
    options: [
      { name: "White and black on gray", value: "GRAY" },
      { name: "Blue and red on white", value: "PAPER" },
      { name: "Green and red on black", value: "DARK" },
    ],
  },
};

export const defaults = {
  threshold: optionTypes.threshold.default,
  shake: optionTypes.shake.default,
  noise: optionTypes.noise.default,
  colors: optionTypes.colors.default,
};

type Options = Partial<typeof defaults> & {
  _frameIndex?: number;
  _prevInput?: Uint8ClampedArray | null;
};

export const values = (options: Options) => ({
  u_threshold: Math.max(0.01, Number(options.threshold ?? defaults.threshold)),
  u_shake: Number(options.shake ?? defaults.shake),
  u_noise: Number(options.noise ?? defaults.noise),
  u_colors: Math.max(0, COLORS.indexOf(String(options.colors ?? defaults.colors))),
});

const eventCamera = (input: FilterCanvas, options: Options = defaults) => {
  const output = historyPass(
    "eventCamera",
    shader,
    input,
    options._prevInput,
    values(options),
    Number(options._frameIndex ?? 0),
  );
  logFilterBackend("Event Camera", "WebGL2", "");
  return output;
};

export default defineFilter({
  name: "Event Camera",
  func: eventCamera,
  optionTypes,
  options: defaults,
  defaults,
  description: "Sensor that sees only change: a pixel fires when its light rises or falls enough",
  history: { prevInput: true },
  temporal: true,
  requiresGL: true,
});
