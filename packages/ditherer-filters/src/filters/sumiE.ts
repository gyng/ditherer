import { COLOR, RANGE } from "../constants/controlTypes";
import { CALM, INK_LINES } from "../utils/paintStrokes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `${CALM}${INK_LINES}
/** Ink on the wet sheet. What \`shade\` returns is not a color yet: wash, line, and how dry it is. */
vec3 shade(vec2 p) {
  float s = u_brushSoftness * 3.0;
  // The brush is wide and leaves out what is small.
  vec2 shake = (vec2(fbm(p / (s * 4.0)), fbm(p / (s * 4.0) + 31.0)) - 0.5) * s * 1.6;
  vec3 seen_ = calm(p + shake, s);
  float d = 1.0 - lum(seen_);
  // Mist: whole parts are left out, more so towards the bottom of each form.
  float mist = fbm(p / (min(u_res.x, u_res.y) * 0.3) + 5.0);
  float bare = u_emptiness * (0.62 + 0.7 * mist);
  float t = clamp((d - bare) / max(0.97 - bare, 0.05), 0.0, 1.0);
  // Ink is ground to a few strengths, each laid down in one go and melting into the next.
  float at = t * u_washLevels, f = fract(at), soft = max(u_washSoftness, 0.02);
  float wash = (floor(at) + smoothstep(0.5 - 0.5 * soft, 0.5 + 0.5 * soft, f)) / u_washLevels;
  // It is loaded on one side of the brush, so it fades across a stroke.
  float a = heading(p + shake);
  vec2 q = turn(-a) * p;
  float load = noise(vec2(q.x / (s * 14.0), q.y / (s * 1.6)) + 11.0);
  wash *= 0.35 + 0.85 * load;
  // It fades out where the brush is lifted.
  wash *= 0.55 + 0.75 * fbm(p / (s * 9.0) + 60.0);
  float hairs = noise(vec2(q.x / (s * 7.0) + 3.0, q.y * 0.55)) * 0.6 + noise(vec2(q.x / (s * 3.0), q.y * 1.1) + 40.0) * 0.4;
  float dry = smoothstep(0.42, 0.62, hairs) * smoothstep(0.35, 0.75, fbm(p / (s * 6.0) + 77.0) + 0.12);
  // Lines swell and thin with the pressure of the hand.
  float press = noise(p / 60.0 + 21.0);
  float w = mix(0.7, 2.6, press) * (0.6 + u_brushSoftness * 0.13);
  vec2 loose = (vec2(noise(p / 24.0), noise(p / 24.0 + 9.0)) - 0.5) * 5.0;
  float edge = inkLine(p + loose, w, 3.5);
  float cut = 0.02 + u_edgeThreshold * 0.3;
  float line = smoothstep(cut, cut + 0.07, edge) * (0.3 + 0.75 * fbm(p / 70.0 + 50.0) + 0.35 * t);
  high = clamp(line * u_edgeStrength * (1.0 - u_dryness * 0.8 * dry), 0.0, 1.0);
  return vec3(clamp(wash * (1.0 - 0.75 * u_dryness * dry * smoothstep(0.45, 0.8, t)), 0.0, 1.0), t, 0.0);
}`;

const finish = `
vec3 finish(vec2 p) {
  float s = u_brushSoftness * 3.0;
  // Long fibers lie in the paper, and ink creeps along them.
  float cloud = fbm(p / 26.0), fiber = 0.0;
  for (int i = 0; i < 3; i++) {
    vec2 q = turn(0.5 + float(i) * 1.15) * p + (vec2(noise(p / 40.0 + float(i) * 9.0), 0.0) - 0.5) * 24.0;
    float n = noise(vec2(q.x / 46.0 + float(i) * 13.0, q.y / 3.6));
    fiber = max(fiber, smoothstep(0.8, 1.0, n) * 0.4);
  }
  vec4 own = painted(p);
  float around = 0.0, wet = 0.0;
  for (int i = 0; i < 16; i++) {
    float r = sqrt((float(i) + 0.5) / 16.0), a = float(i) * 2.39996;
    vec4 c = painted(p + vec2(cos(a), sin(a)) * r * (2.0 + s * 0.55) * (0.5 + 1.1 * cloud));
    around += c.r; wet += c.a;
  }
  around /= 16.0; wet /= 16.0;
  float wash = mix(own.r, around, 0.65);
  // A drying wash leaves a faint rim.
  wash += 0.28 * clamp(own.r - around, 0.0, 0.3);
  float ink = wash * u_washStrength;
  ink = 1.0 - (1.0 - ink) * (1.0 - own.a * 0.96) * (1.0 - 0.3 * wet * u_washStrength);
  ink *= 1.0 - u_grain * (0.9 * fiber + 0.7 * (cloud - 0.3)) * (1.0 - 0.6 * ink);
  vec3 paper = u_paperColor * (1.0 + u_grain * (0.34 * (cloud - 0.47) + 0.16 * fiber));
  // Thin ink is cooler than thick ink.
  vec3 thin = mix(vec3(0.42, 0.45, 0.48), u_inkColor, smoothstep(0.1, 0.75, ink));
  return mix(paper, mix(paper * thin, thin, ink), smoothstep(0.0, 0.95, ink * 1.05));
}`;

const filter = shaderFilter({
  name: "Sumi-e",
  description: "Japanese ink painting: a few sure lines, wet washes, and paper left empty",
  shader,
  flow: true,
  finish,
  optionTypes: {
    brushSoftness: {
      type: RANGE,
      range: [0.5, 12],
      step: 0.5,
      default: 3,
      label: "Brush size",
      desc: "How wide the brush is. A wide one leaves out what is small",
    },
    washLevels: {
      type: RANGE,
      range: [2, 6],
      step: 1,
      default: 4,
      label: "Strengths of ink",
      desc: "How many strengths the ink is thinned to",
    },
    washStrength: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.9,
      label: "Wash",
      desc: "How dark the washes get",
    },
    washSoftness: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.6,
      label: "Wetness",
      desc: "How far one strength of ink melts into the next",
    },
    edgeStrength: {
      type: RANGE,
      range: [0, 1.5],
      step: 0.05,
      default: 1,
      label: "Lines",
      desc: "How dark the lines are",
    },
    edgeThreshold: {
      type: RANGE,
      range: [0, 0.8],
      step: 0.02,
      default: 0.2,
      label: "Fewer lines",
      desc: "Leaves out the weaker lines",
    },
    dryness: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.6,
      label: "Dry brush",
      desc: "How much the brush runs dry and shows its hairs",
    },
    emptiness: {
      type: RANGE,
      range: [0, 0.8],
      step: 0.05,
      default: 0.35,
      label: "Empty paper",
      desc: "How much is left out",
    },
    grain: {
      type: RANGE,
      range: [0, 0.6],
      step: 0.02,
      default: 0.2,
      label: "Paper fibers",
      desc: "How much the fibers of the paper show",
    },
    inkColor: { type: COLOR, default: [20, 19, 22], label: "Ink color", desc: "Color of the ink" },
    paperColor: {
      type: COLOR,
      default: [243, 237, 222],
      label: "Paper",
      desc: "Color of the paper",
    },
  },
});

export default defineFilter(filter);
