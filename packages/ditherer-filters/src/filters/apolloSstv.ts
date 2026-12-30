import { ACTION, BOOL, ENUM, PALETTE, RANGE } from "../constants/controlTypes";
import { fragmentFilter } from "../utils/fragmentFilter";
import { glUnavailableStub } from "../gl/index";
import { nearest } from "../palettes/index";
import { defineFilter, type FilterOptionValues } from "./types";

const previewRate = (value: unknown, fallback: number): number => {
  const numeric = Number(value);
  return Math.max(1, Math.min(30, Number.isFinite(numeric) ? numeric : fallback));
};

export const optionTypes = {
  mode: {
    type: ENUM,
    options: [
      { name: "320 lines / 10 fps", value: "320_10" },
      { name: "1280 lines / 0.625 fps", value: "1280_0625" },
    ],
    default: "320_10",
    desc: "Apollo camera scan mode from the NASA scan-converter design",
  },
  bandwidth: {
    type: RANGE,
    range: [0.1, 0.8],
    step: 0.01,
    default: 0.5,
    desc: "Slow-scan video bandwidth in MHz; nominal Apollo bandwidth is 0.5 MHz",
  },
  phosphorPersistence: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.62,
    desc: "High-persistence kinescope retention in the RCA converter",
  },
  vidiconLag: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.34,
    desc: "TK-22 vidicon target lag during optical recapture",
  },
  vidiconBloom: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.24,
    desc: "Highlight blooming in the vidicon recapture stage",
  },
  discHold: {
    type: BOOL,
    default: true,
    desc: "Hold the magnetic-disc field until the next slow-scan picture arrives",
  },
  interlace: { type: BOOL, default: true, desc: "Convert to 525-line, 60-field interlaced output" },
  rfNoise: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.08,
    desc: "RF link and analogue tape noise",
  },
  syncError: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.08,
    desc: "Pulse/tone synchronizer timing and tape wow/flutter error",
  },
  randomSeed: {
    type: RANGE,
    range: [0, 9999],
    step: 1,
    default: 11,
    desc: "Deterministic RF and timing fault seed",
  },
  animSpeed: {
    type: RANGE,
    rate: true,
    range: [1, 30],
    step: 1,
    default: 30,
    desc: "Ground-converter preview frame rate",
  },
  animate: {
    type: ACTION,
    label: "Animate",
    toggle: true,
    desc: "Advance the slow raster, field conversion and frame hold",
    action: (actions: any, inputCanvas: any, _filterFunc: any, options: any) => {
      if (actions.isAnimating()) actions.stopAnimLoop();
      else actions.startAnimLoop(inputCanvas, previewRate(options.animSpeed, 30));
    },
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette quantization" },
};

export const defaults = {
  mode: optionTypes.mode.default,
  bandwidth: optionTypes.bandwidth.default,
  phosphorPersistence: optionTypes.phosphorPersistence.default,
  vidiconLag: optionTypes.vidiconLag.default,
  vidiconBloom: optionTypes.vidiconBloom.default,
  discHold: optionTypes.discHold.default,
  interlace: optionTypes.interlace.default,
  rfNoise: optionTypes.rfNoise.default,
  syncError: optionTypes.syncError.default,
  randomSeed: optionTypes.randomSeed.default,
  animSpeed: optionTypes.animSpeed.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

const FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform sampler2D u_history;
uniform vec2 u_res;
uniform float u_haveHistory;
uniform float u_virtualLines;
uniform float u_sigma;
uniform float u_unit;
uniform float u_persistence;
uniform float u_vidiconLag;
uniform float u_bloom;
uniform float u_hold;
uniform float u_interlace;
uniform float u_frame;
uniform float u_picturePhase;
uniform float u_pictureIndex;
uniform float u_newPicture;
uniform float u_noise;
uniform float u_syncError;
uniform float u_seed;

float hash(vec2 p) { return fract(sin(dot(p + u_seed, vec2(12.9898, 78.233))) * 43758.5453); }
vec3 srcAt(vec2 p) {
  vec2 q = clamp(p, vec2(0.0), u_res - vec2(1.0));
  return texture(u_source, vec2((q.x + 0.5) / u_res.x, 1.0 - (q.y + 0.5) / u_res.y)).rgb;
}
float lumAt(vec2 p) { return dot(srcAt(p), vec3(0.299, 0.587, 0.114)); }

void main() {
  vec2 p = vec2(floor(v_uv.x * u_res.x), floor((1.0 - v_uv.y) * u_res.y));
  float virtualY = floor(p.y * u_virtualLines / u_res.y);
  float sampleY = (virtualY + 0.5) * u_res.y / u_virtualLines;
  float wobble = sin(virtualY * 0.071 + u_pictureIndex * 1.73)
    * u_syncError * 3.5 * u_unit;
  // The radio link limits the picture and its own noise alike, so the noise is fine only across
  // the lines.
  float reach = max(1.0, u_sigma * 0.45);
  float signal = 0.0;
  float weight = 0.0;
  float grain = 0.0;
  float power = 0.0;
  for (int k = -6; k <= 6; k++) {
    float fk = float(k) * reach;
    float w = exp(-0.5 * fk * fk / (u_sigma * u_sigma));
    signal += lumAt(vec2(p.x + fk + wobble, sampleY)) * w;
    weight += w;
    float at = floor(p.x / reach) + float(k);
    grain += (hash(vec2(at + u_pictureIndex * 7.0, virtualY + u_pictureIndex)) - 0.5) * w;
    power += w * w;
  }
  signal /= weight;

  float bloom = 0.0;
  for (int k = -3; k <= 3; k++) {
    bloom += max(0.0, lumAt(vec2(p.x + float(k) * 2.0 * u_unit, sampleY)) - 0.68);
  }
  signal += bloom / 7.0 * u_bloom * 0.8;

  // These belong to the incoming slow-scan/recording path. Apply them before
  // the magnetic-disc hold so replaying a held field does not repeatedly add
  // noise or multiply the optical edge falloff into its own history.
  signal += grain / sqrt(power) * u_noise * 0.24;
  signal *= 0.93 + 0.07 * smoothstep(0.0, 0.08, p.x / u_res.x)
    * (1.0 - smoothstep(0.92, 1.0, p.x / u_res.x));

  vec3 history = texture(u_history, v_uv).rgb;
  float historyLum = dot(history, vec3(0.299, 0.587, 0.114));
  float scanned = step(p.y / u_res.y, u_picturePhase);
  if (u_haveHistory > 0.5) {
    signal = mix(historyLum, signal, mix(scanned, u_newPicture, u_hold));
    signal = max(signal, historyLum * u_persistence);
    signal = mix(signal, historyLum, u_vidiconLag * (1.0 - scanned) * 0.75);
  }
  if (u_interlace > 0.5 && mod(p.y + u_frame, 2.0) > 0.5) signal *= 0.965;
  fragColor = vec4(vec3(clamp(signal, 0.0, 1.0)), 1.0);
}
`;

type ApolloOptions = FilterOptionValues &
  Partial<typeof defaults> & {
    _frameIndex?: number;
    _prevOutput?: Uint8ClampedArray | null;
  };

const finiteClamp = (value: unknown, fallback: number, low: number, high: number): number => {
  const numeric = Number(value);
  return Math.max(low, Math.min(high, Number.isFinite(numeric) ? numeric : fallback));
};

export const apolloFramesPerPicture = (mode: unknown, previewRate: unknown): number => {
  const highResolution = String(mode) === "1280_0625";
  const previewFps = finiteClamp(previewRate, defaults.animSpeed, 1, 30);
  return previewFps / (highResolution ? 0.625 : 10);
};

export interface ApolloTiming {
  pictureIndex: number;
  picturePhase: number;
  newPicture: boolean;
}

export const apolloTiming = (
  mode: unknown,
  previewRate: unknown,
  frameIndex: unknown,
): ApolloTiming => {
  const highResolution = String(mode) === "1280_0625";
  const previewFps = finiteClamp(previewRate, defaults.animSpeed, 1, 30);
  const frame = Math.floor(finiteClamp(frameIndex, 0, 0, Number.MAX_SAFE_INTEGER));
  const cameraNumerator = highResolution ? 5 : 10;
  const cameraDenominator = highResolution ? 8 : 1;
  const pictures = (frame * cameraNumerator) / (previewFps * cameraDenominator);
  const pictureIndex = Math.floor(pictures + 1e-12);
  const rawPhase = pictures - pictureIndex;
  const picturePhase = rawPhase < 1e-10 ? 0 : Math.min(1, Math.max(0, rawPhase));
  const previousPictures =
    (Math.max(0, frame - 1) * cameraNumerator) / (previewFps * cameraDenominator);
  const previousIndex = Math.floor(previousPictures + 1e-12);
  return {
    pictureIndex,
    picturePhase,
    newPicture: frame === 0 || pictureIndex !== previousIndex,
  };
};

const apolloSstv = fragmentFilter<ApolloOptions>({
  name: "Apollo Slow-Scan TV",
  key: "apolloSstv:v2",
  defaults,
  source: FS,
  unavailable: glUnavailableStub,
  previousOutput: (frame) => Math.floor(frame) > 0,
  uniforms(options, index, width, _height, previous) {
    const frame = Math.floor(finiteClamp(index, 0, 0, Number.MAX_SAFE_INTEGER));
    const timing = apolloTiming(options.mode, options.animSpeed, frame);
    return {
      u_haveHistory: previous ? 1 : 0,
      u_virtualLines: String(options.mode) === "1280_0625" ? 1280 : 320,
      // A line lasts 1/3200 or 1/800 of a second, of which a tenth is blank.
      u_sigma: Math.max(
        0.2,
        (0.1325 / finiteClamp(options.bandwidth, defaults.bandwidth, 0.1, 0.8)) *
          (width / (String(options.mode) === "1280_0625" ? 1125 : 281)),
      ),
      u_unit: width / 960,
      u_persistence: finiteClamp(options.phosphorPersistence, defaults.phosphorPersistence, 0, 1),
      u_vidiconLag: finiteClamp(options.vidiconLag, defaults.vidiconLag, 0, 1),
      u_bloom: finiteClamp(options.vidiconBloom, defaults.vidiconBloom, 0, 1),
      u_hold: options.discHold === false ? 0 : 1,
      u_interlace: options.interlace === false ? 0 : 1,
      u_frame: frame,
      u_picturePhase: timing.picturePhase,
      u_pictureIndex: timing.pictureIndex,
      u_newPicture: timing.newPicture ? 1 : 0,
      u_noise: finiteClamp(options.rfNoise, defaults.rfNoise, 0, 1),
      u_syncError: finiteClamp(options.syncError, defaults.syncError, 0, 1),
      u_seed: finiteClamp(options.randomSeed, defaults.randomSeed, 0, 9999),
    };
  },
  details: (_, u) => (u.u_virtualLines === 1280 ? "1280/0.625" : "320/10") + " NASA converter",
});

export default defineFilter({
  history: { prevOutput: true },
  name: "Apollo Slow-Scan TV",
  func: apolloSstv,
  optionTypes,
  options: defaults,
  defaults,
  description: "Apollo slow-scan camera and RCA kinescope/vidicon magnetic-disc ground conversion",
  temporal: true,
  autoAnimate: true,
  autoAnimateFps: 30,
  requiresGL: true,
});
