import { ACTION, BOOL, ENUM, RANGE } from "../constants/controlTypes";
import { fragmentFilter } from "../utils/fragmentFilter";
import { bairdFrameIndex } from "./unusualDisplayContracts";
import { defineFilter, type FilterOptionValues } from "./types";

const TINT_AMBER = "AMBER";
const TINT_RED = "RED";
const TINT_MONO = "MONO";

export const optionTypes = {
  originalAspect: {
    type: BOOL,
    default: true,
    desc: "Present the historical narrow 3:7 portrait picture instead of filling the canvas",
  },
  tint: {
    type: ENUM,
    options: [
      { name: "Amber neon", value: TINT_AMBER },
      { name: "Red neon", value: TINT_RED },
      { name: "Neutral lamp", value: TINT_MONO },
    ],
    default: TINT_AMBER,
    desc: "Color of the receiver's modulated neon viewing lamp",
  },
  spotSize: {
    type: RANGE,
    range: [0.25, 1.5],
    step: 0.05,
    default: 0.82,
    desc: "Width of the holes in the disc. Below 1 there are dark gaps between the lines, above it bright seams",
  },
  bandwidth: {
    type: RANGE,
    range: [0.15, 1],
    step: 0.05,
    default: 0.55,
    desc: "How much detail the radio channel carries along each line. 1 is 18 kHz, and the default is about 10 kHz",
  },
  discWobble: {
    type: RANGE,
    range: [0, 1.5],
    step: 0.05,
    default: 0.28,
    desc: "How far the disc is off its center, in line widths. The lines crowd on one side and spread on the other",
  },
  syncDrift: {
    type: RANGE,
    range: [0, 2],
    step: 0.05,
    default: 0.18,
    desc: "Vertical picture slip caused by imperfect motor synchronization",
  },
  flicker: {
    type: RANGE,
    range: [0, 0.6],
    step: 0.02,
    default: 0.16,
    desc: "Brightness fluctuation at the fixed 12.5-picture-per-second cadence",
  },
  animSpeed: {
    type: RANGE,
    rate: true,
    range: [13, 60],
    step: 1,
    default: 25,
    desc: "Preview frame rate; the simulated picture cadence remains 12.5 Hz",
  },
  animate: {
    type: ACTION,
    label: "Animate",
    toggle: true,
    desc: "Run the mechanical disc, synchronization drift, and neon flicker",
    action: (actions: any, inputCanvas: any, _filterFunc: any, options: any) => {
      if (actions.isAnimating()) actions.stopAnimLoop();
      else actions.startAnimLoop(inputCanvas, Number(options.animSpeed) || 25);
    },
  },
};

export const defaults = {
  originalAspect: optionTypes.originalAspect.default,
  tint: optionTypes.tint.default,
  spotSize: optionTypes.spotSize.default,
  bandwidth: optionTypes.bandwidth.default,
  discWobble: optionTypes.discWobble.default,
  syncDrift: optionTypes.syncDrift.default,
  flicker: optionTypes.flicker.default,
  animSpeed: optionTypes.animSpeed.default,
};

type BairdOptions = FilterOptionValues & Partial<typeof defaults> & { _frameIndex?: number };

const FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform vec2 u_res;
uniform float u_frame;
uniform float u_spotSize;
uniform float u_bandwidth;
uniform float u_wobble;
uniform float u_syncDrift;
uniform float u_flicker;
uniform int u_originalAspect;
uniform int u_tint;

float sourceLuma(vec2 uv) {
  vec3 rgb = texture(u_source, vec2(clamp(uv.x, 0.0, 1.0), 1.0 - clamp(uv.y, 0.0, 1.0))).rgb;
  return dot(rgb, vec3(0.2126, 0.7152, 0.0722));
}

void main() {
  vec2 js = vec2(v_uv.x * u_res.x, (1.0 - v_uv.y) * u_res.y);
  vec2 panelSize = u_res;
  if (u_originalAspect == 1) {
    panelSize.x = min(u_res.x, u_res.y * 3.0 / 7.0);
    panelSize.y = min(u_res.y, panelSize.x * 7.0 / 3.0);
  }
  vec2 origin = (u_res - panelSize) * 0.5;
  vec2 p = (js - origin) / panelSize;
  if (p.x < 0.0 || p.x >= 1.0 || p.y < 0.0 || p.y >= 1.0) {
    fragColor = vec4(vec3(0.006, 0.004, 0.002), 1.0);
    return;
  }

  float verticalSlip = sin(u_frame * 0.71) * u_syncDrift / 70.0;
  float scanY = fract(p.y + verticalSlip);
  // Each hole of the disc draws one line from bottom to top, 375 of them in a second. Detail along
  // a line is only limited by the channel. Across the lines there are just the 30 of them.
  float sigma = 0.1325 / (u_bandwidth * 18000.0) * 375.0;
  float along = p.x * 30.0;
  float level = 0.0;
  for (int k = -2; k <= 2; k++) {
    float line = floor(along) + float(k);
    if (line < 0.0 || line > 29.0) continue;
    // A hole drilled a little off leaves a dark or a bright seam that stays where it is. A disc off
    // its center moves the lines to and fro once in a turn.
    float hole = (fract(sin(line * 91.7 + 3.1) * 43758.5453) - 0.5) * 0.16;
    float offset = hole + sin((line / 30.0) * 6.2831853 + 0.9) * u_wobble;
    float away = abs(along - line - 0.5 - offset);
    float spot = 1.0 - smoothstep(u_spotSize * 0.5 - 0.08, u_spotSize * 0.5 + 0.08, away);
    if (spot <= 0.0) continue;
    float signal = 0.0;
    float weight = 0.0;
    for (int t = -4; t <= 4; t++) {
      float w = exp(-0.18 * float(t * t));
      signal += sourceLuma(vec2((line + 0.5) / 30.0, scanY + float(t) * 0.6 * sigma)) * w;
      weight += w;
    }
    level += signal / weight * spot;
  }

  float edge = pow(max(0.0, 1.0 - length((p - 0.5) * vec2(1.15, 0.72))), 0.32);
  float lamp = fract(sin(mod(u_frame, 1024.0) * 12.9898) * 43758.5453);
  float flicker = 1.0 - u_flicker * (0.35 + 0.65 * lamp);
  float glow = clamp(level * edge * flicker, 0.0, 1.0);
  vec3 tint = u_tint == 1 ? vec3(1.0, 0.16, 0.045)
    : u_tint == 2 ? vec3(1.0)
    : vec3(1.0, 0.43, 0.075);
  vec3 color = tint * glow + tint * glow * glow * 0.32;
  fragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
`;

const clamp = (value: unknown, fallback: number, low: number, high: number): number => {
  const parsed = Number(value);
  return Math.max(low, Math.min(high, Number.isFinite(parsed) ? parsed : fallback));
};

const bairdTelevisor = fragmentFilter<BairdOptions>({
  name: "Baird Televisor",
  key: "baird-televisor:v3",
  source: FS,
  defaults,
  uniforms: (options, time) => {
    const speed = clamp(options.animSpeed, defaults.animSpeed, 13, 60);
    const picture = bairdFrameIndex(Number(time), speed);
    const tint = options.tint === TINT_RED ? 1 : options.tint === TINT_MONO ? 2 : 0;

    return {
      u_frame: picture,
      u_spotSize: clamp(options.spotSize, defaults.spotSize, 0.25, 1.5),
      u_bandwidth: clamp(options.bandwidth, defaults.bandwidth, 0.15, 1),
      u_wobble: clamp(options.discWobble, defaults.discWobble, 0, 1.5),
      u_syncDrift: clamp(options.syncDrift, defaults.syncDrift, 0, 2),
      u_flicker: clamp(options.flicker, defaults.flicker, 0, 0.6),
      u_originalAspect: options.originalAspect === false ? 0 : 1,
      u_tint: tint,
    };
  },
  details: () => "30 vertical lines at 12.5 pictures/s",
});

export default defineFilter({
  name: "Baird Televisor",
  func: bairdTelevisor,
  optionTypes,
  defaults,
  options: defaults,
  description:
    "Baird/BBC 30-line vertical mechanical television with a Nipkow-disc raster and modulated neon lamp",
  requiresGL: true,
  temporal: true,
  autoAnimate: true,
  autoAnimateFps: 25,
});
