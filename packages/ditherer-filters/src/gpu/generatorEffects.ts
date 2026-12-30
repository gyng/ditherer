import { FS as FLOW } from "../filters/flowFieldGL";
import { FS as FRACTAL } from "../filters/fractalGL";
import { FS as NOISE } from "../filters/noiseGeneratorGL";
import { FS as GRADIENT, buildPerm } from "../filters/colorGradientNoiseGL";
import { FLAME_FS, VAR_ID } from "../filters/fractalFlame";
import { LIC_FS } from "../filters/lic";
import { PAPER_FS, BLUR_FS } from "../filters/layeredPaper";
import type { FilterOptionValues } from "../filters/types";
import { screenMaterial, rgb } from "./fixedMaterials";
import { textureShader } from "./texturePass";
import { emitFragment } from "./emitShade";

type Program = ReturnType<typeof textureShader>;
const common = () =>
  new Map([
    ["u_source", { text: "source", width: 4 }],
    ["u_res", { text: "vec2f(dims())", width: 2 }],
  ]);

// A 512-byte permutation supplies the gradient values. Populate the lookup
// texture only when the seed changes, using the same shuffle as WebGL.
let gradientSource: string | null | undefined;
let gradient: { seed: number; render: Program } | undefined;
function colorNoise(o: FilterOptionValues, w: number, h: number) {
  const seed = Number(o.seed);
  const args = [Number(o.scale), ...rgb(o.color1), ...rgb(o.color2), Number(o.mix)];
  if (!Number.isSafeInteger(seed) || seed < 0 || !args.every(Number.isFinite)) return null;
  if (gradientSource === undefined) {
    const inputs = common();
    inputs.set("u_perm", { text: "state", width: 4 });
    inputs.set("u_scale", { text: "arg(0)", width: 1 });
    inputs.set("u_color1", { text: "triple(1)", width: 3 });
    inputs.set("u_color2", { text: "triple(4)", width: 3 });
    inputs.set("u_mix", { text: "arg(7)", width: 1 });
    gradientSource = emitFragment(GRADIENT, inputs);
  }
  if (!gradientSource) return null;
  if (gradient?.seed !== seed) {
    const values = buildPerm(seed);
    const data = new Uint8Array(values.length * 4);
    for (let i = 0; i < values.length; i++) data[i * 4] = values[i];
    gradient = {
      seed,
      render: textureShader(gradientSource, { table: { width: values.length, height: 1, data } }),
    };
  }
  return [{ body: "", args, render: gradient.render(w, h, false) }];
}

function paperProgram() {
  const inputs = common();
  inputs.set("u_sigma", { text: "arg(0)", width: 1 });
  inputs.set("u_axis", { text: "vec2f(1,0)", width: 2 });
  inputs.set("u_first", { text: "1.0", width: 1 });
  const horizontal = emitFragment(BLUR_FS, inputs);
  inputs.set("u_axis", { text: "vec2f(0,1)", width: 2 });
  inputs.set("u_first", { text: "0.0", width: 1 });
  inputs.set("u_source", { text: "state", width: 4 });
  const vertical = emitFragment(BLUR_FS, inputs);
  inputs.set("u_source", { text: "source", width: 4 });
  inputs.set("u_blurred", { text: "state", width: 4 });
  inputs.set("u_layers", { text: "arg(1)", width: 1 });
  inputs.set("u_smooth", { text: "arg(2)", width: 1 });
  inputs.set("u_shadow", { text: "arg(3)", width: 1 });
  inputs.set("u_useColor", { text: "arg(4)", width: 1 });
  inputs.set("u_low", { text: "triple(5)", width: 3 });
  inputs.set("u_high", { text: "triple(8)", width: 3 });
  const draw = emitFragment(PAPER_FS, inputs);
  // Preserve both bytes of the 16-bit blurred brightness. A half-float
  // cannot represent all 65,536 levels and can move the cut to another sheet.
  return horizontal && vertical && draw
    ? textureShader(draw, {
        smooth: false,
        field: { source: horizontal, scale: 1, blur: [vertical], format: "rg8unorm" },
      })
    : null;
}

let paper: Program | null | undefined;
function layeredPaper(o: FilterOptionValues, w: number, h: number) {
  if (paper === undefined) paper = paperProgram();
  if (!paper) return null;
  const smooth = Number(o.smooth);
  const args = [
    Math.max(0.5, 0.8 * smooth),
    Number(o.layers),
    smooth,
    Number(o.shadow),
    +!!o.useColor,
    ...rgb(o.low, 255),
    ...rgb(o.high, 255),
  ];
  return [{ args, body: "", render: paper(w, h, false) }];
}

export const generatorEffects = {
  "Color Gradient Noise": colorNoise,
  "Layered Paper": layeredPaper,
  "Noise Generator": screenMaterial(NOISE, false, (o, frame) => ({
    u_type: o.type === "SIMPLEX" ? 1 : o.type === "WORLEY" ? 2 : 0,
    u_scale: Number(o.scale),
    u_octaves: Math.max(1, Math.min(8, Math.round(Number(o.octaves)))),
    u_seed: Number(o.seed) | 0,
    u_turn: (frame * 0.1) % (Math.PI * 2),
    u_colorize: +!!o.colorize,
    u_mix: Number(o.mix),
  })),
  "Flow Field": screenMaterial(FLOW, false, (o) => ({
    u_scale: Number(o.scale),
    u_stepDist: Number(o.strength) / Math.max(1, Number(o.steps)),
    u_steps: Number(o.steps) | 0,
    u_seed: Number(o.seed) >>> 0,
  })),
  Fractal: screenMaterial(FRACTAL, false, (o) => ({
    u_type: +(o.type === "JULIA"),
    u_colorSource: +(o.colorSource !== "IMAGE"),
    u_zoom: Number(o.zoom),
    u_centre: [Number(o.centerX), Number(o.centerY)],
    u_iterations: Math.max(1, Math.min(500, Math.round(Number(o.iterations)))),
    u_julia: [Number(o.juliaR), Number(o.juliaI)],
  })),
  "Fractal Flame": screenMaterial(FLAME_FS, true, (o) => ({
    u_variation: VAR_ID[String(o.variation)] ?? 2,
    u_amount: Number(o.amount),
    u_zoom: Number(o.zoom),
    u_rotate: Number(o.rotate),
    u_taps: Math.max(1, Math.min(8, Math.round(Number(o.taps)))),
    u_tint: rgb(o.tint),
    u_levels: 256,
  })),
  "Line Integral Convolution": screenMaterial(LIC_FS, false, (o) => ({
    u_length: Number(o.length),
    u_steps: Math.max(4, Math.min(64, Math.round(Number(o.steps)))),
    u_contrast: Number(o.contrast),
    u_colorFromSource: +!!o.colorFromSource,
    u_levels: 256,
    u_seed: 7,
  })),
};
