import { ACTION, BOOL, RANGE } from "../constants/controlTypes";
import { fragmentFilter } from "../utils/fragmentFilter";
import { pxlTiming } from "./retroHardwareCodecs";
import { defineFilter, type FilterOptionValues } from "./types";

export const optionTypes = {
  autoIris: {
    type: BOOL,
    default: true,
    desc: "Meter the center 40% of the frame, matching the camera's automatic iris region",
  },
  exposure: {
    type: RANGE,
    range: [-2, 2],
    step: 0.05,
    default: 0,
    desc: "Manual exposure compensation in stops, applied around the automatic iris",
  },
  contrast: {
    type: RANGE,
    range: [0.5, 2.5],
    step: 0.05,
    default: 1.25,
    desc: "Monochrome video contrast after CCD exposure and AGC",
  },
  signalBandwidth: {
    type: RANGE,
    range: [0.25, 1],
    step: 0.05,
    default: 0.5,
    desc: "Luma bandwidth relative to the 180 kHz pixel stream; 0.5 matches the documented 90 kHz low-pass filter",
  },
  cassetteNoise: {
    type: RANGE,
    range: [0, 0.3],
    step: 0.01,
    default: 0.055,
    desc: "Deterministic FM cassette grain added at the recorded signal stage",
  },
  dropout: {
    type: RANGE,
    range: [0, 0.15],
    step: 0.005,
    default: 0.012,
    desc: "Probability of short horizontal tape signal losses per CCD capture",
  },
  tracking: {
    type: RANGE,
    range: [0, 6],
    step: 0.1,
    default: 0.7,
    desc: "Horizontal line displacement from cassette transport instability, in sensor pixels",
  },
  border: {
    type: BOOL,
    default: true,
    desc: "Black border that the camera leaves around its small picture",
  },
  animSpeed: {
    type: RANGE,
    rate: true,
    range: [15, 60],
    step: 1,
    default: 30,
    desc: "Preview rate; the 15 Hz CCD cadence is retained exactly at any selected rate",
  },
  animate: {
    type: ACTION,
    label: "Animate",
    toggle: true,
    desc: "Run the 15 Hz CCD and cassette transport",
    action: (actions: any, inputCanvas: any, _filterFunc: any, options: any) => {
      if (actions.isAnimating()) actions.stopAnimLoop();
      else actions.startAnimLoop(inputCanvas, Number(options.animSpeed) || 30);
    },
  },
};

export const defaults = {
  autoIris: optionTypes.autoIris.default,
  exposure: optionTypes.exposure.default,
  contrast: optionTypes.contrast.default,
  signalBandwidth: optionTypes.signalBandwidth.default,
  cassetteNoise: optionTypes.cassetteNoise.default,
  dropout: optionTypes.dropout.default,
  tracking: optionTypes.tracking.default,
  border: optionTypes.border.default,
  animSpeed: optionTypes.animSpeed.default,
};

type PxlOptions = FilterOptionValues &
  Partial<typeof defaults> & {
    _frameIndex?: number;
    _isAnimating?: boolean;
    _prevOutput?: Uint8ClampedArray | null;
  };

const FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform sampler2D u_history;
uniform vec2 u_res;
uniform int u_haveHistory;
uniform int u_newCapture;
uniform int u_autoIris;
uniform float u_exposure;
uniform float u_contrast;
uniform float u_bandwidth;
uniform float u_noise;
uniform float u_dropout;
uniform float u_tracking;
uniform float u_capture;
uniform float u_border;

float hash(vec2 p) {
  p = fract(p * vec2(0.1031, 0.1030));
  p += dot(p, p.yx + 33.33 + u_capture * 0.019);
  return fract((p.x + p.y) * p.x);
}

float lumaAt(float x, float y) {
  vec3 rgb = texture(u_source, vec2(clamp((x + 0.5) / 120.0, 0.0, 1.0), 1.0 - clamp((y + 0.5) / 90.0, 0.0, 1.0))).rgb;
  return dot(rgb, vec3(0.299, 0.587, 0.114));
}

float centerMeter() {
  float total = 0.0;
  for (int y = 0; y < 5; y++) {
    for (int x = 0; x < 5; x++) {
      total += lumaAt(42.0 + float(x) * 9.0, 31.0 + float(y) * 7.0);
    }
  }
  return total / 25.0;
}

// Each cell of the sensor collects the light that falls on all of it.
float cellAt(float x, float y) {
  float total = 0.0;
  for (int j = 0; j < 3; j++)
    for (int i = 0; i < 3; i++)
      total += lumaAt(x + (float(i) - 1.0) / 3.0, y + (float(j) - 1.0) / 3.0);
  return total / 9.0;
}

float shutter(float value, float iris) {
  return clamp(0.5 + (clamp(value * iris, 0.0, 1.0) - 0.5) * u_contrast, 0.0, 1.0);
}

void main() {
  if (u_haveHistory == 1 && u_newCapture == 0) {
    fragColor = texture(u_history, v_uv);
    return;
  }
  vec2 js = vec2(floor(v_uv.x * u_res.x), u_res.y - 1.0 - floor(v_uv.y * u_res.y));
  // The frame store puts its picture in the middle of the television frame.
  vec2 place = ((js + 0.5) / u_res - 0.5) / (1.0 - u_border) + 0.5;
  if (place.x < 0.0 || place.x >= 1.0 || place.y < 0.0 || place.y >= 1.0) {
    fragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  float sx = floor(place.x * 120.0);
  float sy = floor(place.y * 90.0);
  sx += (hash(vec2(sy, floor(u_capture * 0.5))) - 0.5) * 2.0 * u_tracking;
  float iris = (u_autoIris == 1 ? clamp(0.46 / max(centerMeter(), 0.03), 0.25, 4.0) : 1.0) * exp2(u_exposure);

  // The low-pass filter sits before the tape. One pixel of the sensor takes 1/180000 of a second.
  float sigma = 0.1325 / u_bandwidth;
  float signal = 0.0;
  float weight = 0.0;
  for (int tap = -2; tap <= 2; tap++) {
    float w = exp(-0.5 * float(tap * tap) / (sigma * sigma));
    signal += shutter(cellAt(sx + float(tap), sy), iris) * w;
    weight += w;
  }
  signal /= weight;

  float grain = (hash(vec2(sx * 1.7 + sy * 0.11, sy + u_capture * 13.0)) - 0.5) * 2.0 * u_noise;
  float dropoutRoll = hash(vec2(floor(sy * 0.5), u_capture * 7.0 + 83.0));
  if (dropoutRoll < u_dropout) {
    float start = hash(vec2(sy, u_capture + 19.0)) * 90.0;
    float length = 8.0 + hash(vec2(sy, u_capture + 37.0)) * 42.0;
    if (sx >= start && sx <= start + length) signal = mix(signal, 0.92, 0.72);
  }
  signal = clamp(signal + grain, 0.0, 1.0);
  fragColor = vec4(vec3(signal), 1.0);
}
`;

const clamp = (value: unknown, fallback: number, low: number, high: number): number => {
  const number = Number(value);
  return Math.max(low, Math.min(high, Number.isFinite(number) ? number : fallback));
};

const captureAt = (frame: number, speed: unknown) =>
  pxlTiming(frame, clamp(speed, defaults.animSpeed, 15, 60));

const pxl2000 = fragmentFilter<PxlOptions>({
  name: "PXL-2000",
  key: "pxl-2000:v2",
  defaults,
  source: FS,
  // A fresh capture, including any still, never needs the prior picture.
  previousOutput: (index, animating, options) =>
    animating && !captureAt(index, options.animSpeed).newCapture,
  uniforms(options, index, _width, _height, previous) {
    const timing = captureAt(index, options.animSpeed);
    return {
      u_haveHistory: previous ? 1 : 0,
      u_newCapture: timing.newCapture ? 1 : 0,
      u_autoIris: options.autoIris === false ? 0 : 1,
      u_exposure: clamp(options.exposure, defaults.exposure, -2, 2),
      u_contrast: clamp(options.contrast, defaults.contrast, 0.5, 2.5),
      u_bandwidth: clamp(options.signalBandwidth, defaults.signalBandwidth, 0.25, 1),
      u_noise: clamp(options.cassetteNoise, defaults.cassetteNoise, 0, 0.3),
      u_dropout: clamp(options.dropout, defaults.dropout, 0, 0.15),
      u_tracking: clamp(options.tracking, defaults.tracking, 0, 6),
      u_border: options.border === false ? 0 : 0.2,
      // Wrap before the hash runs out of precision.
      u_capture: timing.captureIndex % 256,
    };
  },
  details: (_, u) => "120x90 CCD capture " + u.u_capture + " at 15 Hz + FM cassette",
});

export default defineFilter({
  history: { prevOutput: true },
  name: "PXL-2000",
  func: pxl2000,
  optionTypes,
  defaults,
  options: defaults,
  description:
    "Fisher-Price PXL-2000: 120×90 monochrome CCD, 15 Hz ping-pong capture, 90 kHz luma, and FM cassette defects",
  requiresGL: true,
  temporal: true,
  autoAnimate: true,
  autoAnimateFps: 30,
});
