import { ACTION, BOOL, ENUM, PALETTE, RANGE } from "../constants/controlTypes";
import { defineFilter } from "./types";
import { nearest } from "../palettes/index";
import { applyPalettePassToCanvas, paletteIsIdentity } from "../palettes/backend";
import { logFilterBackend } from "../utils/index";
import { TAPE_SPEEDS, type TapeSpeed } from "./vhsNtscConformance";
import { renderVHSNTSCGL } from "./vhsNtscGL";

export const optionTypes = {
  tapeSpeed: {
    type: ENUM,
    label: "Format",
    options: [
      { name: "VHS SP", value: "SP", desc: "240 lines of detail and 40 of color." },
      {
        name: "VHS LP",
        value: "LP",
        desc: "Softer and noisier than SP, as the tape runs at half the speed.",
      },
      {
        name: "VHS EP / SLP",
        value: "EP",
        desc: "The softest and noisiest, at a third of the speed.",
      },
      { name: "S-VHS", value: "SVHS", desc: "400 lines of detail, but no more color than VHS." },
      { name: "Betamax", value: "BETAMAX", desc: "250 lines, with slightly finer color than VHS." },
      { name: "Video8", value: "VIDEO8", desc: "The small tape of camcorders, cleaner than VHS." },
      { name: "Hi8", value: "HI8", desc: "400 lines, but no more color than Video8." },
      {
        name: "U-matic",
        value: "UMATIC",
        desc: "The low-band tape of newsrooms and schools: 250 lines with little noise.",
      },
      {
        name: "LaserDisc",
        value: "LASERDISC",
        desc: "425 lines and the finest color. It has specks, but no tape faults.",
      },
      { name: "No tape", value: "NONE", desc: "Only the composite signal." },
    ],
    default: "LP",
    desc: "What the picture was recorded on. Noise and tape faults left at their defaults follow the format",
  },
  signalSize: {
    type: ENUM,
    options: [
      {
        name: "NTSC line",
        value: "LINE",
        desc: "754 samples and 480 lines, so that pictures of any size are equally soft.",
      },
      {
        name: "One sample per pixel",
        value: "PIXEL",
        desc: "The older behavior. Large pictures come out sharper than the format was.",
      },
    ],
    default: "LINE",
    desc: "How finely the picture is sampled for the signal",
  },
  fieldMode: {
    type: ENUM,
    options: [
      { name: "Interleaved", value: "INTERLEAVED" },
      { name: "Both / progressive", value: "BOTH" },
      { name: "Upper field", value: "UPPER" },
      { name: "Lower field", value: "LOWER" },
    ],
    default: "INTERLEAVED",
    desc: "How scanline fields drive carrier phase and source-line selection",
  },
  filterType: {
    type: ENUM,
    options: [
      { name: "Butterworth (sharper)", value: "BUTTERWORTH" },
      { name: "Constant K (blurrier)", value: "CONSTANT_K" },
    ],
    default: "BUTTERWORTH",
    desc: "Shape of the luma and chroma bandwidth filters",
  },
  demodulation: {
    type: ENUM,
    options: [
      { name: "Notch", value: "NOTCH", desc: "Simple, with crawling dots on color edges." },
      {
        name: "One-line comb",
        value: "ONE_LINE_COMB",
        desc: "Fewer crawling dots, with slight vertical blur.",
      },
      {
        name: "Two-line comb",
        value: "TWO_LINE_COMB",
        desc: "Fewest crawling dots, with more vertical blur.",
      },
      {
        name: "Separate (S-Video)",
        value: "SVIDEO",
        desc: "Detail and color never share a wire, so there are no crawling dots.",
      },
    ],
    default: "NOTCH",
    desc: "How detail and color are told apart. In place of Notch, S-VHS, Video8 and Hi8 use Separate and LaserDisc a one-line comb",
  },
  compositeSharpness: {
    type: RANGE,
    range: [0, 2],
    step: 0.05,
    default: 1,
    desc: "Pre-emphasis applied before composite modulation",
  },
  compositeNoise: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.05,
    desc: "Noise injected into the modulated composite waveform",
  },
  snow: {
    type: RANGE,
    range: [0, 0.1],
    step: 0.00025,
    default: 0.00025,
    desc: "Sparse RF transients and white speckles",
  },
  snowAnisotropy: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.5,
    desc: "Clump snow into horizontal tape lines",
  },
  headSwitching: {
    type: RANGE,
    range: [0, 160],
    step: 1,
    default: 72,
    desc: "Horizontal displacement in the bottom head-switching band",
  },
  headSwitchingHeight: {
    type: RANGE,
    range: [0, 64],
    step: 1,
    default: 8,
    desc: "Height of the bottom head-switching band",
  },
  trackingNoise: {
    type: RANGE,
    range: [0, 60],
    step: 1,
    default: 15,
    desc: "Wavy time-base error near the bottom of the image",
  },
  trackingHeight: {
    type: RANGE,
    range: [0, 96],
    step: 1,
    default: 12,
    desc: "Height of the tracking disturbance region",
  },
  edgeWave: {
    type: RANGE,
    range: [0, 8],
    step: 0.1,
    default: 0.5,
    desc: "Slow whole-frame VHS edge waviness",
  },
  lumaSmear: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.5,
    desc: "Asymmetric horizontal luminance smear",
  },
  tapeSharpness: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.25,
    desc: "How much the player sharpens edges after the tape has softened them",
  },
  ringing: {
    type: RANGE,
    range: [0, 8],
    step: 0.1,
    default: 4,
    desc: "Echoes beside sharp edges. S-VHS, Video8, Hi8 and LaserDisc have none at the default",
  },
  ringingFrequency: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.45,
    desc: "How close together the echoes are",
  },
  ringingPower: {
    type: RANGE,
    range: [0.25, 8],
    step: 0.25,
    default: 4,
    desc: "How far the echoes reach",
  },
  lumaNoise: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.01,
    desc: "Noise added after luma demodulation",
  },
  chromaNoise: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.1,
    desc: "Low-frequency noise in the decoded color signal",
  },
  chromaPhaseNoise: {
    type: RANGE,
    range: [0, 1],
    step: 0.001,
    default: 0.001,
    desc: "Random per-line hue flutter from chroma carrier timing error",
  },
  chromaPhaseError: {
    type: RANGE,
    range: [-1, 1],
    step: 0.01,
    default: 0,
    desc: "Constant chroma phase error, expressed as a half-turn",
  },
  chromaDelayH: {
    type: RANGE,
    range: [-12, 12],
    step: 0.5,
    default: 0,
    desc: "Additional horizontal chroma delay in pixels",
  },
  chromaDelayV: {
    type: RANGE,
    range: [-4, 4],
    step: 1,
    default: 0,
    desc: "Additional vertical chroma delay in scanlines",
  },
  chromaLoss: {
    type: RANGE,
    range: [0, 0.25],
    step: 0.000025,
    default: 0.000025,
    desc: "Probability that a scanline loses all color",
  },
  chromaVertBlend: {
    type: BOOL,
    default: true,
    desc: "Blend the color of each line with the one before, which removes the color of the neighboring track. U-matic and LaserDisc do not",
  },
  dropout: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.1,
    desc: "How often the signal is lost for a moment: streaks on tape, specks on a disc. High values look like laser rot",
  },
  dropoutCompensation: {
    type: BOOL,
    default: true,
    desc: "Fill a lost part with the line before it. Without this it is white",
  },
  copies: {
    type: RANGE,
    range: [1, 5],
    step: 1,
    default: 1,
    desc: "1 is the first recording. Each copy of a copy is softer and noisier, and its color slips further down the picture",
  },
  randomSeed: {
    type: RANGE,
    range: [0, 9999],
    step: 1,
    default: 0,
    desc: "Deterministic noise and defect seed",
  },
  animSpeed: {
    type: RANGE,
    rate: true,
    range: [1, 30],
    step: 1,
    default: 12,
    desc: "Preview animation frame rate",
  },
  animate: {
    type: ACTION,
    label: "Animate",
    toggle: true,
    action: (actions: any, inputCanvas: any, _filterFunc: any, options: any) => {
      if (actions.isAnimating()) {
        actions.stopAnimLoop();
      } else {
        actions.startAnimLoop(inputCanvas, options.animSpeed || 12);
      }
    },
    desc: "Keeps running the filter, so that it moves on a still image too",
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette and quantization" },
};

export const defaults = {
  tapeSpeed: optionTypes.tapeSpeed.default,
  signalSize: optionTypes.signalSize.default,
  fieldMode: optionTypes.fieldMode.default,
  filterType: optionTypes.filterType.default,
  demodulation: optionTypes.demodulation.default,
  compositeSharpness: optionTypes.compositeSharpness.default,
  compositeNoise: optionTypes.compositeNoise.default,
  snow: optionTypes.snow.default,
  snowAnisotropy: optionTypes.snowAnisotropy.default,
  headSwitching: optionTypes.headSwitching.default,
  headSwitchingHeight: optionTypes.headSwitchingHeight.default,
  trackingNoise: optionTypes.trackingNoise.default,
  trackingHeight: optionTypes.trackingHeight.default,
  edgeWave: optionTypes.edgeWave.default,
  lumaSmear: optionTypes.lumaSmear.default,
  tapeSharpness: optionTypes.tapeSharpness.default,
  ringing: optionTypes.ringing.default,
  ringingFrequency: optionTypes.ringingFrequency.default,
  ringingPower: optionTypes.ringingPower.default,
  lumaNoise: optionTypes.lumaNoise.default,
  chromaNoise: optionTypes.chromaNoise.default,
  chromaPhaseNoise: optionTypes.chromaPhaseNoise.default,
  chromaPhaseError: optionTypes.chromaPhaseError.default,
  chromaDelayH: optionTypes.chromaDelayH.default,
  chromaDelayV: optionTypes.chromaDelayV.default,
  chromaLoss: optionTypes.chromaLoss.default,
  chromaVertBlend: optionTypes.chromaVertBlend.default,
  dropout: optionTypes.dropout.default,
  dropoutCompensation: optionTypes.dropoutCompensation.default,
  copies: optionTypes.copies.default,
  randomSeed: optionTypes.randomSeed.default,
  animSpeed: optionTypes.animSpeed.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

const FIELD_MODE: Record<string, number> = {
  INTERLEAVED: 0,
  BOTH: 1,
  UPPER: 2,
  LOWER: 3,
};

const FILTER_TYPE: Record<string, number> = {
  BUTTERWORTH: 0,
  CONSTANT_K: 1,
};

const DEMODULATION: Record<string, number> = {
  NOTCH: 0,
  ONE_LINE_COMB: 1,
  TWO_LINE_COMB: 2,
  SVIDEO: 3,
};

// Radii for the simple renderer, used where the GPU cannot draw to float textures.
const SIMPLE_PROFILE: Record<TapeSpeed, [luma: number, chroma: number, delay: number]> = {
  NONE: [0, 0, 0],
  SP: [1, 4, 4],
  LP: [2, 6, 5],
  EP: [3, 8, 6],
  SVHS: [0, 4, 4],
  BETAMAX: [1, 4, 4],
  VIDEO8: [1, 4, 4],
  HI8: [0, 4, 4],
  UMATIC: [1, 4, 4],
  LASERDISC: [0, 2, 2],
};

type Baseline = Partial<Record<keyof typeof defaults, number | string | boolean>> & {
  noise?: number;
};

/**
 * Noise for a signal-to-noise ratio in dB, relative to the 43 dB of VHS. A wider band lets more
 * noise through, so the second number brings the ratio in the finished picture to the rated one.
 */
const quieter = (ratio: number, wider = 0): number => 10 ** ((43 - ratio - wider) / 20);

// How a format differs from VHS in the controls that are still at their defaults.
const BASELINES: Partial<Record<TapeSpeed, Baseline>> = {
  // The slower tape has tracks half and a third as wide, and noise grows as the root of that:
  // 3 and 4.8 dB. No published ratings were found for either.
  LP: { noise: quieter(40, -1.2) },
  EP: { noise: quieter(38.2, -3.1) },
  SVHS: { noise: quieter(46, 6.3), demodulation: "SVIDEO", ringing: 0, lumaSmear: 0 },
  // A camcorder records what its sensor sees, with no composite signal in between.
  VIDEO8: { noise: quieter(45, 2.5), demodulation: "SVIDEO", ringing: 0, lumaSmear: 0 },
  HI8: { noise: quieter(45, 6.4), demodulation: "SVIDEO", ringing: 0, lumaSmear: 0 },
  // Guard bands between the tracks leave no color of a neighbor to cancel.
  UMATIC: { noise: quieter(46), chromaVertBlend: false },
  // The disc holds the composite signal itself. It has no heads to switch and no color-under.
  LASERDISC: {
    noise: quieter(52, 1.9),
    demodulation: "ONE_LINE_COMB",
    compositeSharpness: 0,
    ringing: 0,
    lumaSmear: 0,
    headSwitching: 0,
    trackingNoise: 0,
    edgeWave: 0,
    chromaVertBlend: false,
  },
};

type VHSNTSCOptions = typeof defaults & { _frameIndex?: number };

export function ntscSettings(chosen: VHSNTSCOptions) {
  const format = (TAPE_SPEEDS as readonly string[]).includes(chosen.tapeSpeed)
    ? (chosen.tapeSpeed as TapeSpeed)
    : "LP";
  const [lumaRadius, chromaRadius, tapeChromaDelay] = SIMPLE_PROFILE[format];
  const { noise = 1, ...baseline } = BASELINES[format] ?? {};
  const options: VHSNTSCOptions = { ...chosen };
  for (const [key, value] of Object.entries(baseline)) {
    const name = key as keyof typeof defaults;
    if ((chosen[name] ?? defaults[name]) === defaults[name])
      Object.assign(options, { [name]: value });
  }
  const copies = format === "NONE" ? 1 : Math.min(5, Math.max(1, Math.round(chosen.copies ?? 1)));
  // The noise of each copy adds to that of the last.
  const level = (name: "compositeNoise" | "lumaNoise" | "chromaNoise") =>
    chosen[name] === defaults[name] ? chosen[name] * noise : chosen[name];
  const frame = Number(options._frameIndex ?? 0);

  return {
    frame,
    seed: options.randomSeed,
    fieldMode: FIELD_MODE[options.fieldMode] ?? FIELD_MODE.INTERLEAVED,
    filterType: FILTER_TYPE[options.filterType] ?? FILTER_TYPE.BUTTERWORTH,
    demodulation: DEMODULATION[options.demodulation] ?? DEMODULATION.NOTCH,
    tapeSpeed: TAPE_SPEEDS.indexOf(format),
    raster: options.signalSize !== "PIXEL",
    copies,
    // The first tape of a "No tape" signal does not exist, so it cannot have gaps either.
    dropout: format === "NONE" ? 0 : Math.max(0, options.dropout ?? 0) * copies,
    dropoutCompensation: options.dropoutCompensation ?? true,
    disc: format === "LASERDISC",
    lumaRadius,
    chromaRadius,
    tapeChromaDelay,
    compositeSharpness: options.compositeSharpness,
    compositeNoise: level("compositeNoise"),
    snow: options.snow,
    snowAnisotropy: options.snowAnisotropy,
    headSwitching: options.headSwitching,
    headSwitchingHeight: options.headSwitchingHeight,
    trackingNoise: options.trackingNoise,
    trackingHeight: options.trackingHeight,
    edgeWave: options.edgeWave,
    chromaDelayH: options.chromaDelayH,
    // Blending with the line before puts the color half a line lower with each copy.
    chromaDelayV:
      options.chromaDelayV - (options.chromaVertBlend ? Math.floor((copies - 1) / 2) : 0),
    chromaVertBlend: options.chromaVertBlend,
    chromaLoss: options.chromaLoss,
    chromaPhaseNoise: options.chromaPhaseNoise,
    chromaPhaseError: options.chromaPhaseError,
    lumaSmear: options.lumaSmear,
    // Saved chains created before the conformance port do not contain this
    // option. Never allow a missing legacy value to become a NaN FIR kernel.
    tapeSharpness: Number.isFinite(options.tapeSharpness)
      ? options.tapeSharpness
      : defaults.tapeSharpness,
    ringing: options.ringing,
    ringingFrequency: Number.isFinite(options.ringingFrequency)
      ? options.ringingFrequency
      : defaults.ringingFrequency,
    ringingPower: Number.isFinite(options.ringingPower)
      ? options.ringingPower
      : defaults.ringingPower,
    lumaNoise: level("lumaNoise") * Math.sqrt(copies),
    chromaNoise: level("chromaNoise") * Math.sqrt(copies),
  };
}
const vhsNtsc = (
  input: HTMLCanvasElement | OffscreenCanvas,
  options: VHSNTSCOptions = defaults,
) => {
  const width = input.width;
  const height = input.height;
  const rendered = renderVHSNTSCGL(input, width, height, ntscSettings(options));
  if (!rendered) return input;

  const identity = paletteIsIdentity(options.palette);
  const output = identity
    ? rendered
    : applyPalettePassToCanvas(rendered, width, height, options.palette);
  logFilterBackend(
    "VHS / NTSC",
    "WebGL2",
    `${options.tapeSpeed}+${options.demodulation}${identity ? "" : "+palettePass"}`,
  );
  return output ?? input;
};

export default defineFilter({
  name: "VHS / NTSC",
  func: vhsNtsc,
  options: defaults,
  optionTypes,
  defaults,
  temporal: true,
  requiresGL: true,
});
