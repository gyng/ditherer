import { ACTION, ENUM, PALETTE, RANGE } from "../constants/controlTypes";
import { defineFilter, type FilterCanvas, type FilterOptionValues } from "./types";
import { nearest } from "../palettes/index";
import { logFilterBackend, logFilterWasmStatus } from "../utils/index";
import {
  applyPalettePassToCanvas,
  paletteIsIdentity,
  PALETTE_NEAREST_GLSL,
} from "../palettes/backend";
import {
  drawPass,
  ensureTexture,
  getGLCtx,
  getQuadVAO,
  glUnavailableStub,
  linkProgram,
  readoutToCanvas,
  resizeGLCanvas,
  uploadSourceTexture,
  type Program,
} from "../gl/index";
import { MOTION_SOURCE } from "../utils/motionVectors";
import { estimateMotionField } from "../utils/motionField";
import { chainSlot } from "../utils/simulation";

const TRIGGER = {
  MANUAL: "MANUAL",
  MOTION: "MOTION",
  FLOW: "FLOW",
  SCENE_CUT: "SCENE_CUT",
  LUMA_SPIKE: "LUMA_SPIKE",
};

type Burst = {
  mode: string;
  entry: string | undefined;
  width: number;
  height: number;
  start: number;
  end: number;
  cooldownUntil: number;
  lastFrame: number;
};
const bursts = new Map<number, Burst>();
const legacyRequests = new Map<number, string>();
const needsInput = (mode: unknown) => mode === TRIGGER.MOTION || mode === TRIGGER.FLOW;
const burstDuration = (duration?: number) => Math.max(6, Math.round(duration || 45));

type CrtDegaussPalette = {
  options?: FilterOptionValues;
} & Record<string, unknown>;

type CrtDegaussOptions = FilterOptionValues & {
  intensity?: number;
  warp?: number;
  misconvergence?: number;
  hueShimmer?: number;
  flash?: number;
  triggerMode?: string;
  triggerThreshold?: number;
  cooldownFrames?: number;
  duration?: number;
  palette?: CrtDegaussPalette;
  _frameIndex?: number;
  _chainEntryId?: string;
  _crtBurstFrame?: number;
  _inputPixels?: Uint8ClampedArray | null;
  _isAnimating?: boolean;
  _prevInput?: Uint8ClampedArray | null;
  _ema?: Float32Array | null;
  _wasmAcceleration?: boolean;
  _webglAcceleration?: boolean;
};

const sampleTemporalEnergy = (
  current: Uint8ClampedArray,
  reference: Uint8ClampedArray | Float32Array | null,
  mode: string,
) => {
  if (!reference || reference.length !== current.length) return 0;
  const maxSamples = 2048;
  const pixelCount = Math.max(1, current.length / 4);
  const pixelStride = Math.max(1, Math.floor(pixelCount / maxSamples));
  let total = 0;
  let samples = 0;
  for (let pixelIndex = 0; pixelIndex < pixelCount; pixelIndex += pixelStride) {
    const i = pixelIndex * 4;
    if (mode === TRIGGER.LUMA_SPIKE || mode === TRIGGER.SCENE_CUT) {
      const currentLuma = current[i] * 0.2126 + current[i + 1] * 0.7152 + current[i + 2] * 0.0722;
      const referenceLuma =
        reference[i] * 0.2126 + reference[i + 1] * 0.7152 + reference[i + 2] * 0.0722;
      // A cut changes pixels anywhere. A spike makes the whole picture brighter.
      const change = (currentLuma - referenceLuma) / 255;
      total += mode === TRIGGER.SCENE_CUT ? Math.abs(change) : change;
    } else {
      total +=
        (Math.abs(current[i] - reference[i]) +
          Math.abs(current[i + 1] - reference[i + 1]) +
          Math.abs(current[i + 2] - reference[i + 2])) /
        (255 * 3);
    }
    samples += 1;
  }
  return samples > 0 ? total / samples : 0;
};

const sampleFlowEnergy = (
  current: Uint8ClampedArray,
  previous: Uint8ClampedArray | null,
  width: number,
  height: number,
  useGL: boolean,
) => {
  if (!previous || previous.length !== current.length) return 0;
  const cellSize = Math.max(6, Math.min(20, Math.round(Math.min(width, height) / 18) || 6));
  const searchRadius = Math.max(2, Math.min(8, Math.round(cellSize * 0.45)));
  const { vectors } = estimateMotionField(
    {
      current,
      previous,
      width,
      height,
      cellSize,
      stride: cellSize * 2,
      searchRadius,
      mode: MOTION_SOURCE.LUMA,
    },
    18,
    useGL,
  );
  const total = vectors.reduce(
    (sum, { motionStrength, confidence }) => sum + motionStrength * (0.35 + confidence * 0.65),
    0,
  );
  return vectors.length > 0 ? total / vectors.length : 0;
};

export const optionTypes = {
  intensity: {
    type: RANGE,
    range: [0.25, 2.5],
    step: 0.05,
    default: 1,
    desc: "Overall strength of the degauss pulse envelope",
  },
  warp: {
    type: RANGE,
    range: [0, 2],
    step: 0.05,
    default: 1,
    desc: "Raster bending and ring-wave distortion amount",
  },
  misconvergence: {
    type: RANGE,
    range: [0, 2],
    step: 0.05,
    default: 1,
    desc: "RGB channel separation during the magnetic wobble",
  },
  hueShimmer: {
    type: RANGE,
    range: [0, 2],
    step: 0.05,
    default: 1,
    desc: "Rainbow phosphor mislanding from the changing field",
  },
  flash: {
    type: RANGE,
    range: [0, 2],
    step: 0.05,
    default: 0.9,
    desc: "Brightness pulse riding on top of the degauss sweep",
  },
  triggerMode: {
    type: ENUM,
    options: [
      { name: "Manual", value: TRIGGER.MANUAL, desc: "Only when you press the button." },
      {
        name: "Motion threshold",
        value: TRIGGER.MOTION,
        desc: "When enough changes between frames.",
      },
      { name: "Flow", value: TRIGGER.FLOW, desc: "When things move across the picture." },
      {
        name: "Scene cut",
        value: TRIGGER.SCENE_CUT,
        desc: "When the picture differs from the last second.",
      },
      {
        name: "Luma spike",
        value: TRIGGER.LUMA_SPIKE,
        desc: "When the picture suddenly gets brighter.",
      },
    ],
    default: TRIGGER.MANUAL,
    desc: "Choose whether the pulse is manual or auto-triggers from source motion and luminance changes",
  },
  triggerThreshold: {
    type: RANGE,
    range: [0.01, 1],
    step: 0.01,
    default: 0.18,
    desc: "Minimum sampled source energy required to fire an automatic degauss pulse",
  },
  cooldownFrames: {
    type: RANGE,
    range: [0, 180],
    step: 1,
    default: 36,
    desc: "Minimum wait after a pulse before auto-triggering again",
  },
  duration: {
    type: RANGE,
    range: [12, 90],
    step: 1,
    default: 45,
    desc: "Length of the degauss decay in rendered frames",
  },
  degauss: {
    type: ACTION,
    label: "Degauss",
    desc: "Trigger one bounded magnetic degauss pulse",
    action: (actions: any, inputCanvas: any, _filterFunc: any, options: CrtDegaussOptions = {}) => {
      const frames = burstDuration(options.duration);
      if (actions.triggerCrtDegauss) {
        actions.triggerCrtDegauss(inputCanvas, frames);
        return;
      }
      // Older hosts call the filter directly in the same JS context.
      legacyRequests.set(chainSlot(options), options.triggerMode ?? TRIGGER.MANUAL);
      actions.triggerBurst(inputCanvas, frames, 20);
    },
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette quantization" },
};

export const defaults = {
  intensity: optionTypes.intensity.default,
  warp: optionTypes.warp.default,
  misconvergence: optionTypes.misconvergence.default,
  hueShimmer: optionTypes.hueShimmer.default,
  flash: optionTypes.flash.default,
  triggerMode: optionTypes.triggerMode.default,
  triggerThreshold: optionTypes.triggerThreshold.default,
  cooldownFrames: optionTypes.cooldownFrames.default,
  duration: optionTypes.duration.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

export const CRT_DEGAUSS_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_source;
uniform vec2  u_resolution;
uniform float u_age;
uniform float u_envelope;
uniform float u_decay;
uniform float u_warp;
uniform float u_misconvergence;
uniform float u_hueShimmer;
uniform float u_flashAmount;
uniform vec2  u_baseWobble;
uniform int   u_paletteLevels;

${PALETTE_NEAREST_GLSL}

vec3 readChannel(vec2 px) {
  vec2 snapped = clamp(floor(px) + 0.5, vec2(0.5), u_resolution - vec2(0.5));
  return texture(u_source, snapped / u_resolution).rgb * 255.0;
}

vec3 rotateHue(vec3 c, float angle) {
  float cs = cos(angle);
  float sn = sin(angle);
  float r = c.r * (0.213 + 0.787 * cs - 0.213 * sn)
          + c.g * (0.715 - 0.715 * cs - 0.715 * sn)
          + c.b * (0.072 - 0.072 * cs + 0.928 * sn);
  float g = c.r * (0.213 - 0.213 * cs + 0.143 * sn)
          + c.g * (0.715 + 0.285 * cs + 0.140 * sn)
          + c.b * (0.072 - 0.072 * cs - 0.283 * sn);
  float b = c.r * (0.213 - 0.213 * cs - 0.787 * sn)
          + c.g * (0.715 - 0.715 * cs + 0.715 * sn)
          + c.b * (0.072 + 0.928 * cs + 0.072 * sn);
  return clamp(vec3(r, g, b), 0.0, 255.0);
}

void main() {
  vec2 px = v_uv * u_resolution;
  float x = px.x;
  float y = px.y;
  vec2 center = u_resolution * 0.5;
  float dx = (x - center.x) / max(1.0, center.x);
  float dy = (y - center.y) / max(1.0, center.y);
  float radial = sqrt(dx * dx + dy * dy);

  float ring = sin(radial * 18.0 - u_age * 1.85) * u_envelope * u_warp * min(u_resolution.x, u_resolution.y) * 0.04;
  float sweepX = sin(y / max(1.0, u_resolution.y) * 3.14159265 * (2.8 + u_age * 0.12) + u_age * 1.9)
               * u_envelope * u_warp * u_resolution.x * 0.045;
  float sweepY = sin(x / max(1.0, u_resolution.x) * 3.14159265 * (3.5 + u_age * 0.08) + u_age * 2.7)
               * u_envelope * u_warp * u_resolution.y * 0.024;

  vec2 src = vec2(x + sweepX + dx * ring, y + sweepY + dy * ring * 0.7);
  // Match the JS path: pixels mapping outside the frame collapse to black.
  if (src.x < 0.0 || src.x >= u_resolution.x || src.y < 0.0 || src.y >= u_resolution.y) {
    fragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  float channelOffset = u_misconvergence * u_envelope * (2.0 + radial * 6.0);
  vec2 wob = u_baseWobble * (0.3 + radial * 0.7);

  vec3 r = readChannel(vec2(src.x + dx * channelOffset + wob.x, src.y + dy * channelOffset * 0.35 + wob.y));
  vec3 g = readChannel(vec2(src.x + wob.x * 0.18, src.y + wob.y * 0.22));
  vec3 b = readChannel(vec2(src.x - dx * channelOffset - wob.x * 0.7, src.y - dy * channelOffset * 0.35 - wob.y * 0.7));

  vec3 rgb = vec3(r.r, g.g, b.b);
  float hueAngle = u_hueShimmer * u_envelope * 3.14159265 * 1.35
                 * sin(dx * 2.7 + u_age * 1.25)
                 * cos(dy * 2.1 + u_age * 0.92);
  rgb = rotateHue(rgb, hueAngle);

  float edgeDarken = 1.0 - min(0.22, radial * radial * u_envelope * 0.2);
  vec3 lit = clamp(rgb * u_flashAmount * edgeDarken, 0.0, 255.0);
  if (u_paletteLevels >= 2 && u_paletteLevels < 256) {
    lit = applyNearestLevelsRGB(lit, u_paletteLevels);
  }
  fragColor = vec4(lit / 255.0, 1.0);
}
`;

let _prog: Program | null = null;
const getProg = (gl: WebGL2RenderingContext): Program => {
  if (_prog) return _prog;
  _prog = linkProgram(gl, CRT_DEGAUSS_FS, [
    "u_source",
    "u_resolution",
    "u_age",
    "u_envelope",
    "u_decay",
    "u_warp",
    "u_misconvergence",
    "u_hueShimmer",
    "u_flashAmount",
    "u_baseWobble",
    "u_paletteLevels",
  ] as const);
  return _prog;
};

const activeStamp = (start: number | undefined, frame: number, duration: number): start is number =>
  start !== undefined &&
  Number.isSafeInteger(start) &&
  start >= 0 &&
  frame >= start &&
  frame < start + duration;

function burstAge(input: FilterCanvas, options: CrtDegaussOptions, duration: number) {
  const {
    triggerMode = defaults.triggerMode,
    triggerThreshold = defaults.triggerThreshold,
    cooldownFrames = defaults.cooldownFrames,
    _crtBurstFrame: start,
    _chainEntryId: entry,
  } = options;
  const slot = chainSlot(options);
  const frameIndex = Number(options._frameIndex ?? 0);
  const legacy = legacyRequests.get(slot) === triggerMode;
  legacyRequests.delete(slot);
  const automatic = triggerMode !== TRIGGER.MANUAL;
  // The page sends the same start frame for the whole command. Replaying a
  // frame or switching renderers must neither restart nor consume the pulse.
  const stamped = activeStamp(start, frameIndex, duration);
  if (stamped && !automatic) {
    bursts.delete(slot);
    return frameIndex - start;
  }
  let fire = legacy || stamped;
  if (!options._isAnimating && !fire) {
    bursts.delete(slot);
    return null;
  }

  const { width, height } = input;
  const reference = needsInput(triggerMode) ? options._prevInput : options._ema;
  let burst = bursts.get(slot);
  if (
    burst &&
    (burst.mode !== triggerMode ||
      burst.entry !== entry ||
      frameIndex < burst.lastFrame ||
      width !== burst.width ||
      height !== burst.height ||
      (automatic && !reference))
  ) {
    bursts.delete(slot);
    burst = undefined;
  }

  if (
    !fire &&
    automatic &&
    reference &&
    (!burst || (frameIndex > burst.lastFrame && frameIndex >= burst.cooldownUntil))
  ) {
    const buf =
      options._inputPixels?.length === width * height * 4
        ? options._inputPixels
        : input.getContext("2d")?.getImageData(0, 0, width, height).data;
    if (buf) {
      const energy =
        triggerMode === TRIGGER.FLOW
          ? sampleFlowEnergy(
              buf,
              options._prevInput ?? null,
              width,
              height,
              options._webglAcceleration !== false,
            )
          : sampleTemporalEnergy(buf, reference, triggerMode);
      fire = energy >= triggerThreshold;
    }
  }
  if (fire) {
    // A stamped command takes precedence over automatic detection. Retain
    // only the cooldown that can outlast the command, measured from its start.
    const origin = stamped ? start : frameIndex;
    burst = {
      mode: triggerMode,
      entry,
      width,
      height,
      start: origin,
      end: stamped ? origin : origin + duration,
      cooldownUntil: origin + Math.round(cooldownFrames || 0),
      lastFrame: frameIndex,
    };
    bursts.set(slot, burst);
  }
  if (!burst) return null;
  burst.lastFrame = frameIndex;
  if (frameIndex >= burst.end && frameIndex >= burst.cooldownUntil) bursts.delete(slot);
  if (stamped) return frameIndex - start;
  return frameIndex < burst.end ? frameIndex - burst.start : null;
}

function pulseSettings(
  options: CrtDegaussOptions,
  W: number,
  H: number,
  age: number,
  duration: number,
) {
  const {
    intensity = defaults.intensity,
    warp = defaults.warp,
    misconvergence = defaults.misconvergence,
    hueShimmer = defaults.hueShimmer,
    flash = defaults.flash,
  } = options;
  const decay = 1 - age / Math.max(1, duration - 1);
  const envelope = Math.max(0, decay * decay * intensity);
  const baseWobbleX =
    Math.sin(age * 1.7) * envelope * W * 0.05 + Math.sin(age * 4.1) * envelope * decay * W * 0.025;
  const baseWobbleY =
    Math.cos(age * 2.3) * envelope * H * 0.035 + Math.cos(age * 5.7) * envelope * decay * H * 0.018;
  const flashAmount = 1 + flash * envelope * (0.4 + 0.8 * Math.abs(Math.sin(age * 0.8)));
  return {
    age,
    decay,
    envelope,
    warp,
    misconvergence,
    hueShimmer,
    flashAmount,
    baseWobbleX,
    baseWobbleY,
  };
}

/** A GPU trial must never advance or clear a direct caller's pending trigger. */
export function manualDegaussPulse(
  options: CrtDegaussOptions,
  width: number,
  height: number,
  frame: number,
) {
  const { triggerMode = defaults.triggerMode, _crtBurstFrame: start } = options;
  const duration = burstDuration(options.duration);
  const slot = chainSlot(options);
  if (
    triggerMode !== TRIGGER.MANUAL ||
    !activeStamp(start, frame, duration) ||
    bursts.has(slot) ||
    legacyRequests.has(slot)
  )
    return null;
  return pulseSettings(options, width, height, frame - start, duration);
}

const crtDegauss = (input: any, options: CrtDegaussOptions = defaults) => {
  const { palette = defaults.palette } = options;
  const safeDuration = burstDuration(options.duration);
  const age = burstAge(input, options, safeDuration);
  if (age === null) {
    // Preserve the full-resolution source when this step works at a
    // smaller size. A copy would turn an idle pulse into a resize.
    logFilterWasmStatus("CRT Degauss", false, "idle");
    return input;
  }
  const W = input.width,
    H = input.height;

  // ── GL burst render ──
  const ctx = getGLCtx();
  if (!ctx) return glUnavailableStub(W, H);
  const { gl, canvas } = ctx;

  const {
    decay,
    envelope,
    warp,
    misconvergence,
    hueShimmer,
    flashAmount,
    baseWobbleX,
    baseWobbleY,
  } = pulseSettings(options, W, H, age, safeDuration);

  const pOpts = (palette as { options?: { levels?: number } }).options;
  const isNearestPalette =
    palette === defaults.palette || (palette as { name?: string }).name === "nearest";
  const shaderLevels = isNearestPalette ? (pOpts?.levels ?? 256) : 256;

  const prog = getProg(gl);
  const vao = getQuadVAO(gl);
  resizeGLCanvas(canvas, W, H);

  const sourceTex = ensureTexture(gl, "crtDegauss:source", W, H);
  uploadSourceTexture(gl, sourceTex, input);

  drawPass(
    gl,
    null,
    W,
    H,
    prog,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sourceTex.tex);
      gl.uniform1i(prog.uniforms.u_source, 0);
      gl.uniform2f(prog.uniforms.u_resolution, W, H);
      gl.uniform1f(prog.uniforms.u_age, age);
      gl.uniform1f(prog.uniforms.u_envelope, envelope);
      gl.uniform1f(prog.uniforms.u_decay, decay);
      gl.uniform1f(prog.uniforms.u_warp, warp);
      gl.uniform1f(prog.uniforms.u_misconvergence, misconvergence);
      gl.uniform1f(prog.uniforms.u_hueShimmer, hueShimmer);
      gl.uniform1f(prog.uniforms.u_flashAmount, flashAmount);
      gl.uniform2f(prog.uniforms.u_baseWobble, baseWobbleX, baseWobbleY);
      gl.uniform1i(
        prog.uniforms.u_paletteLevels,
        Math.max(1, Math.min(256, Math.round(shaderLevels))),
      );
    },
    vao,
  );

  const rendered = readoutToCanvas(canvas, W, H);
  if (!rendered) return glUnavailableStub(W, H);

  const skipPostPass = isNearestPalette || paletteIsIdentity(palette);
  const out = skipPostPass
    ? rendered
    : applyPalettePassToCanvas(rendered, W, H, palette, options._wasmAcceleration !== false) ||
      rendered;
  logFilterBackend(
    "CRT Degauss",
    "WebGL2",
    `age=${age}/${safeDuration}${skipPostPass ? "" : "+palettePass"}`,
  );
  return out;
};

export default defineFilter({
  history: { prevInput: true, ema: true },
  historyFor: ({ triggerMode = TRIGGER.MANUAL }) =>
    triggerMode === TRIGGER.MANUAL
      ? {}
      : needsInput(triggerMode)
        ? { prevInput: true }
        : { ema: true },
  name: "CRT Degauss",
  func: crtDegauss,
  options: defaults,
  optionTypes,
  defaults,
  description:
    "A decaying CRT degauss pulse with raster wobble, RGB mislanding, rainbow shimmer, and a bright magnetic flash",
  temporal: true,
  requiresGL: true,
});
