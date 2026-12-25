import { ENUM, PALETTE, RANGE } from "../constants/controlTypes";
import {
  drawPass,
  ensureFloatTexture,
  ensureTexture,
  getGLCtx,
  getQuadVAO,
  linkProgram,
  readoutToCanvas,
  releasePooledTextures,
  resizeGLCanvas,
  uploadSourceTexture,
  type Program,
  type TexEntry,
} from "../gl/index";
import { nearest } from "../palettes/index";
import {
  COLORS_GLSL,
  COLOR_UNIFORMS,
  MAX_COLORS,
  canMatchColors,
  setColorUniforms,
} from "../palettes/paletteGL";
import { uploadRows } from "../gl/motionSearch";
import { createEntryState } from "../utils/entryState";
import { logFilterBackend, reducePaletteToCap, resolvePaletteColorAlgorithm } from "../utils/index";
import { motionFieldTexture } from "../utils/motionField";
import { MOTION_SOURCE } from "../utils/motionVectors";
import { chainSlot } from "../utils/simulation";
import {
  BAYER_4X4,
  BAYER_8X8,
  BLUE_NOISE_64X64,
  HATCH_4X4,
  getOrderedThresholdMapPreview,
} from "./ordered";
import { defineFilter, type FilterCanvas, type FilterOptionValues } from "./types";

const PATTERNS = [BLUE_NOISE_64X64, BAYER_8X8, BAYER_4X4, HATCH_4X4];

export const optionTypes = {
  pattern: {
    type: ENUM,
    options: [
      { name: "Blue noise", value: BLUE_NOISE_64X64, desc: "Even grain with no visible grid." },
      { name: "Bayer 8×8", value: BAYER_8X8, desc: "The classic crosshatch, in fine steps." },
      { name: "Bayer 4×4", value: BAYER_4X4, desc: "A coarser crosshatch." },
      { name: "Hatch 4×4", value: HATCH_4X4, desc: "Diagonal lines." },
    ],
    default: BLUE_NOISE_64X64,
    desc: "The pattern that shades between two colors",
  },
  scale: { type: RANGE, range: [1, 6], step: 1, default: 1, desc: "Size of the dots in pixels" },
  stick: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 1,
    desc: "How closely the pattern moves along with what is in the picture. At 0 it stays fixed to the screen",
  },
  hold: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.35,
    desc: "How much a color has to change before a dot does. More is calmer, and leaves fainter traces behind",
  },
  palette: { type: PALETTE, default: nearest, desc: "The colors to dither with" },
};

export const defaults = {
  pattern: optionTypes.pattern.default,
  scale: optionTypes.scale.default,
  stick: optionTypes.stick.default,
  hold: optionTypes.hold.default,
  palette: { ...optionTypes.palette.default, options: { levels: 2 } },
};

/** Blocks for finding what moved, and how far they are searched for, in pixels. */
const BLOCK = 16;
const REACH = 12;

/**
 * Settles where each block came from. The best match alone is often noise, or one of many in a
 * plain area, so standing still and going along with the blocks around it are worth something.
 */
const SETTLE_FS = `#version 300 es
precision highp float;
precision highp int;
precision highp isampler2D;
uniform isampler2D u_field;
uniform sampler2D u_source;
uniform sampler2D u_previous;
uniform vec2 u_res;
out vec4 fragColor;
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)) * 255.0; }
float miss(ivec2 corner, ivec2 by) {
  ivec2 size = ivec2(u_res);
  float sum = 0.0, count = 0.0;
  for (int y = 1; y < ${BLOCK}; y += 2) for (int x = 1; x < ${BLOCK}; x += 2) {
    ivec2 p = corner + ivec2(x, y);
    if (p.x >= size.x || p.y >= size.y) continue;
    ivec2 q = clamp(p + by, ivec2(0), size - 1);
    sum += abs(lum(texelFetch(u_source, ivec2(p.x, size.y - 1 - p.y), 0).rgb) - lum(texelFetch(u_previous, q, 0).rgb));
    count += 1.0;
  }
  return sum / max(count, 1.0);
}
void main() {
  ivec2 block = ivec2(gl_FragCoord.xy), last = textureSize(u_field, 0) - 1;
  ivec2 around[9];
  for (int i = 0; i < 9; i++)
    around[i] = texelFetch(u_field, clamp(block + ivec2(i % 3, i / 3) - 1, ivec2(0), last), 0).rg;
  ivec2 best = ivec2(0);
  float least = 1e9, error = 0.0;
  for (int i = -1; i < 9; i++) {
    ivec2 by = i < 0 ? ivec2(0) : around[i];
    if (i >= 0 && by == ivec2(0)) continue;
    float apart = 0.0;
    for (int k = 0; k < 9; k++) apart += min(length(vec2(by - around[k])), 2.0) / 18.0;
    float found = miss(block * ${BLOCK}, by);
    float cost = found + 2.0 * apart + (i < 0 ? 0.0 : 1.0);
    if (cost < least) { least = cost; best = by; error = found; }
  }
  fragColor = vec4(vec2(best), error, 1.0);
}`;

/**
 * How far the pattern has been carried in each pixel, in rg. Everything counts from the top
 * left. The offset is taken from where the pixel came from, so it stays with what is there.
 */
const CARRY_FS = `#version 300 es
precision highp float;
uniform sampler2D u_carried;
uniform sampler2D u_settled;
uniform vec2 u_res;
uniform float u_stick;
out vec4 fragColor;
void main() {
  vec2 p = vec2(gl_FragCoord.x, u_res.y - gl_FragCoord.y);
  ivec2 blocks = textureSize(u_settled, 0);
  vec4 found = texelFetch(u_settled, min(ivec2(p) / ${BLOCK}, blocks - 1), 0);
  vec2 from = found.xy;
  // A block without a match is something new, which gets the pattern of the screen and no dots
  // from before.
  bool isNew = found.z > 24.0;
  vec2 q = p + from;
  vec2 offset = isNew ? vec2(0.0) : texelFetch(u_carried, ivec2(clamp(vec2(q.x, u_res.y - q.y), vec2(0.0), u_res - 1.0)), 0).rg + from * u_stick;
  // Large numbers would lose their fractions.
  fragColor = vec4(mod(offset, 64.0 * 60.0), isNew ? vec2(-999.0) : from / 64.0 + 0.5);
}`;

const DITHER_FS = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_source;
uniform sampler2D u_threshold;
uniform sampler2D u_carried;
uniform sampler2D u_last;
uniform vec2 u_res;
uniform float u_scale;
uniform float u_hold;
uniform float u_stick;
uniform int u_levels;
uniform int u_byColor;
uniform int u_linearize;
out vec4 fragColor;
${COLORS_GLSL}
vec3 mixing(vec3 c) { return u_linearize == 1 ? toLight(c) : c; }

/** Leans toward the dot that was here, so that only a real change turns it over. */
float hold;
float lean(float share, bool was, bool known) {
  return known ? share + (was ? 0.5 : -0.5) * hold : share;
}

vec3 byColor(vec3 color, float threshold, vec4 last) {
  int first = nearestColor(color);
  vec3 here = mixing(color), a = mixing(u_colors[first]);
  int second = first;
  float least = dot(here - a, here - a), share = 0.0;
  for (int i = 0; i < ${MAX_COLORS}; i++) {
    if (i >= u_count) break;
    vec3 line = mixing(u_colors[i]) - a;
    float size = dot(line, line);
    if (size < 1e-6) continue;
    float t = clamp(dot(here - a, line) / size, 0.0, 1.0);
    vec3 miss = here - a - line * t;
    float cost = dot(miss, miss) + size * 0.02 * t * (1.0 - t);
    if (cost < least) { least = cost; second = i; share = t; }
  }
  if (second == first) return u_colors[first];
  vec3 luma = vec3(0.2126, 0.7152, 0.0722);
  bool rises = dot(u_colors[second], luma) >= dot(u_colors[first], luma);
  vec3 low = u_colors[rises ? first : second], high = u_colors[rises ? second : first];
  float light = rises ? share : 1.0 - share;
  bool wasLow = distance(last.rgb, low) < 0.01, wasHigh = distance(last.rgb, high) < 0.01;
  // Nearly plain areas stay plain.
  float strength = smoothstep(0.0, 0.12, light) * smoothstep(0.0, 0.12, 1.0 - light);
  light = mix(light, lean(light, wasHigh, last.a > 0.0 && (wasLow || wasHigh)), strength);
  return light > mix(0.999, 0.001, threshold) ? high : low;
}

vec3 byLevel(vec3 color, float threshold, vec4 last) {
  float count = float(max(u_levels - 1, 1));
  vec3 at = (u_linearize == 1 ? toLight(color) : color) * count;
  vec3 low = floor(min(at, count - 1e-4)), light = at - low;
  vec3 shown = last.rgb;
  if (u_linearize == 1) shown = toLight(shown);
  shown = floor(shown * count + 0.5);
  vec3 result;
  for (int i = 0; i < 3; i++) {
    bool wasHigh = shown[i] == low[i] + 1.0, wasLow = shown[i] == low[i];
    float strength = smoothstep(0.0, 0.12, light[i]) * smoothstep(0.0, 0.12, 1.0 - light[i]);
    float s = mix(light[i], lean(light[i], wasHigh, last.a > 0.0 && (wasHigh || wasLow)), strength);
    result[i] = low[i] + (s > mix(0.999, 0.001, threshold) ? 1.0 : 0.0);
  }
  result /= count;
  if (u_linearize == 0) return result;
  return clamp(mix(result * 12.92, 1.055 * pow(max(result, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, result)), 0.0, 1.0);
}

void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  vec4 source = texelFetch(u_source, at, 0);
  vec4 carried = texelFetch(u_carried, at, 0);
  vec2 p = vec2(gl_FragCoord.x, u_res.y - gl_FragCoord.y);
  vec2 from = floor((carried.ba - 0.5) * 64.0 + 0.5);
  // Dots that move away from the pattern would pile up.
  hold = u_hold * (from == vec2(0.0) ? 1.0 : u_stick);
  vec2 q = p + from;
  bool inside = all(greaterThanEqual(q, vec2(0.0))) && all(lessThan(q, u_res));
  vec4 last = inside ? texelFetch(u_last, ivec2(q.x, u_res.y - q.y), 0) : vec4(0.0);
  vec2 cells = vec2(textureSize(u_threshold, 0));
  vec2 cell = mod(floor((p + carried.rg) / u_scale), cells);
  float threshold = texelFetch(u_threshold, ivec2(cell), 0).r;
  vec3 c = u_byColor == 1 ? byColor(source.rgb, threshold, last) : byLevel(source.rgb, threshold, last);
  fragColor = vec4(c, source.a);
}`;

type Programs = { settle: Program; carry: Program; dither: Program };
let programs: Programs | null = null;
const programsOf = (gl: WebGL2RenderingContext) =>
  (programs ??= {
    settle: linkProgram(gl, SETTLE_FS, ["u_field", "u_source", "u_previous", "u_res"]),
    carry: linkProgram(gl, CARRY_FS, ["u_carried", "u_settled", "u_res", "u_stick"]),
    dither: linkProgram(gl, DITHER_FS, [
      "u_source",
      "u_threshold",
      "u_carried",
      "u_last",
      "u_res",
      "u_scale",
      "u_hold",
      "u_stick",
      "u_levels",
      "u_byColor",
      "u_linearize",
      ...COLOR_UNIFORMS,
    ]),
  });

type State = { turn: number; size: string; frame: number };
const stateOf = createEntryState<State>(
  () => ({ turn: 0, size: "", frame: -1 }),
  (_state, slot) => void releasePooledTextures(`stableDither:${slot}:`),
);

const thresholdTexture = (gl: WebGL2RenderingContext, pattern: string): TexEntry | null => {
  const { thresholdMap } = getOrderedThresholdMapPreview(pattern);
  const height = thresholdMap.length;
  const width = thresholdMap[0]?.length ?? 0;
  const texture = ensureFloatTexture(gl, `stableDither:pattern:${pattern}`, width, height);
  if (!texture) return null;
  const values = new Float32Array(width * height * 4);
  thresholdMap.flat().forEach((value, i) => values.fill(value, i * 4, i * 4 + 4));
  gl.bindTexture(gl.TEXTURE_2D, texture.tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.FLOAT, values);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  return texture;
};

type Options = FilterOptionValues & {
  pattern?: string;
  scale?: number;
  stick?: number;
  hold?: number;
  palette?: typeof nearest & { options?: { levels?: number; colors?: number[][] } };
  _frameIndex?: number;
  _linearize?: boolean;
  _prevInput?: Uint8ClampedArray | null;
  _isAnimating?: boolean;
};

const limited = (value: unknown, usual: number, least: number, most: number) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(most, Math.max(least, value))
    : usual;

const stableDither = (input: FilterCanvas, options: Options = defaults): FilterCanvas => {
  const context = getGLCtx();
  if (!context) return input;
  const { gl, canvas } = context;
  const { width, height } = input;
  const state = stateOf(options);
  const slot = chainSlot(options);
  const { settle, carry, dither } = programsOf(gl);
  const vao = getQuadVAO(gl);
  const stick = limited(options.stick, defaults.stick, 0, 1);
  const hold = limited(options.hold, defaults.hold, 0, 1);
  const pattern = PATTERNS.includes(options.pattern ?? "") ? options.pattern! : defaults.pattern;
  const palette = options.palette ?? defaults.palette;
  const { levels = 2, colors: given } = (palette.options ?? {}) as {
    levels?: number;
    colors?: number[][];
  };
  const algorithm = resolvePaletteColorAlgorithm(palette);
  const colors = given?.length ? reducePaletteToCap(given, MAX_COLORS) : null;
  const byColor = !!colors && !!algorithm && canMatchColors(colors, algorithm);

  const frame = options._frameIndex ?? 0;
  const size = `${width}x${height}`;
  const previous = options._prevInput;
  const isMoving = options._isAnimating !== false;
  // After a jump, or on a still, there is nothing to follow.
  const follows =
    isMoving &&
    state.size === size &&
    frame > state.frame &&
    frame - state.frame <= 2 &&
    previous?.length === width * height * 4;
  // The same frame once more, as after a changed setting. It starts from the one before again.
  const isRepeat = state.size === size && frame === state.frame && isMoving;
  state.size = size;
  state.frame = frame;

  const own = (name: string) => `stableDither:${slot}:${name}`;
  const carriedOf = (turn: number) => ensureFloatTexture(gl, own(`carried${turn}`), width, height);
  const shownOf = (turn: number) => ensureTexture(gl, own(`shown${turn}`), width, height);
  const next = isRepeat ? state.turn : 1 - state.turn;
  const [carriedBefore, carried] = [carriedOf(1 - next), carriedOf(next)];
  const [shownBefore, shown] = [shownOf(1 - next), shownOf(next)];
  const threshold = thresholdTexture(gl, pattern);
  if (!carriedBefore || !carried || !threshold) return input;
  state.turn = next;

  const clear = (texture: TexEntry, [r, g, b, a]: [number, number, number, number]) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, texture.fbo);
    gl.clearColor(r, g, b, a);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.clearColor(0, 0, 0, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  };
  const bind = (unit: number, texture: TexEntry, place: WebGLUniformLocation | null) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture.tex);
    gl.uniform1i(place, unit);
  };

  resizeGLCanvas(canvas, width, height);
  const source = ensureTexture(gl, "stableDither:source", width, height);
  uploadSourceTexture(gl, source, input);
  const field = follows
    ? motionFieldTexture({
        current: input.getContext("2d")!.getImageData(0, 0, width, height).data,
        previous,
        width,
        height,
        cellSize: BLOCK,
        searchRadius: REACH,
        mode: MOTION_SOURCE.LUMA,
      })
    : null;
  const settled = field && ensureFloatTexture(gl, "stableDither:settled", field.w, field.h);
  if (field && settled) {
    const before = uploadRows(gl, "stableDither:previous", previous!, width, height);
    drawPass(
      gl,
      settled,
      field.w,
      field.h,
      settle,
      () => {
        bind(0, field, settle.uniforms.u_field ?? null);
        bind(1, source, settle.uniforms.u_source ?? null);
        bind(2, before, settle.uniforms.u_previous ?? null);
        gl.uniform2f(settle.uniforms.u_res ?? null, width, height);
      },
      vao,
    );
  }
  if (settled) {
    drawPass(
      gl,
      carried,
      width,
      height,
      carry,
      () => {
        bind(0, carriedBefore, carry.uniforms.u_carried ?? null);
        bind(1, settled, carry.uniforms.u_settled ?? null);
        gl.uniform2f(carry.uniforms.u_res ?? null, width, height);
        gl.uniform1f(carry.uniforms.u_stick ?? null, stick);
      },
      vao,
    );
  } else if (!isRepeat) {
    clear(carried, [0, 0, 0.5, 0.5]);
    clear(shownBefore, [0, 0, 0, 0]);
  }

  const draw = (into: TexEntry | null) =>
    drawPass(
      gl,
      into,
      width,
      height,
      dither,
      () => {
        const at = dither.uniforms;
        bind(0, source, at.u_source ?? null);
        bind(1, threshold, at.u_threshold ?? null);
        bind(2, carried, at.u_carried ?? null);
        bind(3, shownBefore, at.u_last ?? null);
        gl.uniform2f(at.u_res ?? null, width, height);
        gl.uniform1f(at.u_scale ?? null, Math.round(limited(options.scale, 1, 1, 6)));
        gl.uniform1f(at.u_hold ?? null, hold);
        gl.uniform1f(at.u_stick ?? null, stick);
        gl.uniform1i(at.u_levels ?? null, Math.round(limited(levels, 2, 2, 256)));
        gl.uniform1i(at.u_linearize ?? null, options._linearize ? 1 : 0);
        gl.uniform1i(at.u_byColor ?? null, byColor ? 1 : 0);
        if (byColor && algorithm) setColorUniforms(gl, at, colors, algorithm);
      },
      vao,
    );
  draw(shown);
  draw(null);
  logFilterBackend("Stable Dither", "WebGL2", `${pattern} ${field ? "following" : "still"}`);
  return readoutToCanvas(canvas, width, height) ?? input;
};

export default defineFilter({
  name: "Stable Dither",
  func: stableDither,
  options: defaults,
  optionTypes,
  defaults,
  description:
    "Dithering for video: the dots move along with the picture and change only when it does",
  requiresGL: true,
  temporal: true,
  history: { prevInput: true },
});
