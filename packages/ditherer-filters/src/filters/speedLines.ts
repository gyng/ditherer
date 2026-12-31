import { COLOR, ENUM, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 shade(vec2 p) {
  // Drawn animation has a new drawing twelve times a second, not a smooth one.
  float drawing = floor(u_time * 12.0);
  float size = length(u_res) * 0.5;
  vec2 mid = u_res * vec2(u_x, u_y);
  vec2 d = p - mid;
  float along, far;
  if (u_shape < 0.5) {
    along = atan(d.y, d.x) / (2.0 * PI) * u_count;
    far = length(d * vec2(1.0, u_res.x / u_res.y * 0.75)) / size;
  } else {
    vec2 q = u_shape < 1.5 ? p : p.yx;
    along = q.y / (u_shape < 1.5 ? u_res.y : u_res.x) * u_count * 0.6;
    float side = (q.x - (u_shape < 1.5 ? mid.x : mid.y)) / size;
    far = abs(side) * 1.1;
  }
  vec3 c = src(p);
  if (u_impact > 0.5) {
    // An impact frame is one drawing in two tones, now and then turned inside out.
    vec3 near = area(p, 5.0);
    float edge = length(area(p + vec2(3.0, 0.0), 3.0) - area(p - vec2(3.0, 0.0), 3.0))
               + length(area(p + vec2(0.0, 3.0), 3.0) - area(p - vec2(0.0, 3.0), 3.0));
    float tone = smoothstep(0.42, 0.46, lum(near)) * (1.0 - smoothstep(0.25, 0.4, edge));
    if (u_impact > 1.5 && mod(drawing, 4.0) < 2.0) tone = 1.0 - tone;
    c = mix(vec3(0.02), vec3(0.98), tone);
  }
  float ink = 0.0;
  for (int layer = 0; layer < 2; layer++) {
    float a = along * (1.0 + float(layer) * 0.73) + float(layer) * 11.0;
    float ray = floor(a);
    if (u_shape < 0.5) ray = mod(ray, floor(u_count * (1.0 + float(layer) * 0.73)));
    // A tiny rounding change in this seed can turn a whole ray on or off.
    // Accumulate tenths on a fixed grid. The hash repeats after 100000
    // drawings, keeping the scaled seed within a signed integer.
    int tenths = int(mod(drawing, 100000.0)) * 17 + layer * 290;
    float phase = float((tenths * 1024 + 5) / 10) / 1024.0;
    vec2 chance = hash2(vec2(ray + 3.0, phase));
    if (chance.x > 0.75) continue;
    float start = u_clear * (0.75 + 0.9 * chance.y);
    // A pen line begins as a point and grows thicker towards the edge.
    float thick = clamp((far - start) / 0.55, 0.0, 1.0) * (0.25 + 0.75 * chance.x) * u_thick;
    float across = abs(fract(a) - 0.5);
    float px = u_shape < 0.5 ? length(d) * 2.0 * PI / u_count : u_res.y / (u_count * 0.6);
    ink = max(ink, clamp((thick * 0.5 - across) * px + 0.5, 0.0, 1.0) * step(start, far));
  }
  return mix(c, u_ink, ink);
}`;

const filter = shaderFilter({
  name: "Speed Lines",
  description: "Rush lines around a point as in manga and anime, with impact frames",
  shader,
  animated: true,
  optionTypes: {
    shape: {
      type: ENUM,
      default: "FOCUS",
      options: [
        { name: "Towards a point", value: "FOCUS" },
        { name: "Sideways", value: "SIDE" },
        { name: "Up and down", value: "DOWN" },
      ],
      desc: "Where the lines run",
    },
    x: {
      type: RANGE,
      range: [0, 1],
      step: 0.01,
      default: 0.5,
      label: "Middle across",
      desc: "Clear spot",
    },
    y: {
      type: RANGE,
      range: [0, 1],
      step: 0.01,
      default: 0.5,
      label: "Middle down",
      desc: "Clear spot",
    },
    clear: {
      type: RANGE,
      range: [0, 1],
      step: 0.01,
      default: 0.42,
      label: "Clear middle",
      desc: "How much is free of lines",
    },
    count: { type: RANGE, range: [20, 300], step: 5, default: 130, desc: "How many lines" },
    thick: {
      type: RANGE,
      range: [0.1, 1],
      step: 0.05,
      default: 0.65,
      label: "Line thickness",
      desc: "Width of the lines",
    },
    impact: {
      type: ENUM,
      default: "OFF",
      options: [
        { name: "Off", value: "OFF" },
        { name: "Black and white", value: "ON" },
        {
          name: "Flashing",
          value: "FLASH",
          desc: "Black and white change places three times a second",
        },
      ],
      label: "Impact frame",
      desc: "Turn the picture into two tones, as at the moment of a hit",
    },
    ink: { type: COLOR, default: [255, 255, 255], label: "Lines", desc: "Color of the lines" },
    speed: {
      type: RANGE,
      range: [0, 3],
      step: 0.1,
      default: 1,
      desc: "How often they are drawn anew",
      rate: true,
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
