import { ACTION, BOOL, ENUM, PALETTE, RANGE } from "../constants/controlTypes";
import { nearest } from "../palettes/index";
import { fragmentFilter } from "../utils/fragmentFilter";
import { defineFilter, type FilterOptionValues } from "./types";

const SYSTEM = { PAL: "PAL", SECAM: "SECAM" } as const;

const previewRate = (value: unknown, fallback: number): number => {
  const numeric = Number(value);
  return Math.max(1, Math.min(30, Number.isFinite(numeric) ? numeric : fallback));
};

export const optionTypes = {
  system: {
    type: ENUM,
    label: "TV system",
    options: [
      { name: "PAL B/G — 625/50", value: SYSTEM.PAL },
      { name: "SECAM L — 625/50", value: SYSTEM.SECAM },
    ],
    default: SYSTEM.PAL,
    desc: "BT.1700 composite color system",
  },
  chromaBandwidth: {
    type: RANGE,
    range: [0.1, 1.3],
    step: 0.05,
    default: 0.65,
    desc: "Decoded chroma bandwidth in MHz",
  },
  lumaBandwidth: {
    type: RANGE,
    range: [2, 6],
    step: 0.1,
    default: 5,
    desc: "Decoded luminance bandwidth in MHz",
  },
  phaseError: {
    type: RANGE,
    range: [-45, 45],
    step: 0.5,
    default: 8,
    desc: "PAL subcarrier phase error in degrees; alternating phase exposes delay-line cancellation",
  },
  tuningError: {
    type: RANGE,
    range: [-1, 1],
    step: 0.01,
    default: 0.08,
    desc: "SECAM FM discriminator mistuning or PAL burst-reference error",
  },
  delayLine: {
    type: BOOL,
    default: true,
    desc: "Use the one-line chroma delay required by PAL/SECAM decoders",
  },
  crossColor: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.16,
    desc: "Luma energy misidentified as chroma near the color subcarrier",
  },
  crossLuma: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.1,
    desc: "Residual chroma subcarrier pattern visible in luminance",
  },
  channelNoise: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.03,
    desc: "Composite channel noise before color decoding",
  },
  interlace: {
    type: BOOL,
    default: true,
    desc: "Send odd and even lines in turn, so color errors span pairs of lines",
  },
  randomSeed: {
    type: RANGE,
    range: [0, 9999],
    step: 1,
    default: 625,
    desc: "Deterministic channel noise seed",
  },
  animSpeed: {
    type: RANGE,
    rate: true,
    range: [1, 30],
    step: 1,
    default: 25,
    desc: "Preview field rate",
  },
  animate: {
    type: ACTION,
    label: "Animate",
    toggle: true,
    desc: "Advance field phase and channel noise",
    action: (actions: any, inputCanvas: any, _filterFunc: any, options: any) => {
      if (actions.isAnimating()) actions.stopAnimLoop();
      else actions.startAnimLoop(inputCanvas, previewRate(options.animSpeed, 25));
    },
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette quantization" },
};

export const defaults = {
  system: optionTypes.system.default,
  chromaBandwidth: optionTypes.chromaBandwidth.default,
  lumaBandwidth: optionTypes.lumaBandwidth.default,
  phaseError: optionTypes.phaseError.default,
  tuningError: optionTypes.tuningError.default,
  delayLine: optionTypes.delayLine.default,
  crossColor: optionTypes.crossColor.default,
  crossLuma: optionTypes.crossLuma.default,
  channelNoise: optionTypes.channelNoise.default,
  interlace: optionTypes.interlace.default,
  randomSeed: optionTypes.randomSeed.default,
  animSpeed: optionTypes.animSpeed.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

const FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform vec2 u_res;
uniform int u_system;
uniform float u_chromaSigma;
uniform float u_lumaSigma;
uniform float u_carrier;
uniform float u_lines;
uniform float u_phaseError;
uniform float u_tuningError;
uniform float u_delayLine;
uniform float u_crossColor;
uniform float u_crossLuma;
uniform float u_noise;
uniform float u_seed;
uniform float u_frame;
uniform float u_interlace;

const float PI = 3.14159265358979323846;

vec3 sampleRgb(vec2 pixel) {
  vec2 p = clamp(pixel, vec2(0.0), u_res - vec2(1.0));
  return texture(u_source, vec2((p.x + 0.5) / u_res.x, 1.0 - (p.y + 0.5) / u_res.y)).rgb;
}
vec3 toYuv(vec3 c) {
  return vec3(dot(c, vec3(0.299, 0.587, 0.114)),
    dot(c, vec3(-0.14713, -0.28886, 0.436)),
    dot(c, vec3(0.615, -0.51499, -0.10001)));
}
vec3 toRgb(vec3 yuv) {
  return vec3(yuv.x + 1.13983 * yuv.z,
    yuv.x - 0.39465 * yuv.y - 0.58060 * yuv.z,
    yuv.x + 2.03211 * yuv.y);
}
float hash(vec2 p) {
  return fract(sin(dot(p + u_seed, vec2(12.9898, 78.233))) * 43758.5453);
}
float hashLine(float x, float line) { return hash(vec2(x + u_frame * 17.0, line * 1.7)) - 0.5; }
// The row of the picture where a scan line is.
float rowOf(float line) { return floor((clamp(line, 0.0, u_lines - 1.0) + 0.5) * u_res.y / u_lines); }
// Cycles of the color carrier up to a pixel. A line is 283.75 cycles long in PAL.
float carrierPhase(float x, float line, bool sendsU) {
  if (u_system == 0) return x * u_carrier + fract(line * 0.75);
  return x * u_carrier * (sendsU ? 4.25 : 4.40625) / 4.43361875;
}
// The color a set recovers from one line of the composite signal: the band-limited color, and
// what the luma and the noise hold near the carrier.
vec2 lineChroma(float x, float line, float signV, bool sendsU) {
  float row = rowOf(line);
  float reach = max(1.0, u_chromaSigma * 0.21);
  vec2 color = vec2(0.0);
  vec2 leak = vec2(0.0);
  float mean = 0.0;
  float colorWeight = 0.0;
  float leakWeight = 0.0;
  for (int k = -2; k <= 2; k++) mean += toYuv(sampleRgb(vec2(x + float(k), row))).x * 0.2;
  for (int k = -12; k <= 12; k++) {
    float spread = float(k) * reach / u_chromaSigma;
    float w = exp(-0.5 * spread * spread);
    color += toYuv(sampleRgb(vec2(x + float(k) * reach, row))).yz * w;
    colorWeight += w;
    float close = float(k) / u_chromaSigma;
    float v = exp(-0.5 * close * close);
    float signal = (toYuv(sampleRgb(vec2(x + float(k), row))).x - mean) * u_crossColor
      + hashLine(x + float(k), line) * u_noise * 0.16;
    float angle = carrierPhase(x + float(k), line, sendsU) * 2.0 * PI;
    leak += signal * 2.0 * vec2(sin(angle), cos(angle) * signV) * v;
    leakWeight += v;
  }
  return color / colorWeight + leak / leakWeight;
}
vec2 rotateChroma(vec2 c, float angle) {
  float cs = cos(angle), sn = sin(angle);
  return mat2(cs, -sn, sn, cs) * c;
}
vec2 palDecoded(vec2 c, float signV) {
  // The error of the phase has the same sign on all lines. As the sender turns V over on every
  // second line, the hue error turns over too, and averaging two lines cancels it.
  vec2 encoded = rotateChroma(vec2(c.x, c.y * signV), u_phaseError + u_tuningError * 0.22);
  return vec2(encoded.x, encoded.y * signV);
}

void main() {
  vec2 p = vec2(floor(v_uv.x * u_res.x), floor((1.0 - v_uv.y) * u_res.y));
  float line = floor((p.y + 0.5) * u_lines / u_res.y);
  // The line sent before this one is two rows up when the fields interlace.
  float skip = u_interlace > 0.5 ? 2.0 : 1.0;
  float sent = floor(line / skip);
  float parity = mod(sent + (u_interlace > 0.5 ? floor(u_frame) : 0.0), 2.0);
  float signV = parity < 0.5 ? 1.0 : -1.0;
  bool sendsU = parity < 0.5;
  vec2 own = lineChroma(p.x, line, signV, sendsU);
  vec2 before = lineChroma(p.x, line - skip, -signV, !sendsU);
  vec2 chroma;

  if (u_system == 0) {
    vec2 decoded = palDecoded(own, signV);
    chroma = mix(decoded, (decoded + palDecoded(before, -signV)) * 0.5, u_delayLine);
  } else {
    // A line of SECAM has only one of the two color signals. The other comes from the line before.
    vec2 gain = vec2(1.0 + u_tuningError * 0.22, 1.0 - u_tuningError * 0.18);
    own *= gain;
    before *= gain;
    chroma = sendsU
      ? vec2(own.x, before.y * u_delayLine)
      : vec2(before.x * u_delayLine, own.y);
  }

  float row = rowOf(line);
  float luma = 0.0;
  float lumaWeight = 0.0;
  for (int k = -6; k <= 6; k++) {
    float w = exp(-0.5 * float(k * k) / (u_lumaSigma * u_lumaSigma));
    luma += (toYuv(sampleRgb(vec2(p.x + float(k), row))).x
      + hashLine(p.x + float(k), line) * u_noise * 0.16) * w;
    lumaWeight += w;
  }
  luma /= lumaWeight;
  // PAL sends the color as the strength of its carrier, SECAM as the frequency of one that is always on.
  vec2 fine = toYuv(sampleRgb(vec2(p.x, row))).yz;
  float angle = carrierPhase(p.x, line, sendsU) * 2.0 * PI;
  float carrier = u_system == 0
    ? fine.x * sin(angle) + fine.y * cos(angle) * signV
    : 0.115 * sin(angle);
  vec3 rgb = toRgb(vec3(luma + carrier * u_crossLuma, chroma));
  if (u_interlace > 0.5 && mod(line + floor(u_frame), 2.0) > 0.5) rgb *= 0.985;
  fragColor = vec4(clamp(rgb, 0.0, 1.0), 1.0);
}
`;

type Options = FilterOptionValues & Partial<typeof defaults> & { _frameIndex?: number };

/** The visible part of a line, in microseconds. */
const LINE_US = 52;

const finiteClamp = (value: unknown, fallback: number, low: number, high: number): number => {
  const numeric = Number(value);
  return Math.max(low, Math.min(high, Number.isFinite(numeric) ? numeric : fallback));
};

const palSecam = fragmentFilter<Options>({
  name: "PAL / SECAM",
  key: "pal-secam-bt1700",
  source: FS,
  defaults,
  uniforms: (options, time, width, height) => {
    const system = String(options.system) === SYSTEM.SECAM ? 1 : 0;
    const chromaBandwidth = finiteClamp(
      options.chromaBandwidth,
      defaults.chromaBandwidth,
      0.1,
      1.3,
    );
    const lumaBandwidth = finiteClamp(options.lumaBandwidth, defaults.lumaBandwidth, 2, 6);
    // The width of the picture is the 52 µs of an active line. A bell curve this wide lets through
    // 71% of the signal at the given frequency.
    const sigma = (megahertz: number) => Math.max(0.2, ((0.1325 / megahertz) * width) / LINE_US);
    const phaseError = finiteClamp(options.phaseError, defaults.phaseError, -45, 45);
    const tuningError = finiteClamp(options.tuningError, defaults.tuningError, -1, 1);
    const crossColor = finiteClamp(options.crossColor, defaults.crossColor, 0, 1);
    const crossLuma = finiteClamp(options.crossLuma, defaults.crossLuma, 0, 1);
    const channelNoise = finiteClamp(options.channelNoise, defaults.channelNoise, 0, 1);
    const randomSeed = finiteClamp(options.randomSeed, defaults.randomSeed, 0, 9999);
    const frame = Math.max(0, Math.floor(finiteClamp(time, 0, 0, Number.MAX_SAFE_INTEGER)));

    return {
      u_system: system,
      u_chromaSigma: sigma(chromaBandwidth),
      u_lumaSigma: sigma(lumaBandwidth),
      // A small picture has too few pixels for the real carrier.
      u_carrier: Math.min(0.4, (4.43361875 * LINE_US) / Math.max(1, width)),
      u_lines: Math.min(576, height),
      u_phaseError: (phaseError * Math.PI) / 180,
      u_tuningError: tuningError,
      u_delayLine: options.delayLine === false ? 0 : 1,
      u_crossColor: crossColor,
      u_crossLuma: crossLuma,
      u_noise: channelNoise,
      u_seed: randomSeed,
      u_frame: frame % 256,
      u_interlace: options.interlace === false ? 0 : 1,
    };
  },
  details: (_options, values) => `${values.u_system === 1 ? SYSTEM.SECAM : SYSTEM.PAL} 625/50`,
});

export default defineFilter({
  name: "PAL / SECAM",
  func: palSecam,
  optionTypes,
  options: defaults,
  defaults,
  description:
    "BT.1700 PAL/SECAM composite modulation, delay-line decoding, bandwidth and channel faults",
  temporal: true,
  requiresGL: true,
});
