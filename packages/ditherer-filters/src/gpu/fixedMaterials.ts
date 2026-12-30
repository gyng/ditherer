import { filterIndex } from "../filters/index";
import type { FilterOptionValues } from "../filters/types";
import { fragmentSource, uniformSlots } from "../utils/fragmentFilter";
import { defaults as cameraDefaults, mode7Camera } from "../filters/mode7";
import { MODE7_FS, SKY_STYLE_ID } from "../filters/mode7GL";
import {
  defaults as inkDefaults,
  FLOW_FS,
  HATCH_FS,
  hatchStrokes,
} from "../filters/flowCrosshatch";
import { SURFACE } from "../utils/shape";
import { JFA_FS, SEED_FS } from "../utils/sdfJumpFlood";
import { emitFragment } from "./emitShade";
import type { Pass } from "./device";
import { textureShader, type TextureSteps } from "./texturePass";

export type Program = NonNullable<ReturnType<typeof fragmentSource>> & {
  field?: { source: string; scale: number; vertical?: string };
  distance?: true | string;
};

export function rgb(value: unknown, divisor = 1): [number, number, number] {
  if (!Array.isArray(value)) return [NaN, NaN, NaN];
  return [value[0] / divisor, value[1] / divisor, value[2] / divisor];
}

export function screenMaterial(source: string, smooth: boolean, uniforms: Program["uniforms"]) {
  return material({ source, smooth, uniforms, slots: uniformSlots(source) });
}

function programShader(spec: Program, inputs: Parameters<typeof emitFragment>[1]) {
  const code = emitFragment(spec.source, inputs);
  if (!code) return null;
  const steps: TextureSteps = { smooth: !!spec.smooth };
  if (spec.field) {
    const source = emitFragment(spec.field.source, inputs);
    if (!source) return null;
    steps.field = { source, scale: spec.field.scale };
    if (spec.field.vertical) {
      const vertical = emitFragment(spec.field.vertical, inputs);
      if (!vertical) return null;
      steps.field.blur = [vertical];
    }
  }
  if (spec.distance) {
    const settings = new Map(inputs);
    settings.set("u_source", { text: "guide", width: 4 });
    settings.set("u_step", { text: "f32(fx_pass)", width: 1 });
    if (spec.distance !== true) settings.set("u_threshold", { text: "0.5", width: 1 });
    const seed = emitFragment(SEED_FS, settings);
    const jump = emitFragment(JFA_FS, settings);
    if (!seed || !jump) return null;
    steps.distance = { seed, jump };
    if (spec.distance !== true) {
      const mask = emitFragment(spec.distance, inputs);
      if (!mask) return null;
      steps.distance.mask = mask;
    }
  }
  return textureShader(code, steps);
}

export function material(program: string | Program) {
  let render: ReturnType<typeof textureShader> | null | undefined;
  return (
    options: FilterOptionValues,
    width: number,
    height: number,
    frame: number,
    previous = false,
  ): Pass[] | null => {
    const spec: Program | undefined =
      typeof program === "string" ? fragmentSource(filterIndex[program].func) : program;
    if (!spec || render === null) return null;
    const shape = !!spec.shape && options.surface === SURFACE.SHAPE;
    if (spec.shape && !shape && options.surface !== SURFACE.BRIGHTNESS) return null;
    const args = [+shape];
    const inputs = render
      ? undefined
      : new Map([
          ["u_res", { text: "vec2f(dims())", width: 2 }],
          ["u_source", { text: "source", width: 4 }],
          ["u_history", { text: "feedback", width: 4 }],
          ["u_shape", { text: "state", width: 4 }],
          ["u_flow", { text: "state", width: 4 }],
          ["u_warp", { text: "state", width: 4 }],
          ["u_input", { text: "state", width: 4 }],
          ["u_blurred", { text: "state", width: 4 }],
          ["u_sdf", { text: "state", width: 4 }],
          ["u_hasShape", { text: "arg(0)", width: 1 }],
        ]);
    let values;
    try {
      values = spec.uniforms(options, frame, width, height, previous);
    } catch {
      return null;
    } // e.g. a saved color was null.
    for (const { id, width, type } of spec.slots) {
      const value = values[id];
      const i = args.length;
      if (width > 1) {
        if (!Array.isArray(value) || value.length !== width) return null;
        inputs?.set(id, {
          text: width === 2 ? `vec2f(arg(${i}),arg(${i + 1}))` : `triple(${i})`,
          width,
        });
        args.push(...value);
      } else {
        if (typeof value !== "number") return null;
        if (type === "uint" && (Math.fround(value) !== value || value >>> 0 !== value)) return null;
        if (inputs) {
          const number = `arg(${i})`;
          inputs.set(id, {
            text:
              type === "int"
                ? `i32(${number})`
                : type === "uint"
                  ? `u32(${number})`
                  : type === "bool"
                    ? `(${number}!=0.0)`
                    : number,
            width,
          });
        }
        args.push(value);
      }
    }
    if (inputs) render = programShader(spec, inputs);
    if (!render || !args.every((v) => Number.isFinite(v) && Number.isFinite(Math.fround(v))))
      return null;
    return [{ args, body: "", render: render(width, height, shape) }];
  };
}

const names = [
  "Apple II HGR",
  "Baird Televisor",
  "CGA Composite",
  "DLP Color Wheel",
  "Laser Speckle Projector",
  "PAL / SECAM",
  "PLATO Plasma",
  "Quasicrystal Mosaic",
  "Schlieren Optics",
  "Suminagashi Marbling",
  "Foliage Simplifier",
  "Black Hole Lens",
  "Chromatic Prism Tracer",
  "Cone-Traced AO",
  "Fractal Portal",
  "Glass Surface",
  "Heightfield Raymarch",
  "Image Fossil",
  "Luminance Caverns",
  "Portal Hall",
  "Raymarched Maze",
  "Relief Reflections",
  "Silhouette Extrusion",
  "Subsurface Wax",
  "Thin-Film Iridescence",
  "Volumetric Cloud Sculpture",
  "Volumetric Light",
  "Voxel Landscape",
];
export const materials = {
  ...Object.fromEntries(names.map((name) => [name, material(name)])),
  "Mode 7": material({
    source: MODE7_FS,
    slots: uniformSlots(MODE7_FS),
    uniforms(options, frame) {
      const o = { ...cameraDefaults, ...options };
      const c = mode7Camera(o, frame);
      return {
        u_horizon: o.horizon,
        u_fov: o.fov,
        u_yaw: c.yawRad,
        u_pitch: c.pitchRad,
        u_roll: c.rollRad,
        u_cameraX: c.animatedCameraX,
        u_cameraY: c.animatedCameraY,
        u_cameraZ: c.animatedCameraZ,
        u_tile: +!!o.tile,
        u_fly: +!!o.fly,
        u_sky: +!!o.sky,
        u_skyStyle: SKY_STYLE_ID[o.skyStyle] ?? 0,
        u_skyGlow: o.skyGlow,
        u_skyBands: o.skyBands,
        u_skyTwist: o.skyTwist,
        u_levels: 256,
        u_yawDeg: o.yaw,
        u_rollDeg: o.roll,
      };
    },
  }),
  "Flow Crosshatch": material({
    source: HATCH_FS,
    field: { source: FLOW_FS, scale: 3 },
    slots: uniformSlots(HATCH_FS),
    uniforms(options) {
      const o = { ...inkDefaults, ...options };
      const { grain, reach, rarity } = hatchStrokes(o.spacing, o.thickness);
      return {
        u_grain: grain,
        u_reach: reach,
        u_rarity: rarity,
        u_inkColor: [o.inkColor[0], o.inkColor[1], o.inkColor[2]],
        u_paperColor: [o.paperColor[0], o.paperColor[1], o.paperColor[2]],
        u_t1: o.t1,
        u_t2: o.t2,
        u_preserveColor: +!!o.preserveColor,
        u_levels: 256,
      };
    },
  }),
};
