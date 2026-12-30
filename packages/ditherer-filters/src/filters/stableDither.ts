import { BOOL, ENUM, PALETTE, RANGE } from "../constants/controlTypes";
import {
  drawPass,
  ensureFloatTexture,
  ensureTexture,
  getGLCtx,
  getQuadVAO,
  linkProgram,
  readoutToCanvas,
  resizeGLCanvas,
  uploadSourceTexture,
  type Program,
  type TexEntry,
} from "../gl/index";
import { nearest } from "../palettes/index";
import { ORDERED_LEVELS_GLSL } from "./ditherLevelsContracts";
import {
  COLORS_GLSL,
  COLOR_UNIFORMS,
  MAX_COLORS,
  canMatchColors,
  setColorUniforms,
} from "../palettes/paletteGL";
import { uploadRows } from "../gl/motionSearch";
import { stableTimeline, restoreStableTextures } from "./stableDitherState";
import { logFilterBackend, reducePaletteToCap, resolvePaletteColorAlgorithm } from "../utils/index";
import { motionFieldTexture, type MotionFieldRequest } from "../utils/motionField";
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
  temporalNoise: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0,
    desc: "Cycle the blue-noise threshold through a low-discrepancy sequence. Higher values trade stillness for smoother tones over time.",
    visibleWhen: (o: Options) => o.pattern === BLUE_NOISE_64X64,
  },
  opticalFlow: {
    type: BOOL,
    default: false,
    desc: "Refine block motion with subpixel optical flow on textured surfaces.",
  },
  scale: { type: RANGE, range: [1, 6], step: 1, default: 1, desc: "Size of the dots in pixels" },
  stick: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 1,
    desc: "How closely the pattern moves along with what is in the picture. At 0 it stays fixed to the screen. Very fast motion is not followed",
  },
  hold: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.35,
    desc: "How much a color has to change before its dots do. More is calmer, and shows faint changes later",
  },
  palette: { type: PALETTE, default: nearest, desc: "The colors to dither with" },
};

export const defaults = {
  pattern: optionTypes.pattern.default,
  temporalNoise: 0,
  opticalFlow: false,
  scale: optionTypes.scale.default,
  stick: optionTypes.stick.default,
  hold: optionTypes.hold.default,
  palette: { ...optionTypes.palette.default, options: { levels: 2 } },
};

/** Blocks for finding what moved, and how far they are searched for, in pixels. */
const BLOCK = 16;
const REACH = 12;
/** Offsets start over after a whole pattern. They are kept small, as large half floats skip pixels. */
const WRAP_GLSL = `uniform float u_wrap;
vec2 wrapped(vec2 offset) { return mod(offset + u_wrap * 0.5, u_wrap) - u_wrap * 0.5; }`;
/** Instead of where a block came from, when it is new. */
const NEW = "-9999.0";

/**
 * Settles where each block came from. The best match alone is often noise, or one of many in a
 * plain area, so standing still and going along with the blocks around it are worth something.
 */
const SETTLE_FS = `#version 300 es
precision highp float;
precision highp int;
precision highp isampler2D;
uniform isampler2D u_field;
uniform int u_refine;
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
    // Among many places one fits by chance, the more so the more noise there is.
    float cost = (i < 0 ? found : found * 1.35 + 1.0) + 2.0 * apart;
    if (cost < least) { least = cost; best = by; error = found; }
  }
  vec2 refined=vec2(best);
  if(u_refine==1 && error>0.01 && error<=24.0) {
    // Lucas–Kanade correction about the matched block. Reject flat patches
    // and single edges where motion cannot be recovered in both axes.
    mat2 a=mat2(0.0);
    vec2 b=vec2(0.0);
    ivec2 size=ivec2(u_res);
    for(int y=1;y<${BLOCK};y+=2)for(int x=1;x<${BLOCK};x+=2){
      ivec2 p=block*${BLOCK}+ivec2(x,y),q=p+best;
      if(any(greaterThanEqual(p,size))||any(lessThan(q,ivec2(1)))||any(greaterThanEqual(q,size-1))) continue;
      vec2 g=0.5*vec2(lum(texelFetch(u_previous,q+ivec2(1,0),0).rgb)-lum(texelFetch(u_previous,q-ivec2(1,0),0).rgb),
                        lum(texelFetch(u_previous,q+ivec2(0,1),0).rgb)-lum(texelFetch(u_previous,q-ivec2(0,1),0).rgb));
      a+=outerProduct(g,g);
      b+=g*(lum(texelFetch(u_source,ivec2(p.x,size.y-1-p.y),0).rgb)-lum(texelFetch(u_previous,q,0).rgb));
    }
    float tr=a[0][0]+a[1][1];
    if(tr>100.0 && determinant(a)>0.02*tr*tr) refined+=clamp(inverse(a)*b,-0.75,0.75);
  }
  fragColor = vec4(refined, error, 1.0);
}`;

/**
 * How far the pattern has been carried in each block, in rg, and where the block came from, in ba.
 * Everything counts from the top left. A block has one offset for all of its pixels, or the
 * pattern would tear into streaks after a while. It is the one that most of what is there now
 * had before, so that patches with offsets of their own grow together again.
 */
const CARRY_FS = `#version 300 es
precision highp float;
uniform sampler2D u_carried;
uniform sampler2D u_settled;
uniform float u_stick;
out vec4 fragColor;
${WRAP_GLSL}
void main() {
  ivec2 block = ivec2(gl_FragCoord.xy), last = textureSize(u_settled, 0) - 1;
  vec4 found = texelFetch(u_settled, block, 0);
  // A block without a match is something new, which gets the pattern of the screen and no dots
  // from before.
  if (found.z > 24.0) { fragColor = vec4(0.0, 0.0, ${NEW}, ${NEW}); return; }
  vec2 from = found.xy;
  if (from == vec2(0.0)) { fragColor = vec4(texelFetch(u_carried, block, 0).rg, from); return; }
  // Looks a little beyond the block, so that neighbors that move alike agree.
  const float WIDE = ${BLOCK / 2}.0;
  vec2 low = vec2(block * ${BLOCK}) + from - WIDE, high = low + ${BLOCK}.0 + 2.0 * WIDE;
  ivec2 first = ivec2(floor(low / ${BLOCK}.0));
  vec2 offsets[9];
  float areas[9];
  for (int i = 0; i < 9; i++) {
    ivec2 at = first + ivec2(i % 3, i / 3);
    vec2 corner = vec2(at * ${BLOCK});
    vec2 shared = max(min(high, corner + ${BLOCK}.0) - max(low, corner), 0.0);
    bool inside = all(greaterThanEqual(at, ivec2(0))) && all(lessThanEqual(at, last));
    offsets[i] = texelFetch(u_carried, clamp(at, ivec2(0), last), 0).rg;
    areas[i] = inside ? shared.x * shared.y : 0.0;
  }
  vec2 offset = vec2(0.0);
  float most = -1.0;
  for (int i = 0; i < 9; i++) {
    float area = 0.0;
    for (int k = 0; k < 9; k++) if (distance(offsets[i], offsets[k]) < 0.01) area += areas[k];
    if (area > most) { most = area; offset = offsets[i]; }
  }
  fragColor = vec4(wrapped(offset + from * u_stick), from);
}`;

/**
 * The color of each pixel without its flicker: that of the place it came from, as long as the
 * new one is nearly the same. It moves on slowly, so that it catches up after a fade.
 */
const CALM_FS = `#version 300 es
precision highp float;
uniform sampler2D u_source;
uniform sampler2D u_carried;
uniform sampler2D u_calmBefore;
uniform vec2 u_res;
uniform float u_hold;
out vec4 fragColor;
void main() {
  vec4 now = texelFetch(u_source, ivec2(gl_FragCoord.xy), 0);
  vec2 p = vec2(gl_FragCoord.x, u_res.y - gl_FragCoord.y);
  vec2 q = p + texelFetch(u_carried, min(ivec2(p) / ${BLOCK}, textureSize(u_carried, 0) - 1), 0).ba;
  bool inside = all(greaterThanEqual(q, vec2(0.0))) && all(lessThan(q, u_res));
  vec4 was = inside ? texelFetch(u_calmBefore, ivec2(q.x, u_res.y - q.y), 0) : vec4(0.0);
  vec3 off = abs(now.rgb - was.rgb);
  bool isSame = was.a > 0.5 && max(off.r, max(off.g, off.b)) < u_hold * 0.15;
  fragColor = vec4(isSame ? mix(was.rgb, now.rgb, 0.1) : now.rgb, 1.0);
}`;

const DITHER_FS = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_source;
uniform sampler2D u_threshold;
uniform sampler2D u_carried;
uniform sampler2D u_calm;
uniform vec2 u_res;
uniform float u_scale;
uniform vec2 u_phase;
uniform int u_levels;
uniform int u_byColor;
uniform int u_linearize;
out vec4 fragColor;
${COLORS_GLSL}
${ORDERED_LEVELS_GLSL}
vec3 mixing(vec3 c) { return u_linearize == 1 ? toLight(c) : c; }

vec3 byColor(vec3 color, float threshold) {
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
  return light > mix(0.999, 0.001, threshold) ? high : low;
}

vec3 byLevel(vec3 color, float threshold) {
  if (u_levels <= 1) return vec3(0.0);
  if (u_levels >= 256) return color;
  float cut = mix(0.999, 0.001, threshold);
  return dl_pickLevel(color, vec3(cut), vec3(u_levels), u_linearize == 1, false);
}

void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  vec4 source = texelFetch(u_source, at, 0);
  vec2 p = vec2(gl_FragCoord.x, u_res.y - gl_FragCoord.y);
  vec2 offset = texelFetch(u_carried, min(ivec2(p) / ${BLOCK}, textureSize(u_carried, 0) - 1), 0).rg;
  vec3 color = texelFetch(u_calm, at, 0).rgb;
  // RGBA16F stores may truncate, up to a full step at the bright end.
  // Restore an exact source channel within that error before matching.
  color = mix(color, source.rgb, lessThan(abs(color - source.rgb), vec3(1.0 / 2048.0)));
  vec2 cells = vec2(textureSize(u_threshold, 0));
  vec2 cell = mod(floor((p + offset) / u_scale), cells);
  float threshold = texelFetch(u_threshold, ivec2(cell), 0).r;
  if(u_phase.y>0.0) threshold=fract(threshold + (u_phase.x-0.5)*u_phase.y);
  vec3 c = u_byColor == 1 ? byColor(color, threshold) : byLevel(color, threshold);
  fragColor = vec4(c, source.a);
}`;

type Programs = { settle: Program; carry: Program; calm: Program; dither: Program };
let programs: Programs | null = null;
const programsOf = (gl: WebGL2RenderingContext) =>
  (programs ??= {
    settle: linkProgram(gl, SETTLE_FS, ["u_refine", "u_field", "u_source", "u_previous", "u_res"]),
    carry: linkProgram(gl, CARRY_FS, ["u_carried", "u_settled", "u_stick", "u_wrap"]),
    calm: linkProgram(gl, CALM_FS, ["u_source", "u_carried", "u_calmBefore", "u_res", "u_hold"]),
    dither: linkProgram(gl, DITHER_FS, [
      "u_source",
      "u_threshold",
      "u_carried",
      "u_calm",
      "u_res",
      "u_phase",
      "u_scale",
      "u_levels",
      "u_byColor",
      "u_linearize",
      ...COLOR_UNIFORMS,
    ]),
  });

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

// The worker may supply a faster integer block search. Only the search
// is replaceable. Both paths must advance the same GL history once.
export const stableSearch = Symbol("stableSearch");
export type StableSearch = (
  request: MotionFieldRequest,
  draw: (field?: TexEntry, assisted?: boolean) => FilterCanvas,
) => FilterCanvas | Promise<FilterCanvas>;

type Options = FilterOptionValues & {
  [stableSearch]?: StableSearch;
  _inputPixels?: Uint8ClampedArray | null;
  opticalFlow?: boolean;
  temporalNoise?: number;
  pattern?: string;
  scale?: number;
  stick?: number;
  hold?: number;
  palette?: typeof nearest & { options?: { levels?: number; colors?: number[][] } };
  _frameIndex?: number;
  _chainEntryId?: string;
  _linearize?: boolean;
  _prevInput?: Uint8ClampedArray | null;
  _isAnimating?: boolean;
};

const limited = (value: unknown, usual: number, least: number, most: number) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(most, Math.max(least, value))
    : usual;

export function stableSettings(options: Options) {
  const pattern = PATTERNS.includes(options.pattern ?? "") ? options.pattern! : defaults.pattern;
  const palette: NonNullable<Options["palette"]> = options.palette ?? defaults.palette;
  return {
    stick: limited(options.stick, defaults.stick, 0, 1),
    hold: limited(options.hold, defaults.hold, 0, 1),
    scale: Math.round(limited(options.scale, 1, 1, 6)),
    pattern,
    noise: pattern === BLUE_NOISE_64X64 ? limited(options.temporalNoise, 0, 0, 1) : 0,
    palette,
    levels: Math.round(limited(palette.options?.levels, 2, 1, 256)),
  };
}

const stableDither = (input: FilterCanvas, options: Options = defaults) => {
  if (!getGLCtx()) return input;
  const { width, height } = input;
  const frame = options._frameIndex ?? 0;
  const previous = options._prevInput;
  const state = stableTimeline(
    width,
    height,
    chainSlot(options),
    frame,
    options._isAnimating !== false,
    previous?.length === width * height * 4,
    false,
    options._chainEntryId,
  );
  if (!previous || state.mode !== "motion") return drawStable(input, options, state);
  const request: MotionFieldRequest = {
    current:
      options._inputPixels instanceof Uint8ClampedArray &&
      options._inputPixels.length === previous.length
        ? options._inputPixels
        : input.getContext("2d")!.getImageData(0, 0, width, height).data,
    previous,
    width,
    height,
    cellSize: BLOCK,
    searchRadius: REACH,
    mode: MOTION_SOURCE.LUMA,
  };
  const draw = (field?: TexEntry, assisted?: boolean) =>
    drawStable(input, options, state, request, field, assisted);
  const search = options[stableSearch];
  return search ? search(request, draw) : draw();
};

const drawStable = (
  input: FilterCanvas,
  options: Options,
  state: ReturnType<typeof stableTimeline>,
  motion?: MotionFieldRequest,
  computed?: TexEntry,
  assisted = false,
): FilterCanvas => {
  const context = getGLCtx();
  if (!context) return input;
  const { gl, canvas } = context;
  const { width, height } = input;
  const slot = chainSlot(options);
  const { settle, carry, calm, dither } = programsOf(gl);
  const vao = getQuadVAO(gl);
  const { stick, hold, scale, pattern, palette, levels, noise } = stableSettings(options);
  const wrap = 64 * scale;
  const given = palette.options?.colors as number[][] | undefined;
  const algorithm = resolvePaletteColorAlgorithm(palette);
  const colors = given?.length ? reducePaletteToCap(given, MAX_COLORS) : null;
  const byColor = !!colors && !!algorithm && canMatchColors(colors, algorithm);

  const frame = options._frameIndex ?? 0;
  const isMoving = options._isAnimating !== false;
  const isRepeat = state.mode === "repeat";

  const own = (name: string) => `stableDither:${slot}:${name}`;
  const across = Math.ceil(width / BLOCK);
  const down = Math.ceil(height / BLOCK);
  const carriedOf = (turn: number) => ensureFloatTexture(gl, own(`carried${turn}`), across, down);
  const calmOf = (turn: number) => ensureFloatTexture(gl, own(`calm${turn}`), width, height);
  const next = state.turn;
  const [carriedBefore, carried] = [carriedOf(1 - next), carriedOf(next)];
  const [calmBefore, calmed] = [calmOf(1 - next), calmOf(next)];
  const threshold = thresholdTexture(gl, pattern);
  if (!carriedBefore || !carried || !calmBefore || !calmed || !threshold) return input;
  restoreStableTextures(gl, state, isRepeat ? carried : carriedBefore, calmBefore);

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
  const field = computed ?? (motion && motionFieldTexture(motion));
  const settled = field && ensureFloatTexture(gl, "stableDither:settled", field.w, field.h);
  if (motion && field && settled) {
    const before = uploadRows(gl, "stableDither:previous", motion.previous, width, height);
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
        gl.uniform1i(settle.uniforms.u_refine ?? null, options.opticalFlow ? 1 : 0);
        gl.uniform2f(settle.uniforms.u_res ?? null, width, height);
      },
      vao,
    );
  }
  if (settled) {
    drawPass(
      gl,
      carried,
      across,
      down,
      carry,
      () => {
        bind(0, carriedBefore, carry.uniforms.u_carried ?? null);
        bind(1, settled, carry.uniforms.u_settled ?? null);
        gl.uniform1f(carry.uniforms.u_stick ?? null, stick);
        gl.uniform1f(carry.uniforms.u_wrap ?? null, wrap);
      },
      vao,
    );
  } else if (!isRepeat) {
    clear(carried, [0, 0, 0, 0]);
    clear(carriedBefore, [0, 0, 0, 0]);
    clear(calmBefore, [0, 0, 0, 0]);
  }

  drawPass(
    gl,
    calmed,
    width,
    height,
    calm,
    () => {
      bind(0, source, calm.uniforms.u_source ?? null);
      bind(1, carried, calm.uniforms.u_carried ?? null);
      bind(2, calmBefore, calm.uniforms.u_calmBefore ?? null);
      gl.uniform2f(calm.uniforms.u_res ?? null, width, height);
      gl.uniform1f(calm.uniforms.u_hold ?? null, hold);
    },
    vao,
  );
  drawPass(
    gl,
    null,
    width,
    height,
    dither,
    () => {
      const at = dither.uniforms;
      bind(0, source, at.u_source ?? null);
      bind(1, threshold, at.u_threshold ?? null);
      bind(2, carried, at.u_carried ?? null);
      bind(3, calmed, at.u_calm ?? null);
      gl.uniform2f(at.u_res ?? null, width, height);
      const phase = isMoving ? noise : 0;
      gl.uniform2f(at.u_phase ?? null, (frame * 0.61803398875) % 1, phase);
      gl.uniform1f(at.u_scale ?? null, scale);
      gl.uniform1i(at.u_levels ?? null, levels);
      gl.uniform1i(at.u_linearize ?? null, options._linearize ? 1 : 0);
      gl.uniform1i(at.u_byColor ?? null, byColor ? 1 : 0);
      if (byColor && algorithm) setColorUniforms(gl, at, colors, algorithm);
    },
    vao,
  );
  logFilterBackend(
    "Stable Dither",
    assisted ? "WebGPU + WebGL2" : "WebGL2",
    `${pattern} ${field ? "following" : "still"}`,
  );
  const output = readoutToCanvas(canvas, width, height);
  if (output) state.commit({ carried, calmed });
  return output ?? input;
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
