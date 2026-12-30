import { ENUM, RANGE } from "../constants/controlTypes";
import { defineFilter, type FilterOptionValues } from "./types";
import {
  drawPass,
  ensureFloatTexture,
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
import { logFilterBackend } from "../utils/index";

const CHANNELS = { RGB: "RGB", LUMA: "LUMA", CHROMA: "CHROMA" };
const TRANSFORM = { REVERSIBLE_53: "REVERSIBLE_53", IRREVERSIBLE_97: "IRREVERSIBLE_97" };

export const optionTypes = {
  transform: {
    type: ENUM,
    options: [
      { name: "5/3", value: TRANSFORM.REVERSIBLE_53 },
      { name: "9/7", value: TRANSFORM.IRREVERSIBLE_97 },
    ],
    default: TRANSFORM.IRREVERSIBLE_97,
    desc: "Wavelet of JPEG 2000: 9/7 for lossy files, 5/3 for those that can be lossless",
  },
  scale: {
    type: ENUM,
    options: [
      { name: "2 px", value: 2 },
      { name: "4 px", value: 4 },
      { name: "8 px", value: 8 },
    ],
    default: 4,
    desc: "Reach of the transform. Larger values split the picture once or twice more.",
  },
  levels: {
    type: RANGE,
    range: [1, 4],
    step: 1,
    default: 3,
    desc: "How often the picture is split into detail and a half-size rest",
  },
  channels: {
    type: ENUM,
    options: [
      { name: "RGB", value: CHANNELS.RGB },
      { name: "Luma", value: CHANNELS.LUMA },
      { name: "Chroma", value: CHANNELS.CHROMA },
    ],
    default: CHANNELS.LUMA,
    desc: "What the codec damages",
  },
  quality: {
    type: RANGE,
    range: [1, 100],
    step: 1,
    default: 38,
    desc: "How finely the wavelet coefficients are stored",
  },
  detailLoss: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.72,
    desc: "Stores fine detail more coarsely than large shapes, which blurs it first",
  },
  bitplaneDrop: {
    type: RANGE,
    range: [0, 7],
    step: 1,
    default: 2,
    desc: "Lowest bits left out of each coefficient, as when a file is cut short",
  },
  codeblockLoss: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.04,
    desc: "Share of the blocks of 32 by 32 coefficients that are lost",
  },
  ringing: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0,
    desc: "Strengthens the ripples that the lost coefficients leave around edges",
  },
  randomSeed: {
    type: RANGE,
    range: [0, 9999],
    step: 1,
    default: 2000,
    desc: "Chooses which blocks are lost",
  },
};

export const defaults = {
  transform: optionTypes.transform.default,
  scale: optionTypes.scale.default,
  levels: optionTypes.levels.default,
  channels: optionTypes.channels.default,
  quality: optionTypes.quality.default,
  detailLoss: optionTypes.detailLoss.default,
  bitplaneDrop: optionTypes.bitplaneDrop.default,
  codeblockLoss: optionTypes.codeblockLoss.default,
  ringing: optionTypes.ringing.default,
  randomSeed: optionTypes.randomSeed.default,
};

// All passes work with row 0 at the top and keep the bands where a decoder
// expects them: the low half first, then the high half, for each level.
const HEAD = `#version 300 es
precision highp float;
precision highp int;
out vec4 fragColor;
uniform sampler2D u_input;
uniform ivec2 u_size;
`;

const LOAD_FS = `${HEAD}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 c = texelFetch(u_input, ivec2(p.x, u_size.y - 1 - p.y), 0).rgb;
  float y = dot(c, vec3(0.299, 0.587, 0.114));
  fragColor = vec4(y - 0.5, (c.b - y) / 1.772, (c.r - y) / 1.402, 1.0);
}`;

// The filters of ISO/IEC 15444-1, written out from their lifting steps. The low
// band keeps the mean, the high band doubles the finest stripes.
const WAVELET = `
uniform int u_axis;
uniform ivec2 u_active;
uniform int u_transform;
const float LOW97[5] = float[5](0.602949018, 0.266864118, -0.078223267, -0.016864118, 0.026748757);
const float HIGH97[5] = float[5](1.115087052, 0.591271763, -0.057543526, -0.091271763, 0.0);
const float LOW53[5] = float[5](0.75, 0.25, -0.125, 0.0, 0.0);
const float HIGH53[5] = float[5](1.0, 0.5, 0.0, 0.0, 0.0);
float low(int k) { return u_transform == 0 ? LOW53[k] : LOW97[k]; }
float high(int k) { return u_transform == 0 ? HIGH53[k] : HIGH97[k]; }
int mirrored(int i, int n) {
  for (int k = 0; k < 4; k++) {
    if (i < 0) i = -i;
    if (i >= n) i = 2 * (n - 1) - i;
  }
  return clamp(i, 0, n - 1);
}
ivec2 along(ivec2 p, int i) { return u_axis == 0 ? ivec2(i, p.y) : ivec2(p.x, i); }
`;

const SPLIT_FS = `${HEAD}${WAVELET}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  if (any(greaterThanEqual(p, u_active))) { fragColor = texelFetch(u_input, p, 0); return; }
  int i = u_axis == 0 ? p.x : p.y;
  int n = u_axis == 0 ? u_active.x : u_active.y;
  int half_ = (n + 1) / 2;
  bool isLow = i < half_;
  int at = isLow ? i * 2 : (i - half_) * 2 + 1;
  vec3 sum = vec3(0.0);
  for (int k = -4; k <= 4; k++) {
    int a = abs(k);
    float w = isLow ? low(a) : high(a) * ((a & 1) == 1 ? -1.0 : 1.0);
    if (w != 0.0) sum += w * texelFetch(u_input, along(p, mirrored(at + k, n)), 0).rgb;
  }
  fragColor = vec4(sum, 1.0);
}`;

const JOIN_FS = `${HEAD}${WAVELET}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  if (any(greaterThanEqual(p, u_active))) { fragColor = texelFetch(u_input, p, 0); return; }
  int i = u_axis == 0 ? p.x : p.y;
  int n = u_axis == 0 ? u_active.x : u_active.y;
  int half_ = (n + 1) / 2;
  vec3 sum = vec3(0.0);
  for (int k = -4; k <= 4; k++) {
    int a = abs(k);
    int at = mirrored(i + k, n);
    bool isLow = (at & 1) == 0;
    float w = isLow ? high(a) : low(a) * ((a & 1) == 1 ? -1.0 : 1.0);
    if (w != 0.0) sum += w * texelFetch(u_input, along(p, isLow ? at / 2 : half_ + at / 2), 0).rgb;
  }
  fragColor = vec4(sum, 1.0);
}`;

// A step is divided by how much one coefficient of its band adds to the
// picture, so that all bands lose about the same.
const QUANTIZE_FS = `${HEAD}
uniform int u_transform;
uniform int u_levels;
uniform int u_channels;
uniform float u_step;
uniform float u_detailLoss;
uniform float u_plane;
uniform float u_loss;
uniform float u_ringing;
uniform float u_seed;
const float LOW_NORM97[6] = float[6](1.4021, 2.0304, 2.9012, 4.1153, 5.8245, 8.2388);
const float HIGH_NORM97[6] = float[6](0.7213, 0.9835, 1.4420, 2.0738, 2.9473, 4.1736);
const float LOW_NORM53[6] = float[6](1.2247, 1.6583, 2.3184, 3.2692, 4.6199, 6.5324);
const float HIGH_NORM53[6] = float[6](0.8478, 0.9601, 1.2593, 1.7444, 2.4539, 3.4657);
float hash(vec2 p) { return fract(sin(dot(p + u_seed, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 value = texelFetch(u_input, p, 0).rgb;
  ivec2 area = u_size;
  ivec2 q = p;
  bvec2 isHigh = bvec2(false);
  int level = 0;
  for (int k = 0; k < 6; k++) {
    if (k >= u_levels) break;
    level = k;
    ivec2 half_ = (area + 1) / 2;
    isHigh = greaterThanEqual(p, half_);
    if (any(isHigh)) { q = p - ivec2(isHigh) * half_; break; }
    area = half_;
  }
  float lowNorm = u_transform == 0 ? LOW_NORM53[level] : LOW_NORM97[level];
  float highNorm = u_transform == 0 ? HIGH_NORM53[level] : HIGH_NORM97[level];
  float norm = (isHigh.x ? highNorm : lowNorm) * (isHigh.y ? highNorm : lowNorm);
  bool detail = any(isHigh);
  float fine = detail ? 1.0 - float(level) / float(u_levels) : 0.0;
  float step_ = u_step / norm * exp2(3.0 * u_detailLoss * fine);
  // Whatever is below one step is lost, and the rest is put back in the middle.
  vec3 kept = floor(floor(abs(value) / step_) / u_plane);
  vec3 stored = sign(value) * (kept + 0.5) * u_plane * step_ * step(0.5, kept);
  if (detail) {
    stored *= 1.0 + 0.6 * u_ringing;
    vec2 block = vec2(q / 32) + vec2(float(level) * 131.0, dot(vec2(isHigh), vec2(1.0, 2.0)) * 57.0);
    if (hash(block) < u_loss) stored = vec3(0.0);
  }
  if (u_channels == 1) stored.yz = value.yz;
  if (u_channels == 2) stored.x = value.x;
  fragColor = vec4(stored, 1.0);
}`;

const STORE_FS = `${HEAD}
uniform sampler2D u_source;
uniform int u_lossless;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 source = texelFetch(u_source, p, 0);
  if (u_lossless == 1) { fragColor = source; return; }
  vec3 v = texelFetch(u_input, ivec2(p.x, u_size.y - 1 - p.y), 0).rgb;
  float y = v.x + 0.5;
  float r = y + 1.402 * v.z;
  float b = y + 1.772 * v.y;
  fragColor = vec4(clamp(vec3(r, (y - 0.299 * r - 0.114 * b) / 0.587, b), 0.0, 1.0), source.a);
}`;

type Cache = Record<"load" | "split" | "join" | "quantize" | "store", Program>;
let cached: Cache | null = null;
const programs = (gl: WebGL2RenderingContext): Cache =>
  (cached ??= {
    load: linkProgram(gl, LOAD_FS, ["u_input", "u_size"]),
    split: linkProgram(gl, SPLIT_FS, ["u_input", "u_axis", "u_active", "u_transform"]),
    join: linkProgram(gl, JOIN_FS, ["u_input", "u_axis", "u_active", "u_transform"]),
    quantize: linkProgram(gl, QUANTIZE_FS, [
      "u_input",
      "u_size",
      "u_transform",
      "u_levels",
      "u_channels",
      "u_step",
      "u_detailLoss",
      "u_plane",
      "u_loss",
      "u_ringing",
      "u_seed",
    ]),
    store: linkProgram(gl, STORE_FS, ["u_input", "u_source", "u_size", "u_lossless"]),
  });

const channelId: Record<string, number> = { RGB: 0, LUMA: 1, CHROMA: 2 };

type WaveletOptions = FilterOptionValues & Partial<typeof defaults>;

const finiteClamp = (value: unknown, fallback: number, low: number, high: number): number => {
  const numeric = Number(value);
  return Math.max(low, Math.min(high, Number.isFinite(numeric) ? numeric : fallback));
};

/** What both renderers need: the numbers, and the area that each split works on. */
export const waveletSettings = (options: WaveletOptions, width: number, height: number) => {
  const reversible = String(options.transform) === TRANSFORM.REVERSIBLE_53;
  const transform = reversible ? 0 : 1;
  const scale = [2, 4, 8].includes(Number(options.scale)) ? Number(options.scale) : defaults.scale;
  const levels = Math.round(finiteClamp(options.levels, defaults.levels, 1, 4));
  const quality = Math.round(finiteClamp(options.quality, defaults.quality, 1, 100));
  const detailLoss = finiteClamp(options.detailLoss, defaults.detailLoss, 0, 1);
  const bitplaneDrop = Math.round(finiteClamp(options.bitplaneDrop, defaults.bitplaneDrop, 0, 7));
  const codeblockLoss = finiteClamp(options.codeblockLoss, defaults.codeblockLoss, 0, 1);
  const ringing = finiteClamp(options.ringing, defaults.ringing, 0, 1);
  const seed = finiteClamp(options.randomSeed, defaults.randomSeed, 0, 9999);
  const lossless =
    reversible &&
    quality === 100 &&
    detailLoss === 0 &&
    bitplaneDrop === 0 &&
    codeblockLoss === 0 &&
    ringing === 0;
  const sizes: [number, number][] = [];
  let area: [number, number] = [width, height];
  const splits = levels + Math.log2(scale) - 1;
  while (sizes.length < splits && Math.min(...area) >= 4) {
    sizes.push(area);
    area = [(area[0] + 1) >> 1, (area[1] + 1) >> 1];
  }
  return {
    reversible,
    transform,
    sizes,
    channels: channelId[String(options.channels)] ?? 1,
    quality,
    lossless,
    step: 2 ** ((100 - quality) / 20) / 255,
    detailLoss,
    plane: 2 ** bitplaneDrop,
    codeblockLoss,
    ringing,
    seed,
  };
};

const waveletCodec = (
  input: HTMLCanvasElement | OffscreenCanvas,
  options: WaveletOptions = defaults,
) => {
  const W = input.width;
  const H = input.height;
  const ctx = getGLCtx();
  if (!ctx) return glUnavailableStub(W, H);
  const { gl, canvas } = ctx;
  const first = ensureFloatTexture(gl, "waveletCodec:a", W, H);
  const second = ensureFloatTexture(gl, "waveletCodec:b", W, H);
  if (!first || !second) return glUnavailableStub(W, H);

  const { reversible, transform, sizes, channels, quality, lossless, ...loss } = waveletSettings(
    options,
    W,
    H,
  );

  const program = programs(gl);
  const vao = getQuadVAO(gl);
  resizeGLCanvas(canvas, W, H);
  const source = ensureTexture(gl, "waveletCodec:source", W, H);
  uploadSourceTexture(gl, source, input);

  let from = source;
  let into = first;
  const draw = (prog: Program, set?: () => void, screen = false) => {
    drawPass(
      gl,
      screen ? null : into,
      W,
      H,
      prog,
      () => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, from.tex);
        gl.uniform1i(prog.uniforms.u_input, 0);
        gl.uniform2i(prog.uniforms.u_size, W, H);
        set?.();
      },
      vao,
    );
    from = into;
    into = from === first ? second : first;
  };

  if (!lossless) {
    draw(program.load);
    const pass = (prog: Program, axis: number, [w, h]: [number, number]) =>
      draw(prog, () => {
        gl.uniform1i(prog.uniforms.u_axis, axis);
        gl.uniform2i(prog.uniforms.u_active, w, h);
        gl.uniform1i(prog.uniforms.u_transform, transform);
      });
    for (const size of sizes) {
      pass(program.split, 0, size);
      pass(program.split, 1, size);
    }
    draw(program.quantize, () => {
      const u = program.quantize.uniforms;
      gl.uniform1i(u.u_transform, transform);
      gl.uniform1i(u.u_levels, sizes.length);
      gl.uniform1i(u.u_channels, channels);
      gl.uniform1f(u.u_step, loss.step);
      gl.uniform1f(u.u_detailLoss, loss.detailLoss);
      gl.uniform1f(u.u_plane, loss.plane);
      gl.uniform1f(u.u_loss, loss.codeblockLoss);
      gl.uniform1f(u.u_ringing, loss.ringing);
      gl.uniform1f(u.u_seed, loss.seed);
    });
    for (const size of [...sizes].reverse()) {
      pass(program.join, 1, size);
      pass(program.join, 0, size);
    }
  }
  draw(
    program.store,
    () => {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, source.tex);
      gl.uniform1i(program.store.uniforms.u_source, 1);
      gl.uniform1i(program.store.uniforms.u_lossless, lossless ? 1 : 0);
    },
    true,
  );
  const output = readoutToCanvas(canvas, W, H);
  if (!output) return glUnavailableStub(W, H);
  logFilterBackend(
    "Wavelet Codec",
    "WebGL2",
    `${reversible ? "5/3" : "9/7"} levels=${sizes.length} quality=${quality}${lossless ? " lossless" : ""}`,
  );
  return output;
};

export default defineFilter({
  name: "Wavelet Codec",
  func: waveletCodec,
  optionTypes,
  options: defaults,
  defaults,
  description:
    "Blur, ripples and lost patches of JPEG 2000: the picture goes through its wavelet transform, and coefficients are rounded or dropped",
  requiresGL: true,
});
