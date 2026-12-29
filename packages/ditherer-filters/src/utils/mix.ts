import type { FilterCanvas } from "../filters/types";
import {
  drawPass,
  ensureTexture,
  getGLCtx,
  getQuadVAO,
  linkProgram,
  readoutToCanvas,
  resizeGLCanvas,
  uploadSourceTexture,
  type Program,
} from "../gl/index";
import { srgbToLinearF, linearFloatToSrgb, releasePooledCanvas, takePooledCanvas } from "./index";

export const MASK_KINDS = ["dark", "light", "color"] as const;
export type MaskKind = (typeof MASK_KINDS)[number];

/** Where a filter applies, by what the picture looks like before it. Shares go from 0 to 1. */
export interface FilterMask {
  by: MaskKind;
  /** The brightest that is dark, the darkest that is light, or how far a color may be off. */
  at: number;
  /** How gradually it ends there. */
  soft: number;
  /** For `color`, as red, green and blue up to 255. */
  color?: number[];
  /** For `color`: everything else instead. */
  invert?: boolean;
}

/** How much of a filter shows over the picture before it. */
export interface FilterMix {
  /** From 0, which hides it, to 1. */
  strength: number;
  mask?: FilterMask;
  /** Interpolate premultiplied linear RGB. Mask thresholds stay in sRGB. */
  linearLight?: boolean;
}

const share = (value: unknown, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : fallback;

const validMask = (value: unknown): FilterMask | undefined => {
  if (typeof value !== "object" || value === null) return undefined;
  const mask = value as Partial<FilterMask>;
  if (!mask.by || !MASK_KINDS.includes(mask.by)) return undefined;
  const common = { by: mask.by, at: share(mask.at, 0.5), soft: share(mask.soft, 0.1) };
  if (mask.by !== "color") return common;
  const channels = Array.isArray(mask.color) ? mask.color : [];
  return {
    ...common,
    color: [0, 1, 2].map((index) => Math.round(share(Number(channels[index]) / 255, 0) * 255)),
    ...(mask.invert === true ? { invert: true } : {}),
  };
};

/** Null for one that changes nothing, or that cannot be read. */
export const validMix = (value: unknown): FilterMix | null => {
  if (typeof value !== "object" || value === null) return null;
  const strength = share((value as Partial<FilterMix>).strength, 1);
  const mask = validMask((value as Partial<FilterMix>).mask);
  const linearLight = (value as Partial<FilterMix>).linearLight === true;
  if (strength === 1 && !mask && !linearLight) return null;
  return { strength, ...(mask && { mask }), ...(linearLight && { linearLight }) };
};

const context2d = (canvas: FilterCanvas) =>
  canvas.getContext("2d", { willReadFrequently: true }) as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null;

/** The smallest soft edge, so that a hard one does not divide by zero. */
const HARD = 0.001;
const LUMA = [0.2126, 0.7152, 0.0722] as const;

/** How much of a filter shows on a pixel. The shader below does the same. */
export const maskAt = (mask: FilterMask, r: number, g: number, b: number): number => {
  let over: number;
  if (mask.by === "color") {
    const [red, green, blue] = mask.color ?? [0, 0, 0];
    over = Math.hypot(r - red, g - green, b - blue) / (255 * Math.sqrt(3)) - mask.at;
  } else {
    const luma = (r * LUMA[0] + g * LUMA[1] + b * LUMA[2]) / 255;
    over = mask.by === "dark" ? luma - mask.at : mask.at - luma;
  }
  const inside = 1 - Math.min(1, Math.max(0, over / Math.max(HARD, mask.soft)));
  return mask.invert ? 1 - inside : inside;
};

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_before;
uniform sampler2D u_after;
uniform float u_strength;
uniform int u_by;
uniform float u_at;
uniform float u_soft;
uniform vec3 u_color;
uniform bool u_invert;
uniform bool u_linear;
vec3 decodeRGB(vec3 c){
 return mix(c/12.92,pow((c+0.055)/1.055,vec3(2.4)),step(0.04045,c));
}
vec3 encodeRGB(vec3 c){
 return mix(c*12.92,1.055*pow(c,vec3(1.0/2.4))-0.055,step(0.0031308,c));
}
void main() {
  vec4 before = texture(u_before, v_uv);
  vec4 after = texture(u_after, v_uv);
  float over;
  if (u_by == 2) {
    over = distance(before.rgb, u_color) / sqrt(3.0) - u_at;
  } else {
    float luma = dot(before.rgb, vec3(${LUMA.join(", ")}));
    over = u_by == 0 ? luma - u_at : u_at - luma;
  }
  float inside = 1.0 - clamp(over / max(${HARD}, u_soft), 0.0, 1.0);
  float amount = u_strength * (u_invert ? 1.0 - inside : inside);
  if(u_linear){before.rgb=decodeRGB(before.rgb);after.rgb=decodeRGB(after.rgb);}
  float alpha = mix(before.a, after.a, amount);
  vec3 color = mix(before.rgb * before.a, after.rgb * after.a, amount);
  color = alpha > 0.0 ? color / alpha : vec3(0.0);
  fragColor = vec4(u_linear?encodeRGB(color):color,alpha);
}`;

let program: Program | null = null;

const maskOnGL = (
  before: FilterCanvas,
  after: FilterCanvas,
  { strength, mask, linearLight }: FilterMix,
): FilterCanvas | null => {
  const context = getGLCtx();
  if (!context) return null;
  const { gl, canvas } = context;
  const { width, height } = after;
  program ??= linkProgram(gl, FRAGMENT, [
    "u_before",
    "u_after",
    "u_strength",
    "u_by",
    "u_at",
    "u_soft",
    "u_color",
    "u_invert",
    "u_linear",
  ]);
  const { uniforms } = program;
  const beforeTexture = ensureTexture(gl, "mix:before", width, height);
  uploadSourceTexture(gl, beforeTexture, before);
  const afterTexture = ensureTexture(gl, "mix:after", width, height);
  uploadSourceTexture(gl, afterTexture, after);
  resizeGLCanvas(canvas, width, height);
  drawPass(
    gl,
    null,
    width,
    height,
    program,
    () => {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, afterTexture.tex);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, beforeTexture.tex);
      gl.uniform1i(uniforms.u_before, 0);
      gl.uniform1i(uniforms.u_after, 1);
      gl.uniform1f(uniforms.u_strength, strength);
      gl.uniform1i(uniforms.u_linear, linearLight ? 1 : 0);
      gl.uniform1i(uniforms.u_by, mask ? MASK_KINDS.indexOf(mask.by) : 0);
      gl.uniform1f(uniforms.u_at, mask?.at ?? 1);
      gl.uniform1f(uniforms.u_soft, mask?.soft ?? 0);
      const [r, g, b] = mask?.color ?? [0, 0, 0];
      gl.uniform3f(uniforms.u_color, r / 255, g / 255, b / 255);
      gl.uniform1i(uniforms.u_invert, mask?.invert ? 1 : 0);
    },
    getQuadVAO(gl),
  );
  return readoutToCanvas(canvas, width, height);
};

export const maskPixels = (
  before: Uint8ClampedArray,
  after: Uint8ClampedArray,
  strength: number,
  mask: FilterMask | undefined,
  linearLight = false,
) => {
  for (let i = 0; i < after.length; i += 4) {
    const amount = strength * (mask ? maskAt(mask, before[i], before[i + 1], before[i + 2]) : 1);
    const kept = (1 - amount) * before[i + 3];
    const added = amount * after[i + 3];
    const alpha = kept + added;
    for (let channel = i; channel < i + 3; channel += 1)
      after[channel] =
        alpha <= 0
          ? 0
          : linearLight
            ? linearFloatToSrgb(
                (srgbToLinearF(before[channel]) * kept + srgbToLinearF(after[channel]) * added) /
                  alpha,
              )
            : (before[channel] * kept + after[channel] * added) / alpha;
    after[i + 3] = alpha;
  }
};

/**
 * Lays what a filter drew over the picture it started from. Gives `after` itself where all of
 * it shows, and a canvas of its own otherwise.
 */
export const mixWithInput = (
  before: FilterCanvas,
  after: FilterCanvas,
  mix: FilterMix | null,
  useGL = true,
): FilterCanvas => {
  if (!mix || after === before || (mix.strength === 1 && !mix.mask)) return after;
  const { width, height } = after;
  const mixed = takePooledCanvas(width, height) as FilterCanvas;
  const context = context2d(mixed);
  if (!context) throw new Error("Failed to mix a filter with its input");
  if (!mix.mask && !mix.linearLight) {
    // Adding up the two shares is right for transparent pictures too.
    context.globalAlpha = 1 - mix.strength;
    context.drawImage(before as CanvasImageSource, 0, 0, width, height);
    context.globalCompositeOperation = "lighter";
    context.globalAlpha = mix.strength;
    context.drawImage(after as CanvasImageSource, 0, 0);
    context.globalCompositeOperation = "source-over";
    context.globalAlpha = 1;
    return mixed;
  }
  // Some filters change the size.
  context.drawImage(before as CanvasImageSource, 0, 0, width, height);
  const drawn = useGL ? maskOnGL(mixed, after, mix) : null;
  if (drawn) {
    context.clearRect(0, 0, width, height);
    context.drawImage(drawn as CanvasImageSource, 0, 0);
    releasePooledCanvas(drawn);
    return mixed;
  }
  const source = context2d(after);
  if (!source) throw new Error("Failed to mix a filter with its input");
  const pixels = source.getImageData(0, 0, width, height);
  maskPixels(
    context.getImageData(0, 0, width, height).data,
    pixels.data,
    mix.strength,
    mix.mask,
    mix.linearLight,
  );
  context.putImageData(pixels, 0, 0);
  return mixed;
};
