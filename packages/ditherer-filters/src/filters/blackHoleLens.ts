import { COLOR, PALETTE, RANGE } from "../constants/controlTypes";
import { defineFilter } from "./types";
import { nearest } from "../palettes/index";
import { fragmentFilter } from "../utils/fragmentFilter";

const FS = `#version 300 es
precision highp float;
in vec2 v_uv; out vec4 fragColor;
uniform sampler2D u_source; uniform vec2 u_res; uniform vec2 u_center;
uniform float u_mass; uniform float u_horizon; uniform float u_discRadius;
uniform float u_discWidth; uniform float u_spin; uniform float u_exposure; uniform float u_time;
uniform vec3 u_discTint;
/**
 * How much more light bends near the hole than far from it, where only mass over distance counts.
 * A fit to the exact angle for a hole that does not spin, within 2%. x is the edge of the shadow
 * over the distance. At 1 the light circles the hole and the angle has no end.
 */
float strongBend(float x) {
  x = min(x, 0.9995);
  return (-log(1.0 - x) - x * (0.2302 + x * (0.0637 + x * 0.1063))) / (0.7698 * x);
}
/** Streaks of the disc, wound up for the time sheared and turned as a whole for the rest. */
vec3 streaks(vec2 p, float b, float sheared) {
  float turns = atan(p.y, p.x) / 6.283185 + u_spin * (u_time + sheared * (pow(u_discRadius / b, 1.5) - 1.0));
  return textureLod(u_source, vec2(abs(fract(turns) * 2.0 - 1.0), fract(b * 3.0)), 0.0).rgb;
}
void main() {
  vec2 aspect = vec2(u_res.x / max(u_res.y, 1.0), 1.0);
  vec2 p = (v_uv - u_center) * aspect;
  // Light that passes at distance b is bent by an angle that goes with 1 / b. What
  // lies straight behind the hole becomes a ring, at a radius of sqrt(bend).
  float b = max(length(p), 0.0001);
  float bend = u_mass * 0.03;
  vec2 source = p * (1.0 - bend / (b * b) * strongBend(u_horizon / b));
  vec2 lensedUv = abs(mod(u_center + source / aspect + 1.0, 2.0) - 1.0);
  vec4 background = texture(u_source, lensedUv);

  float ring = abs(b - u_discRadius);
  float glow = max(0.0, 1.0 - ring / max(u_discWidth, 0.001));
  // Matter near the hole goes round faster, which winds the disc up into streaks. Two copies
  // take turns to start again while hidden, or it would be wound up into noise in the end.
  float first = (fract(u_time / 4.0 + 0.5) - 0.5) * 4.0;
  float second = (fract(u_time / 4.0) - 0.5) * 4.0;
  vec3 disc = mix(streaks(p, b, first), streaks(p, b, second), abs(first) / 2.0);
  disc *= (u_discTint / 255.0) * glow * 2.4;
  float doppler = max(0.0, 0.65 + 0.7 * p.x / b * u_spin);
  float eventMask = 1.0 - smoothstep(u_horizon * 0.92, u_horizon * 1.08, b);
  float photonRing = exp(-abs(b - u_horizon * 1.15) * 90.0) * u_mass;
  vec3 rgb = background.rgb + disc * doppler + (u_discTint / 255.0) * photonRing;
  rgb *= 1.0 - eventMask;
  rgb = vec3(1.0) - exp(-rgb * u_exposure);
  float cover = max(eventMask, max(glow, min(photonRing, 1.0)));
  fragColor = vec4(clamp(rgb, 0.0, 1.0), max(background.a, cover));
}`;
export const optionTypes = {
  centerX: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.5,
    desc: "Horizontal gravity-well position",
  },
  centerY: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.5,
    desc: "Vertical gravity-well position",
  },
  mass: {
    type: RANGE,
    range: [0.1, 3],
    step: 0.05,
    default: 1.1,
    desc: "Strength of gravitational ray bending",
  },
  horizon: {
    type: RANGE,
    label: "Shadow size",
    range: [0.02, 0.3],
    step: 0.01,
    default: 0.105,
    desc: "Radius of the black shadow, where light circles the hole",
  },
  discRadius: {
    type: RANGE,
    range: [0.08, 0.7],
    step: 0.01,
    default: 0.28,
    desc: "Accretion-disc radius",
  },
  discWidth: {
    type: RANGE,
    range: [0.01, 0.2],
    step: 0.005,
    default: 0.055,
    desc: "Accretion-disc thickness",
  },
  spin: {
    type: RANGE,
    rate: true,
    range: [-3, 3],
    step: 0.05,
    default: 0.8,
    desc: "Disc rotation and Doppler asymmetry",
  },
  exposure: {
    type: RANGE,
    range: [0.25, 3],
    step: 0.05,
    default: 1.2,
    desc: "Tone-mapped lens and disc exposure",
  },
  discTint: { type: COLOR, default: [255, 142, 72], desc: "Accretion and photon-ring color" },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette quantization" },
};
export const defaults = {
  centerX: optionTypes.centerX.default,
  centerY: optionTypes.centerY.default,
  mass: optionTypes.mass.default,
  horizon: optionTypes.horizon.default,
  discRadius: optionTypes.discRadius.default,
  discWidth: optionTypes.discWidth.default,
  spin: optionTypes.spin.default,
  exposure: optionTypes.exposure.default,
  discTint: optionTypes.discTint.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};
const blackHoleLens = fragmentFilter({
  name: "Black Hole Lens",
  key: "blackHoleLens",
  source: FS,
  defaults,
  smooth: true,
  uniforms: (options, frame) => ({
    u_center: [options.centerX, 1 - options.centerY],
    u_mass: options.mass,
    u_horizon: options.horizon,
    u_discRadius: options.discRadius,
    u_discWidth: options.discWidth,
    u_spin: options.spin,
    u_exposure: options.exposure,
    u_time: frame * 0.012,
    u_discTint: [options.discTint[0], options.discTint[1], options.discTint[2]],
  }),
  details: (options) => `mass=${options.mass}`,
});

export default defineFilter({
  name: "Black Hole Lens",
  func: blackHoleLens,
  optionTypes,
  options: defaults,
  defaults,
  description: "Bend source-image rays around an event horizon and glowing accretion disc",
  temporal: true,
  autoAnimate: true,
  autoAnimateFps: 30,
  requiresGL: true,
});
