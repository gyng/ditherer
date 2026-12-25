import { COLOR, PALETTE, RANGE } from "../constants/controlTypes";
import { defineFilter } from "./types";
import { nearest } from "../palettes/index";
import { applyPalettePassToCanvas, paletteIsIdentity } from "../palettes/backend";
import { logFilterBackend } from "../utils/index";
import { renderGLSinglePass } from "../utils/glSinglePass";

const FS = `#version 300 es
precision highp float;
in vec2 v_uv; out vec4 fragColor;
uniform sampler2D u_source; uniform vec2 u_res; uniform vec2 u_center;
uniform float u_mass; uniform float u_horizon; uniform float u_discRadius;
uniform float u_discWidth; uniform float u_spin; uniform float u_exposure; uniform float u_time;
uniform vec3 u_discTint;
void main() {
  vec2 aspect = vec2(u_res.x / max(u_res.y, 1.0), 1.0);
  vec2 p = (v_uv - u_center) * aspect;
  // Light that passes at distance b is bent by an angle that goes with 1 / b. What
  // lies straight behind the hole becomes a ring, at a radius of sqrt(bend).
  float b = max(length(p), 0.0001);
  float bend = u_mass * 0.03;
  vec2 source = p * (1.0 - bend / (b * b));
  vec2 lensedUv = abs(mod(u_center + source / aspect + 1.0, 2.0) - 1.0);
  vec3 background = texture(u_source, lensedUv).rgb;

  float ring = abs(b - u_discRadius);
  float glow = max(0.0, 1.0 - ring / max(u_discWidth, 0.001));
  // Matter near the hole goes round faster, which winds the disc up into streaks.
  float turn = atan(p.y, p.x) / 6.283185 + u_time * u_spin * pow(u_discRadius / b, 1.5);
  vec3 disc = textureLod(u_source, vec2(abs(fract(turn) * 2.0 - 1.0), fract(b * 3.0)), 0.0).rgb;
  disc *= (u_discTint / 255.0) * glow * 2.4;
  float doppler = max(0.0, 0.65 + 0.7 * p.x / b * u_spin);
  float eventMask = 1.0 - smoothstep(u_horizon * 0.92, u_horizon * 1.08, b);
  float photonRing = exp(-abs(b - u_horizon * 1.15) * 90.0) * u_mass;
  vec3 rgb = background + disc * doppler + (u_discTint / 255.0) * photonRing;
  rgb *= 1.0 - eventMask;
  rgb = vec3(1.0) - exp(-rgb * u_exposure);
  fragColor = vec4(clamp(rgb, 0.0, 1.0), 1.0);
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
    range: [0.02, 0.3],
    step: 0.01,
    default: 0.105,
    desc: "Event-horizon radius",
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
const blackHoleLens = (input: HTMLCanvasElement | OffscreenCanvas, options = defaults) => {
  const runtime = options as typeof defaults & { _frameIndex?: number };
  const W = input.width,
    H = input.height;
  const rendered = renderGLSinglePass({
    source: input,
    width: W,
    height: H,
    key: "blackHoleLens",
    fragmentShader: FS,
    smooth: true,
    uniformNames: [
      "u_center",
      "u_mass",
      "u_horizon",
      "u_discRadius",
      "u_discWidth",
      "u_spin",
      "u_exposure",
      "u_time",
      "u_discTint",
    ],
    setUniforms: (gl, u) => {
      gl.uniform2f(u.u_center, options.centerX, 1 - options.centerY);
      gl.uniform1f(u.u_mass, options.mass);
      gl.uniform1f(u.u_horizon, options.horizon);
      gl.uniform1f(u.u_discRadius, options.discRadius);
      gl.uniform1f(u.u_discWidth, options.discWidth);
      gl.uniform1f(u.u_spin, options.spin);
      gl.uniform1f(u.u_exposure, options.exposure);
      gl.uniform1f(u.u_time, (runtime._frameIndex ?? 0) * 0.012);
      gl.uniform3f(u.u_discTint, options.discTint[0], options.discTint[1], options.discTint[2]);
    },
  });
  if (!rendered) return input;
  const identity = paletteIsIdentity(options.palette);
  logFilterBackend(
    "Black Hole Lens",
    "WebGL2",
    `mass=${options.mass}${identity ? "" : "+palettePass"}`,
  );
  return identity
    ? rendered
    : (applyPalettePassToCanvas(rendered, W, H, options.palette) ?? rendered);
};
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
