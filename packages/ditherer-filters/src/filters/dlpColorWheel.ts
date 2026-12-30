import { ACTION, ENUM, RANGE } from "../constants/controlTypes";
import { fragmentFilter } from "../utils/fragmentFilter";
import { dlpSubfieldOffsets } from "./unusualDisplayContracts";
import { defineFilter, type FilterOptionValues } from "./types";

const WHEEL_RGB = "RGB";
const WHEEL_RGBW = "RGBW";

export const optionTypes = {
  wheel: {
    type: ENUM,
    options: [
      { name: "RGB wheel", value: WHEEL_RGB },
      { name: "RGBW wheel", value: WHEEL_RGBW },
    ],
    default: WHEEL_RGB,
    desc: "A white segment makes white brighter, so pure colors look dark beside it",
  },
  colorCycles: {
    type: RANGE,
    range: [1, 6],
    step: 1,
    default: 2,
    desc: "Color sequences per video frame. More of them make narrower fringes",
  },
  motionX: {
    type: RANGE,
    range: [-40, 40],
    step: 0.5,
    default: 10,
    desc: "How far the eye moves sideways during a video frame, in pixels",
  },
  motionY: {
    type: RANGE,
    range: [-40, 40],
    step: 0.5,
    default: -3,
    desc: "How far the eye moves up or down during a video frame, in pixels",
  },
  breakup: {
    type: RANGE,
    range: [0, 2],
    step: 0.05,
    default: 1,
    desc: "Visibility of sequential red/green/blue subfield separation",
  },
  bitplaneSparkle: {
    type: RANGE,
    range: [0, 0.35],
    step: 0.01,
    default: 0.035,
    desc: "Dithering of the mirrors, seen as noise in dark parts. Black has none",
  },
  lensSoftness: {
    type: RANGE,
    range: [0, 2.5],
    step: 0.1,
    default: 0.45,
    desc: "Projection-lens blur applied across each color subfield",
  },
  animSpeed: {
    type: RANGE,
    rate: true,
    range: [24, 120],
    step: 1,
    default: 60,
    desc: "Preview frame rate used to advance color-wheel and bit-plane phase",
  },
  animate: {
    type: ACTION,
    label: "Animate",
    toggle: true,
    desc: "Advance the sequential illumination and micromirror phase",
    action: (actions: any, inputCanvas: any, _filterFunc: any, options: any) => {
      if (actions.isAnimating()) actions.stopAnimLoop();
      else actions.startAnimLoop(inputCanvas, Number(options.animSpeed) || 60);
    },
  },
};

export const defaults = {
  wheel: optionTypes.wheel.default,
  colorCycles: optionTypes.colorCycles.default,
  motionX: optionTypes.motionX.default,
  motionY: optionTypes.motionY.default,
  breakup: optionTypes.breakup.default,
  bitplaneSparkle: optionTypes.bitplaneSparkle.default,
  lensSoftness: optionTypes.lensSoftness.default,
  animSpeed: optionTypes.animSpeed.default,
};

type DlpOptions = FilterOptionValues & Partial<typeof defaults> & { _frameIndex?: number };

const FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform vec2 u_res;
uniform vec2 u_redOffset;
uniform vec2 u_blueOffset;
uniform vec2 u_cycleStep;
uniform int u_cycles;
uniform float u_breakup;
uniform float u_sparkle;
uniform float u_softness;
uniform float u_phase;
uniform int u_rgbw;

float hash(vec2 p) {
  p = fract(p * vec2(0.1031, 0.1030));
  p += dot(p, p.yx + 33.33 + u_phase * 0.017);
  return fract((p.x + p.y) * p.x);
}

vec3 sampleSoft(vec2 pixel) {
  vec2 px = vec2(1.0) / u_res;
  vec2 uv = (pixel + 0.5) * px;
  vec3 center = texture(u_source, clamp(uv, vec2(0.0), vec2(1.0))).rgb;
  vec3 sides = texture(u_source, clamp(uv + vec2(px.x, 0.0), vec2(0.0), vec2(1.0))).rgb
    + texture(u_source, clamp(uv - vec2(px.x, 0.0), vec2(0.0), vec2(1.0))).rgb
    + texture(u_source, clamp(uv + vec2(0.0, px.y), vec2(0.0), vec2(1.0))).rgb
    + texture(u_source, clamp(uv - vec2(0.0, px.y), vec2(0.0), vec2(1.0))).rgb;
  // The eye adds up the light of the fields, so continue in linear light.
  return pow(mix(center, sides * 0.25, clamp(u_softness / 2.5, 0.0, 1.0)), vec3(2.2));
}

void main() {
  // Decide half-pixel ties before converting motion to UVs. Otherwise
  // tiny interpolation errors can put the same offset on alternating rows.
  vec2 pixel = floor(v_uv * u_res);
  vec3 light = vec3(0.0);
  for (int i = 0; i < 6; i++) {
    if (i >= u_cycles) break;
    // Every sequence throws the whole picture again, a little further along.
    vec2 base = u_cycleStep * (float(i) - 0.5 * float(u_cycles - 1));
    vec2 red = floor((base + u_redOffset) * vec2(1.0, -1.0) * u_breakup + 0.5);
    vec2 green = floor(base * vec2(1.0, -1.0) * u_breakup + 0.5);
    vec2 blue = floor((base + u_blueOffset) * vec2(1.0, -1.0) * u_breakup + 0.5);
    vec3 field = vec3(sampleSoft(pixel + red).r, sampleSoft(pixel + green).g, sampleSoft(pixel + blue).b);
    // A white segment as long as each of the others passes all three colors, and
    // gives off as much light as they do together.
    if (u_rgbw == 1) {
      vec3 white = sampleSoft(pixel + green);
      field = 0.5 * field + 0.5 * min(min(white.r, white.g), white.b);
    }
    light += field / float(u_cycles);
  }
  // Mirrors are only on or off. What lies between two of their 256 even steps of
  // light flickers, which shows in dark parts. Black mirrors stay off.
  float sparkle = (hash(pixel + floor(u_phase)) - 0.5) * u_sparkle * 0.112;
  light += sparkle * smoothstep(vec3(0.0), vec3(0.002), light);
  vec3 separated = pow(max(light, vec3(0.0)), vec3(1.0 / 2.2));
  fragColor = vec4(clamp(separated, 0.0, 1.0), 1.0);
}
`;

const clamp = (value: unknown, fallback: number, low: number, high: number): number => {
  const parsed = Number(value);
  return Math.max(low, Math.min(high, Number.isFinite(parsed) ? parsed : fallback));
};

const dlpColorWheel = fragmentFilter<DlpOptions>({
  name: "DLP Color Wheel",
  key: "dlp-color-wheel:v1",
  source: FS,
  defaults,
  uniforms: (options, time) => {
    const cycles = Math.round(clamp(options.colorCycles, defaults.colorCycles, 1, 6));
    const offsets = dlpSubfieldOffsets(
      clamp(options.motionX, defaults.motionX, -40, 40),
      clamp(options.motionY, defaults.motionY, -40, 40),
      cycles,
    );
    const frame = clamp(time, 0, 0, Number.MAX_SAFE_INTEGER);

    return {
      u_redOffset: [offsets.red.x, offsets.red.y],
      u_blueOffset: [offsets.blue.x, offsets.blue.y],
      u_cycleStep: [offsets.step.x, offsets.step.y],
      u_cycles: cycles,
      u_breakup: clamp(options.breakup, defaults.breakup, 0, 2),
      u_sparkle: clamp(options.bitplaneSparkle, defaults.bitplaneSparkle, 0, 0.35),
      u_softness: clamp(options.lensSoftness, defaults.lensSoftness, 0, 2.5),
      u_phase: frame % 256,
      u_rgbw: options.wheel === WHEEL_RGBW ? 1 : 0,
    };
  },
  details: (options) =>
    `${Math.round(clamp(options.colorCycles, defaults.colorCycles, 1, 6))}x ${options.wheel === WHEEL_RGBW ? "RGBW" : "RGB"} sequential illumination`,
});

export default defineFilter({
  name: "DLP Color Wheel",
  func: dlpColorWheel,
  optionTypes,
  defaults,
  options: defaults,
  description:
    "Single-chip DLP projection with sequential color fields, motion breakup, micromirror bit planes, and lens softness",
  requiresGL: true,
  temporal: true,
  autoAnimate: true,
  autoAnimateFps: 60,
});
