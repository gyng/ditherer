import { FLASH_FS, resolveFlash } from "../filters/digicamFlash";
import { FILM_BURN_FS, MAX_SPOTS, burnSpots } from "../filters/filmBurn";
import { FS as MOIRE, patternId } from "../filters/moireAliasing";
import { gameboySensor } from "../filters/gameboyCamera";
import { FS as GAMEBOY } from "../filters/gameboyCameraGL";
import { FS as NOKIA } from "../filters/nokiaLcdGL";
import { SHAPE_TO_ID } from "../filters/bokeh";
import { BOKEH_FS } from "../filters/bokehGL";
import {
  XRAY_ATTENUATE_FS,
  XRAY_BLUR_FS,
  XRAY_DEVELOP_FS,
  resolveRadiograph,
} from "../filters/xray";
import { gaussianPairs } from "../utils/gaussianBlurPass";
import type { FilterOptionValues } from "../filters/types";
import { screenMaterial } from "./fixedMaterials";
import { textureShader } from "./texturePass";
import { emitFragment } from "./emitShade";

function burnProgram() {
  const spots = Array.from({ length: MAX_SPOTS }, (_, i) => `triple(${7 + 3 * i})`);
  const source = emitFragment(
    FILM_BURN_FS,
    new Map([
      ["u_source", { text: "source", width: 4 }],
      ["u_res", { text: "vec2f(dims())", width: 2 }],
      ["u_spotCount", { text: "i32(arg(0))", width: 1 }],
      ["u_intensity", { text: "arg(1)", width: 1 }],
      ["u_warmth", { text: "arg(2)", width: 1 }],
      ["u_distortion", { text: "arg(3)", width: 1 }],
      ["u_blistering", { text: "arg(4)", width: 1 }],
      ["u_roughness", { text: "arg(5)", width: 1 }],
      ["u_seed", { text: "arg(6)", width: 1 }],
      ["u_spots", { text: `array<vec3f,${MAX_SPOTS}>(${spots.join(",")})`, width: 3 }],
    ]),
  );
  return source ? textureShader(source, { smooth: false }) : null;
}
let burn: ReturnType<typeof burnProgram> | undefined;
function filmBurn(o: FilterOptionValues, w: number, h: number) {
  if (burn === undefined) burn = burnProgram();
  if (!burn) return null;
  const seed = Number(o.seed);
  const { spots, count } = burnSpots(w, h, seed, Number(o.hotspots));
  const args = [
    count,
    Number(o.intensity),
    Number(o.warmth),
    Number(o.distortion),
    Number(o.blistering),
    Number(o.roughness),
    seed * 0.017,
    ...spots,
  ];
  return [{ args, body: "", render: burn(w, h, false) }];
}

function xrayProgram() {
  const inputs = new Map([
    ["u_source", { text: "source", width: 4 }],
    ["u_res", { text: "vec2f(dims())", width: 2 }],
    ["u_attenuation", { text: "arg(0)", width: 1 }],
    ["u_densitySource", { text: "i32(arg(1))", width: 1 }],
    ["u_sigma", { text: "arg(2)", width: 1 }],
    ["u_radius", { text: "i32(arg(3))", width: 1 }],
    ["u_scatterMix", { text: "arg(4)", width: 1 }],
    ["u_dose", { text: "arg(5)", width: 1 }],
    ["u_mottle", { text: "arg(6)", width: 1 }],
    ["u_seed", { text: "arg(7)", width: 1 }],
    ["u_positive", { text: "i32(arg(8))", width: 1 }],
    ["u_tint", { text: "triple(9)", width: 3 }],
    ["u_tintStrength", { text: "arg(12)", width: 1 }],
    ["u_input", { text: "state", width: 4 }],
    ["u_primary", { text: "guide", width: 4 }],
    ["u_scatter", { text: "state", width: 4 }],
  ]);
  const source = emitFragment(XRAY_ATTENUATE_FS, inputs);
  inputs.set("u_axis", { text: "vec2f(1,0)", width: 2 });
  const x = emitFragment(XRAY_BLUR_FS, inputs);
  inputs.set("u_axis", { text: "vec2f(0,1)", width: 2 });
  const y = emitFragment(XRAY_BLUR_FS, inputs);
  const final = emitFragment(XRAY_DEVELOP_FS, inputs);
  // Each pass reads only the red channel of the transmission field.
  return source && x && y && final
    ? textureShader(final, {
        smooth: false,
        field: { source, scale: 1, retain: true, blur: [x, y] },
      })
    : null;
}

let xrayShader: ReturnType<typeof xrayProgram> | undefined;
function xray(o: FilterOptionValues, w: number, h: number, frame: number) {
  if (xrayShader === undefined) xrayShader = xrayProgram();
  if (!xrayShader) return null;
  const p = resolveRadiograph({ ...o, _frameIndex: frame });
  const args = [
    p.attenuation,
    p.inverse,
    p.sigma,
    p.loopRadius,
    p.scatter,
    p.dose,
    p.mottle,
    p.seed,
    p.positive,
    p.tint[0],
    p.tint[1],
    p.tint[2],
    p.tintStrength,
  ];
  return [{ args, body: "", render: xrayShader(w, h, false) }];
}

// Use the WebGL kernel's paired linear taps and the same RGBA8 targets.
// The weights are computed once per radius rather than once per pixel.
function blur(horizontal: boolean) {
  const input = horizontal ? "source" : "state";
  const axis = horizontal ? "vec2f(1,0)" : "vec2f(0,1)";
  return `
fn hasDepth()->bool{return false;}
@fragment fn effect(in:Quad)->@location(0) vec4f{
  let step=${axis}/vec2f(dims());
  var sum=textureSampleLevel(${input},filtering,in.uv,0.0)*arg(11);
  let count=u32(arg(12));
  for(var i=0u;i<count;i++){
    let delta=step*arg(13u+2u*i);
    let weight=arg(14u+2u*i);
    sum+=(textureSampleLevel(${input},filtering,in.uv+delta,0.0)
         +textureSampleLevel(${input},filtering,in.uv-delta,0.0))*weight;
  }
  return sum;
}`;
}
function bokehProgram() {
  const source = emitFragment(
    BOKEH_FS,
    new Map([
      ["u_input", { text: "state", width: 4 }],
      ["u_source", { text: "source", width: 4 }],
      ["u_res", { text: "vec2f(dims())", width: 2 }],
      ["u_radius", { text: "arg(0)", width: 1 }],
      ["u_threshold", { text: "arg(1)", width: 1 }],
      ["u_intensity", { text: "arg(2)", width: 1 }],
      ["u_shape", { text: "i32(arg(3))", width: 1 }],
      ["u_softness", { text: "arg(4)", width: 1 }],
      ["u_edgeFringe", { text: "arg(5)", width: 1 }],
      ["u_rotation", { text: "arg(6)", width: 1 }],
      ["u_catsEye", { text: "arg(7)", width: 1 }],
      ["u_edgeRing", { text: "arg(8)", width: 1 }],
      ["u_bubble", { text: "arg(9)", width: 1 }],
      ["u_localDetect", { text: "arg(10)", width: 1 }],
    ]),
  );
  return source
    ? textureShader(source, {
        field: { source: blur(true), scale: 1, format: "rgba8unorm", blur: [blur(false)] },
      })
    : null;
}
let bokehShader: ReturnType<typeof bokehProgram> | undefined;
let kernel: { radius: number; taps: number[] } | undefined;
function bokeh(o: FilterOptionValues, w: number, h: number) {
  if (bokehShader === undefined) bokehShader = bokehProgram();
  const r = Number(o.radius);
  if (!bokehShader || !Number.isFinite(r) || r < 2 || r > 30) return null;
  if (kernel?.radius !== r) {
    const { center, pairs } = gaussianPairs(r / 2, Math.ceil(1.5 * r));
    kernel = { radius: r, taps: [center, pairs.length, ...pairs.flat()] };
  }
  const args = [
    r,
    Number(o.threshold),
    Number(o.intensity),
    SHAPE_TO_ID[String(o.shape)] ?? 0,
    Number(o.softness),
    Number(o.edgeFringe),
    Number(o.rotation),
    Number(o.catsEye),
    Number(o.edgeRing),
    Number(o.bubble),
    Number(o.localDetect),
    ...kernel.taps,
  ];
  if (!args.every(Number.isFinite)) return null;
  return [{ args, body: "", render: bokehShader(w, h, false) }];
}

export const cameraEffects = {
  Bokeh: bokeh,
  "X-Ray": xray,
  "Film Burn": filmBurn,
  "Digicam Flash": screenMaterial(FLASH_FS, false, (o, _, w, h) => {
    const p = resolveFlash(o, w, h);
    return {
      u_center: [p.centerX, p.centerY],
      u_flashGain: p.flashGain,
      u_falloff: p.falloff,
      u_ambient: p.ambient,
      u_edgeBurn: p.edgeBurn,
      u_saturation: p.saturation,
      u_warmth: p.warmth,
    };
  }),
  "Moiré / Aliasing": screenMaterial(MOIRE, false, (o, frame) => ({
    u_cellSize: Number(o.cellSize),
    u_sourcePitch: Number(o.sourcePitch),
    u_angle: (Number(o.angle) * Math.PI) / 180,
    u_strength: Number(o.strength),
    u_chroma: Number(o.chroma),
    u_opticalBlur: Number(o.opticalBlur),
    u_phase: frame * Number(o.drift),
    u_pattern: patternId[String(o.pattern)] ?? 0,
  })),
  "Gameboy Camera": screenMaterial(GAMEBOY, false, (o, frame) => {
    const { downW, downH, sensor: s } = gameboySensor({ ...o, _frameIndex: frame });
    return {
      u_downRes: [downW, downH],
      u_contrast: s.contrast,
      u_exposure: s.exposure,
      u_gain: s.gain,
      u_bias: s.bias,
      u_invert: s.invert,
      u_edgeMode: s.edgeMode,
      u_edgeEnhance: s.edgeEnhance,
      u_kernel: [s.kernelP, s.kernelM, s.kernelX],
      u_sensorNoise: s.sensorNoise,
      u_seed: s.randomSeed,
      u_frame: s.frame % 256,
      u_ditherStrength: s.ditherStrength,
    };
  }),
  "Nokia LCD": screenMaterial(NOKIA, false, (o) => ({
    u_downRes: [Number(o.columns), Number(o.rows)],
    u_threshold: Number(o.threshold),
    u_contrast: Number(o.contrast),
    u_ditherStrength: Number(o.ditherStrength),
    u_pixelGrid: +!!o.pixelGrid,
  })),
};
