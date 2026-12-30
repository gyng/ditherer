import { FS as SMUDGE_FS } from "../filters/smudgeGL";
import { SHAKE_FS, cameraRig } from "../filters/cameraShake";
import type { FilterOptionValues } from "../filters/types";
import type { WorkerFilterRequest } from "../workers/types";
import { afterDraw } from "./pending";
import { LENS_FS, foldRadius } from "../filters/lensDistortionGL";
import { FS as FLARE_FS } from "../filters/lensFlareGL";
import { FS as GLASS_FS, surfaceId } from "../filters/refractiveGlass";
import { TURB_FS } from "../filters/turbulence";
import { hazeSettings } from "../filters/atmosphericHaze";
import { FS as HAZE_FS } from "../filters/atmosphericHazeGL";
import { ANAMORPH_FS } from "../filters/anamorphicCylinder";
import { directionVector } from "../filters/isometricExtrude";
import { IE_FS } from "../filters/isometricExtrudeGL";
import { DISPLACE_DIR_ID, DISPLACE_FS } from "../filters/displaceGL";
import { LIQUIFY_FS } from "../filters/liquifyGL";
import { FS as SCULPT_FS, OPERATION_ID, SHAPE_ID } from "../filters/sdfBooleanSculpt";
import { FS as FLOW_FS, MODE_ID as FLOW_MODES } from "../filters/sdfFlowWarp";
import { FS as AXIS_FS } from "../filters/sdfMedialAxis";
import { FS as MELT_FS, SHAPE_FS } from "../filters/sdfMelt";
import { RENDER_FS as STYLIZE_FS, MODE_ID as STYLE_MODES } from "../filters/sdfStylize";
import { SEED_FS } from "../utils/sdfJumpFlood";
import { BLUR_H_LUM_FS, BLUR_V_FS } from "../utils/displacementBlur";
import { uniformSlots } from "../utils/fragmentFilter";
import { material, type Program, rgb, screenMaterial as warp } from "./fixedMaterials";

export const foldedLens = warp(LENS_FS, true, (o) => {
  const k1 = Number(o.k1),
    k2 = Number(o.k2);
  return { u_k1: k1, u_k2: k2, u_zoom: Number(o.zoom), u_levels: 256, u_rFold: foldRadius(k1, k2) };
});

const shake = warp(SHAKE_FS, true, (o, _, w, h) => ({
  u_resolution: [w, h],
  u_centerPx: [(w - 1) * 0.5, (h - 1) * 0.5],
  u_offsetPx: [Number(o.x), Number(o.y)],
  u_cosA: Math.cos(Number(o.rotation)),
  u_sinA: Math.sin(Number(o.rotation)),
  u_invZoom: 1 / Math.max(0.75, Number(o.zoom)),
  u_paletteLevels: 256,
}));

export function cameraShakePass(req: WorkerFilterRequest, index: number, o: FilterOptionValues) {
  const { width, height, frameIndex } = req;
  const { rig, commit } = cameraRig(width, height, o, req.chain[index].place ?? index, frameIndex);
  const passes = shake(rig, width, height, frameIndex);
  return passes ? afterDraw({ index, passes }, commit) : null;
}

function luminanceWarp(source: string, uniforms: Program["uniforms"]) {
  return material({
    source,
    smooth: true,
    uniforms,
    field: { source: BLUR_H_LUM_FS, scale: 1, vertical: BLUR_V_FS },
    slots: [...uniformSlots(source), ...uniformSlots(BLUR_H_LUM_FS)],
  });
}

export const blurredDisplace = luminanceWarp(DISPLACE_FS, (o) => ({
  u_useBlurred: 1,
  u_radius: Math.max(1, Math.min(50, Math.round(Number(o.blurRadius)))),
  u_direction: DISPLACE_DIR_ID[String(o.direction)],
  u_strength: Number(o.strength),
  u_levels: 256,
}));

// Bind the seed threshold first so these effects share a compiled jump
// flood. Melt thresholds a separate animated silhouette before flooding.
function distanceField(
  source: string,
  smooth: boolean,
  uniforms: Program["uniforms"],
  mask?: string,
) {
  const all = uniformSlots((mask ?? SEED_FS) + source);
  const slots = all.filter((s, i) => all.findIndex((t) => t.id === s.id) === i);
  return material({ source, smooth, uniforms, slots, distance: mask ?? true });
}

export const warpMaterials = {
  "SDF Stylize": distanceField(STYLIZE_FS, false, (o) => ({
    u_threshold: Number(o.threshold),
    u_mode: STYLE_MODES[String(o.mode)] ?? 0,
    u_spacing: Number(o.spacing),
    u_thickness: Number(o.thickness),
    u_lineColor: rgb(o.lineColor),
    u_fillColor: rgb(o.fillColor),
    u_levels: 256,
  })),
  "SDF Boolean Sculpt": distanceField(SCULPT_FS, false, (o) => ({
    u_threshold: Number(o.threshold),
    u_operation: OPERATION_ID[String(o.operation)] ?? 0,
    u_shape: SHAPE_ID[String(o.shape)] ?? 0,
    u_center: [Number(o.centerX), 1 - Number(o.centerY)],
    u_size: Number(o.size),
    u_aspect: Number(o.aspect),
    u_angle: (Number(o.angle) * Math.PI) / 180,
    u_rounding: Number(o.rounding),
    u_smoothness: Number(o.smoothness),
    u_edgeWidth: Number(o.edgeWidth),
    u_sourceMix: Number(o.sourceMix),
    u_insideColor: rgb(o.insideColor),
    u_edgeColor: rgb(o.edgeColor),
    u_outsideColor: rgb(o.outsideColor),
  })),
  "SDF Flow Warp": distanceField(FLOW_FS, true, (o, frame) => ({
    u_threshold: Number(o.threshold),
    u_mode: FLOW_MODES[String(o.mode)] ?? 0,
    u_strength: Number(o.strength),
    u_frequency: Number(o.frequency),
    u_edgeRange: Number(o.edgeRange),
    u_twist: Number(o.twist),
    u_phase: frame * Number(o.animateSpeed) * 0.055,
  })),
  "SDF Medial Axis": distanceField(AXIS_FS, false, (o) => ({
    u_threshold: Number(o.threshold),
    u_minRadius: Number(o.minRadius),
    u_probeRadius: Number(o.probeRadius),
    u_sensitivity: Number(o.sensitivity),
    u_glow: Number(o.glow),
    u_sourceMix: Number(o.sourceMix),
    u_axisColor: rgb(o.axisColor),
    u_backgroundColor: rgb(o.backgroundColor),
  })),
  "SDF Melt": distanceField(
    MELT_FS,
    true,
    (o, frame) => ({
      u_threshold: Number(o.threshold),
      u_noiseScale: Number(o.noiseScale),
      u_melt: Number(o.melt),
      u_time: frame * Number(o.animateSpeed) * 0.035,
      u_inflate: Number(o.inflate),
      u_bevel: Number(o.bevel),
      u_metallic: Number(o.metallic),
      u_background: rgb(o.background),
    }),
    SHAPE_FS,
  ),
  Liquify: luminanceWarp(LIQUIFY_FS, (o) => {
    const rad = (Number(o.direction) * Math.PI) / 180;
    return {
      u_radius: Math.max(1, Math.min(20, Math.round(Number(o.smoothness)))),
      u_strength: Number(o.strength),
      u_cosD: Math.cos(rad),
      u_sinD: Math.sin(rad),
      u_levels: 256,
    };
  }),
  Smudge: warp(SMUDGE_FS, false, (o) => {
    const rad = (Number(o.direction) * Math.PI) / 180;
    return {
      u_dx: Math.cos(rad),
      u_dy: Math.sin(rad),
      u_strength: Math.max(1, Math.min(30, Math.round(Number(o.strength)))),
    };
  }),
  "Lens Flare": warp(FLARE_FS, false, (o, _, w, h) => ({
    u_centre: [w * Number(o.positionX), h * Number(o.positionY)],
    u_imageCentre: [w / 2, h / 2],
    u_flareColor: rgb(o.flareColor),
    u_intensity: Number(o.intensity),
    u_ghosts: Number(o.ghosts) | 0,
    u_bloomRadius: Number(o.bloomRadius),
    u_ghostSpread: Number(o.ghostSpread),
    u_streakStrength: Number(o.streakStrength),
    u_chromaticSpread: Number(o.chromaticSpread),
  })),
  "Refractive Glass": warp(GLASS_FS, true, (o) => ({
    u_refraction: Number(o.refraction),
    u_relief: Number(o.relief),
    u_roughness: Number(o.roughness),
    u_dispersion: Number(o.dispersion),
    u_highlight: Number(o.highlight),
    u_surface: surfaceId[String(o.surface)] ?? 0,
  })),
  Turbulence: warp(TURB_FS, true, (o) => ({
    u_scale: Number(o.scale),
    u_strength: Number(o.strength),
    u_octaves: Math.max(1, Math.min(6, Math.round(Number(o.octaves)))),
    u_seed: Math.abs(Number(o.seed) | 0) >>> 0,
    u_levels: 256,
  })),
  "Atmospheric Haze": warp(HAZE_FS, false, (options) => {
    const o = hazeSettings(options);
    return {
      u_strength: o.strength,
      u_horizon: o.horizon,
      u_softness: o.softness,
      u_highlightBloom: o.highlightBloom,
      u_tint: rgb(o.tint),
      u_depthMode: o.depthModeInt,
    };
  }),
  "Anamorphic Cylinder": warp(ANAMORPH_FS, true, (o) => ({
    u_cylR: Number(o.cylinderRadius),
    u_maxR: Math.max(Number(o.maxRadius), Number(o.cylinderRadius) + 10),
    u_twist: (Number(o.twist) * Math.PI) / 180,
    u_levels: 256,
  })),
  "Isometric Extrude": warp(IE_FS, false, (o) => ({
    u_depth: Math.min(24, Math.max(0, Number(o.depth))),
    u_step: directionVector(String(o.direction)),
    u_threshold: Number(o.threshold),
    u_shadowColor: rgb(o.shadowColor, 255),
    u_shadeFalloff: Number(o.shadeFalloff),
  })),
};
