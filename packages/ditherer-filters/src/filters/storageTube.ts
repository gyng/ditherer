import { RANGE } from "../constants/controlTypes";
import { historyPass } from "../utils/historyPass";
import { logFilterBackend } from "../utils/index";
import { defineFilter, type FilterCanvas } from "./types";

export const shader = `
float tone(vec2 p) {
  float sum = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) sum += lum(at(p + vec2(x, y) * 1.5).rgb);
  return sum / 9.0;
}
/** 1 where the beam writes: along edges, and in rows that lie closer where it is bright. */
float written(vec2 p) {
  float s = max(1.0, u_line);
  vec2 slope = vec2(tone(p + vec2(s, 0.0)) - tone(p - vec2(s, 0.0)), tone(p + vec2(0.0, s)) - tone(p - vec2(0.0, s)));
  float edge = step(u_edges, length(slope));
  float level = floor(tone(p) * 4.0 + 0.2);
  float gap = u_spacing * (level < 2.0 ? 4.0 : level < 3.0 ? 2.0 : 1.0);
  float row = level < 1.0 ? 0.0 : 1.0 - step(s, mod(floor(p.y), max(gap, s + 1.0)));
  return max(edge, row * u_fill);
}
vec3 shade(vec2 p) {
  // What was written stays at one brightness, with no grays, until the whole screen is erased.
  float period = max(1.0, u_hold);
  float turn = floor(mod(u_frame + 0.5, period));
  vec3 off = vec3(0.020, 0.075, 0.035) * (1.0 + u_glow * 1.5);
  vec3 stored = vec3(0.17, 0.64, 0.30);
  vec3 beam = vec3(0.72, 1.0, 0.78);
  if (u_hasLast > 0.5 && u_hold > 1.5 && turn < 1.5) return turn < 0.5 ? vec3(0.45, 1.0, 0.58) : off;
  float now = written(p);
  float held = u_hasLast > 0.5 ? step(0.42, was(p).g) * step(was(p).r, 0.8) : 0.0;
  // The erasing flash is bright all over, and leaves nothing.
  if (turn > 1.5 && turn < 2.5 && u_hold > 1.5) held = 0.0;
  vec3 screen = max(now, held) > 0.5 ? stored : off;
  // A spot glows brighter while the beam is on it.
  if (now > 0.5 && held < 0.5 && u_hasLast > 0.5) screen = beam;
  return screen;
}`;

export const optionTypes = {
  edges: {
    type: RANGE,
    range: [0.02, 0.6],
    step: 0.01,
    default: 0.14,
    label: "Edge threshold",
    desc: "How clear an edge must be to be drawn",
  },
  fill: {
    type: RANGE,
    range: [0, 1],
    step: 1,
    default: 1,
    label: "Shading",
    desc: "Rows of lines in bright places",
  },
  spacing: {
    type: RANGE,
    range: [2, 16],
    step: 1,
    default: 3,
    label: "Line spacing",
    desc: "Distance of the shading lines in the brightest places, in pixels",
  },
  line: {
    type: RANGE,
    range: [1, 4],
    step: 0.5,
    default: 1,
    label: "Line width",
    desc: "Width of the beam",
  },
  hold: {
    type: RANGE,
    range: [1, 600],
    step: 1,
    default: 90,
    label: "Frames until erased",
    desc: "Lines pile up until the whole screen flashes and starts again. At 1 nothing stays",
  },
  glow: { type: RANGE, range: [0, 1], step: 0.05, default: 0.35, desc: "Haze of the empty screen" },
};

export const defaults = {
  edges: optionTypes.edges.default,
  fill: optionTypes.fill.default,
  spacing: optionTypes.spacing.default,
  line: optionTypes.line.default,
  hold: optionTypes.hold.default,
  glow: optionTypes.glow.default,
};

type Options = Partial<typeof defaults> & {
  _frameIndex?: number;
  _prevOutput?: Uint8ClampedArray | null;
};

export const values = (options: Options) => {
  const value = (key: keyof typeof defaults) => Number(options[key] ?? defaults[key]);
  return {
    u_edges: value("edges"),
    u_fill: value("fill"),
    u_spacing: value("spacing"),
    u_line: value("line"),
    u_hold: value("hold"),
    u_glow: value("glow"),
  };
};

const storageTube = (input: FilterCanvas, options: Options = defaults) => {
  const uniforms = values(options);
  const output = historyPass(
    "storageTube",
    shader,
    input,
    uniforms.u_hold > 1 ? options._prevOutput : null,
    uniforms,
    Number(options._frameIndex ?? 0),
  );
  logFilterBackend("Storage Tube", "WebGL2", "");
  return output;
};

export default defineFilter({
  name: "Storage Tube",
  func: storageTube,
  optionTypes,
  options: defaults,
  defaults,
  description:
    "Graphics terminal of the 1970s that keeps every line it draws until the screen flashes and clears",
  history: { prevOutput: true },
  temporal: true,
  requiresGL: true,
});
