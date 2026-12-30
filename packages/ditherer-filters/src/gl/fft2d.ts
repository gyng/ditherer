import { resetWithGL } from "../gl/lifetime";
// Shared 2D FFT on the GPU, used by the `fft*` filter family.
//
// Implementation: Stockham radix-8/4/2, rows then columns. Each pass is a plain
// gather, so there is no bit-reversal and 2048 points need four passes. The
// inverse flips the twiddle sign and is divided by N at the end. The Butterfly
// Plot shows the textbook radix-2 stages, which are kept for it.
//
// Storage: RG32F, the complex value of the source's luminance (R=real,
// G=imag). Row 0 is the top of the picture. Colour is put back by scaling the
// source RGB to the new luminance.
//
// Availability gate: needs `EXT_color_buffer_float`. Every filter that
// consumes this module must fall through to a CPU/approximation path when
// the extension is missing.

import {
  drawPass,
  getExistingGLCtx,
  getGLCtx,
  getQuadVAO,
  linkProgram,
  type Program,
  type TexEntry,
} from "./index";

export const nextPow2 = (n: number): number => {
  let p = 1;
  while (p < n) p *= 2;
  return p;
};

export const log2Int = (n: number): number => {
  let l = 0;
  while (1 << l < n) l++;
  return l;
};

// GLSL shared with the filters that extract or finalise on their own.
//
// `paddedSource`: the padding up to the next power
// of two continues the picture mirrored and blends into its mirrored start, so the
// padded picture has no jump at its borders. Zeros there would put a cross of
// false frequencies into the spectrum and halos along the edges.
export const FFT_PADDING_GLSL = `
void paddedSource(float x, float size, float padded, out float near, out float far, out float blend) {
  near = x; far = x; blend = 0.0;
  if (x < size) return;
  near = 2.0 * size - 1.0 - x;
  far = padded - 1.0 - x;
  blend = smoothstep(0.0, 1.0, (x - size + 0.5) / (padded - size));
}
`;

// A plot shrinks the padded spectrum to the size of the picture, so a pixel covers
// up to two bins along a side that was padded. `strongestBin` returns the value of the
// covered bin whose real and imaginary parts, times `weight`, are the largest. The
// margin settles ties the same way everywhere. `pixel` counts from the top left.
export const FFT_BINS_GLSL = `
vec2 strongestBin(sampler2D fft, ivec2 pixel, ivec2 size, ivec2 pad, ivec2 shift, vec2 weight) {
  ivec2 from = pixel * pad / size;
  ivec2 to = (pixel + 1) * pad / size;
  vec2 best = vec2(0.0);
  float most = -1.0;
  for (int y = 0; y < 2; y++) {
    for (int x = 0; x < 2; x++) {
      ivec2 k = from + ivec2(x, y);
      if (k.x >= to.x || k.y >= to.y) continue;
      vec2 value = texelFetch(fft, (k + shift) % pad, 0).rg;
      float strength = length(value * weight);
      if (strength > most * 1.00001) {
        most = strength;
        best = value;
      }
    }
  }
  return best;
}
`;

// `recolour(src, lum)`: the source colour at a new luminance. Brightening more
// than 4x adds grey instead, or dark pixels would turn into noise of pure hues,
// and what leaves the gamut is desaturated at the same luminance.
export const FFT_RECOLOUR_GLSL = `
vec3 recolour(vec3 src, float lum) {
  float inLum = dot(src, vec3(0.2126, 0.7152, 0.0722));
  float outLum = clamp(lum, 0.0, 1.0);
  float gain = min(outLum / max(inLum, 1e-4), 4.0);
  vec3 rgb = src * gain + (outLum - inLum * gain);
  float peak = max(rgb.r, max(rgb.g, rgb.b));
  if (peak > 1.0) rgb = mix(vec3(outLum), rgb, (1.0 - outLum) / (peak - outLum));
  return clamp(rgb, 0.0, 1.0);
}
`;

// --- Luminance extract + pad. Source is uploaded with UNPACK_FLIP_Y, so
// we sample in JS-y space.
const EXTRACT_FS = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_source;
uniform vec2  u_srcRes;
uniform vec2  u_padRes;
${FFT_PADDING_GLSL}
float lumAt(float x, float y) {
  vec3 c = texelFetch(u_source, ivec2(x, u_srcRes.y - 1.0 - y), 0).rgb;
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

void main() {
  vec2 p = floor(gl_FragCoord.xy);
  float x0, x1, bx, y0, y1, by;
  paddedSource(p.x, u_srcRes.x, u_padRes.x, x0, x1, bx);
  paddedSource(p.y, u_srcRes.y, u_padRes.y, y0, y1, by);
  float lum = lumAt(x0, y0);
  if (bx > 0.0) lum = mix(lum, lumAt(x1, y0), bx);
  if (by > 0.0) {
    float below = lumAt(x0, y1);
    if (bx > 0.0) below = mix(below, lumAt(x1, y1), bx);
    lum = mix(lum, below, by);
  }
  fragColor = vec4(lum, 0.0, 0.0, 1.0);
}
`;

// --- Bit-reverse permutation along one axis, before the radix-2 butterflies of
// the Butterfly Plot.
const BIT_REVERSE_FS = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_input;
uniform vec2  u_res;
uniform int   u_axis;   // 0 rows, 1 cols
uniform int   u_logN;

int bitReverse(int v, int bits) {
  int r = 0;
  for (int b = 0; b < 16; b++) {
    if (b >= bits) break;
    if ((v & (1 << b)) != 0) r = r | (1 << (bits - 1 - b));
  }
  return r;
}

void main() {
  vec2 px = v_uv * u_res;
  int x = int(floor(px.x));
  int y = int(floor(px.y));
  if (u_axis == 0) x = bitReverse(x, u_logN);
  else             y = bitReverse(y, u_logN);
  fragColor = texelFetch(u_input, ivec2(x, y), 0);
}
`;

// --- Stockham pass of radix R after sub-transforms of length Ns. For output k,
// with j = k mod (Ns*R): out[k] = sum over r of in[base + r*N/R] * w^r,
// base = floor(k / (Ns*R)) * Ns + j mod Ns, w = exp(sign * 2 pi i * j / (Ns*R)).
const STOCKHAM_FS = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
out vec4 fragColor;

uniform sampler2D u_input;
uniform int   u_axis;    // 0 rows, 1 cols
uniform int   u_n;
uniform int   u_ns;
uniform int   u_radix;
uniform float u_sign;

vec2 cmul(vec2 a, vec2 b) {
  return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x);
}

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int k = u_axis == 0 ? p.x : p.y;
  int span = u_ns * u_radix;
  int j = k % span;
  int base = (k / span) * u_ns + j % u_ns;
  ivec2 at = u_axis == 0 ? ivec2(base, p.y) : ivec2(p.x, base);
  ivec2 stride = u_axis == 0 ? ivec2(u_n / u_radix, 0) : ivec2(0, u_n / u_radix);
  float angle = u_sign * 6.283185307179586 * float(j) / float(span);
  vec2 w = vec2(cos(angle), sin(angle));
  vec2 power = w;
  vec2 sum = texelFetch(u_input, at, 0).rg;
  for (int r = 1; r < 8; r++) {
    if (r >= u_radix) break;
    at += stride;
    sum += cmul(texelFetch(u_input, at, 0).rg, power);
    power = cmul(power, w);
  }
  fragColor = vec4(sum, 0.0, 1.0);
}
`;

// --- Radix-2 butterfly pass. Stage s has m = 2^s, halfM = 2^(s-1). For output
// index k (along the active axis):
//   posInGroup = k mod m
//   if posInGroup < halfM:  j = posInGroup;      a = in[k];         b = in[k+halfM]; out = a + w·b
//   else:                   j = posInGroup-halfM; a = in[k-halfM];  b = in[k];        out = a - w·b
// w = exp(sign · i · 2π · j / m).
const BUTTERFLY_FS = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_input;
uniform vec2  u_res;
uniform int   u_axis;
uniform int   u_m;
uniform int   u_halfM;
uniform float u_sign;

vec2 cmul(vec2 a, vec2 b) {
  return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x);
}

void main() {
  vec2 px = v_uv * u_res;
  int x = int(floor(px.x));
  int y = int(floor(px.y));
  int k = u_axis == 0 ? x : y;

  int grp = k / u_m;
  int pos = k - grp * u_m;
  bool topHalf = pos < u_halfM;
  int j = topHalf ? pos : pos - u_halfM;
  float angle = u_sign * 2.0 * 3.14159265 * float(j) / float(u_m);
  vec2 w = vec2(cos(angle), sin(angle));

  ivec2 kIdx, pIdx;
  if (u_axis == 0) {
    if (topHalf) { kIdx = ivec2(k, y); pIdx = ivec2(k + u_halfM, y); }
    else         { kIdx = ivec2(k - u_halfM, y); pIdx = ivec2(k, y); }
  } else {
    if (topHalf) { kIdx = ivec2(x, k); pIdx = ivec2(x, k + u_halfM); }
    else         { kIdx = ivec2(x, k - u_halfM); pIdx = ivec2(x, k); }
  }

  vec2 a = texelFetch(u_input, kIdx, 0).rg;
  vec2 b = texelFetch(u_input, pIdx, 0).rg;
  vec2 result = topHalf ? a + cmul(w, b) : a - cmul(w, b);
  fragColor = vec4(result, 0.0, 1.0);
}
`;

// --- Inverse-FFT final normalisation (divide by N = paddedW × paddedH), crop to
// the picture, and its colours at the new luminance.
const INV_FINALISE_FS = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_fft;        // RG = complex luminance after IFFT stages
uniform sampler2D u_source;
uniform vec2  u_srcRes;
uniform float u_invN;
${FFT_RECOLOUR_GLSL}
void main() {
  // The picture is in the top-left corner of the padded texture, whose row 0 is
  // the top; the source and the canvas have row 0 at the bottom.
  ivec2 p = ivec2(gl_FragCoord.xy);
  float lum = texelFetch(u_fft, ivec2(p.x, int(u_srcRes.y) - 1 - p.y), 0).r * u_invN;
  vec4 src = texelFetch(u_source, p, 0);
  fragColor = vec4(recolour(src.rgb, lum), src.a);
}
`;

type FFTCache = {
  extract: Program;
  bitrev: Program;
  butterfly: Program;
  finalise: Program;
};
let _cache: FFTCache | null = null;

type ProgramLinker = typeof linkProgram;

export const createFFTProgramCache = (
  gl: WebGL2RenderingContext,
  linker: ProgramLinker = linkProgram,
): FFTCache => {
  const ownedPrograms: Program[] = [];
  const own = (source: string, uniforms: readonly string[]): Program => {
    const program = linker(gl, source, uniforms);
    ownedPrograms.push(program);
    return program;
  };
  try {
    return {
      extract: own(EXTRACT_FS, ["u_source", "u_srcRes", "u_padRes"] as const),
      bitrev: own(BIT_REVERSE_FS, ["u_input", "u_res", "u_axis", "u_logN"] as const),
      butterfly: own(BUTTERFLY_FS, [
        "u_input",
        "u_res",
        "u_axis",
        "u_m",
        "u_halfM",
        "u_sign",
      ] as const),
      finalise: own(INV_FINALISE_FS, ["u_fft", "u_source", "u_srcRes", "u_invN"] as const),
    };
  } catch (error) {
    for (const program of ownedPrograms) {
      try {
        gl.deleteProgram(program.prog);
      } catch {
        /* continue cleanup */
      }
    }
    throw error;
  }
};

const initCache = (gl: WebGL2RenderingContext): FFTCache => {
  if (_cache) return _cache;
  _cache = createFFTProgramCache(gl);
  return _cache;
};

let _stockham: Program | null = null;
const getStockham = (gl: WebGL2RenderingContext): Program => {
  _stockham ??= linkProgram(gl, STOCKHAM_FS, [
    "u_input",
    "u_axis",
    "u_n",
    "u_ns",
    "u_radix",
    "u_sign",
  ] as const);
  return _stockham;
};

// Float texture pool keyed by name. Not part of the shared RGBA8 pool in
// index.ts — the shared pool assumes RGBA8.
type FloatFormat = "rgba32f" | "rg32f" | "rgba16f";
type FloatEntry = {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
  w: number;
  h: number;
  format: FloatFormat;
};
const _floatPool: Record<string, FloatEntry> = {};

const discardFloatTarget = (
  gl: WebGL2RenderingContext,
  texture: WebGLTexture | null,
  framebuffer: WebGLFramebuffer | null,
): void => {
  if (texture) {
    try {
      gl.deleteTexture(texture);
    } catch {
      /* continue cleanup */
    }
  }
  if (framebuffer) {
    try {
      gl.deleteFramebuffer(framebuffer);
    } catch {
      /* context loss */
    }
  }
};

// "rgba16f" is filtered linearly; the 32-bit formats cannot be without an extension.
/** Frees one texture by its name. */
export const releaseFloatTex = (name: string) => {
  const entry = _floatPool[name];
  const gl = getGLCtx()?.gl;
  if (!entry || !gl) return;
  delete _floatPool[name];
  discardFloatTarget(gl, entry.tex, entry.fbo);
};

export const ensureFloatTex = (
  gl: WebGL2RenderingContext,
  name: string,
  w: number,
  h: number,
  format: FloatFormat = "rgba32f",
): FloatEntry | null => {
  const cached = _floatPool[name];
  if (cached && cached.w === w && cached.h === h && cached.format === format) return cached;
  if (cached) {
    delete _floatPool[name];
    discardFloatTarget(gl, cached.tex, cached.fbo);
  }
  let tex: WebGLTexture | null = null;
  let fbo: WebGLFramebuffer | null = null;
  try {
    tex = gl.createTexture();
    fbo = gl.createFramebuffer();
    if (!tex || !fbo) {
      discardFloatTarget(gl, tex, fbo);
      return null;
    }
    gl.bindTexture(gl.TEXTURE_2D, tex);
    if (format === "rg32f") {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, w, h, 0, gl.RG, gl.FLOAT, null);
    } else if (format === "rgba16f") {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, w, h, 0, gl.RGBA, gl.FLOAT, null);
    }
    const filter = format === "rgba16f" ? gl.LINEAR : gl.NEAREST;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      discardFloatTarget(gl, tex, fbo);
      return null;
    }
    const entry = { tex, fbo, w, h, format };
    _floatPool[name] = entry;
    return entry;
  } catch (error) {
    discardFloatTarget(gl, tex, fbo);
    throw error;
  }
};

// Evict float-pool entries whose key starts with `prefix`. Pass no
// argument to flush the entire pool.
export const releaseFloatTextures = (prefix?: string): number => {
  const ctx = getExistingGLCtx();
  if (!ctx) return 0;
  const { gl } = ctx;
  let freed = 0;
  for (const key of Object.keys(_floatPool)) {
    if (prefix && !key.startsWith(prefix)) continue;
    const e = _floatPool[key];
    gl.deleteTexture(e.tex);
    gl.deleteFramebuffer(e.fbo);
    delete _floatPool[key];
    freed++;
  }
  return freed;
};

export const getFloatPoolKeys = (): string[] => Object.keys(_floatPool);

let _floatSupported: boolean | null = null;
export const fft2dAvailable = (): boolean => {
  const ctx = getGLCtx();
  if (!ctx) return false;
  if (_floatSupported !== null) return _floatSupported;
  _floatSupported = !!ctx.gl.getExtension("EXT_color_buffer_float");
  return _floatSupported;
};

export type FFTResult = {
  /** Texture containing the padded frequency-domain data (RG=complex). */
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
  /** Padded width/height (power of 2). */
  paddedW: number;
  paddedH: number;
  /** Original (pre-padding) width/height. */
  srcW: number;
  srcH: number;
  /** log2 of the padded dims. */
  logW: number;
  logH: number;
};

type Target = { tex: WebGLTexture; fbo: WebGLFramebuffer; w: number; h: number };
type Spectrum = { tex: WebGLTexture; fbo: WebGLFramebuffer };
type PingPong = { src: Spectrum; dst: Target; spare: Target };

const pingPong = (gl: WebGL2RenderingContext, w: number, h: number) => {
  const a = ensureFloatTex(gl, "fft2d:ping", w, h, "rg32f");
  const b = ensureFloatTex(gl, "fft2d:pong", w, h, "rg32f");
  return a && b ? { a, b } : null;
};

const bindInput = (gl: WebGL2RenderingContext, program: Program, tex: WebGLTexture) => {
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.uniform1i(program.uniforms.u_input, 0);
};

// Radix of each pass for 2^bits points: 8s, then 4s. Four bits left are 4 x 4
// rather than 8 x 2.
const fftRadices = (bits: number): number[] => {
  const radices: number[] = [];
  let left = bits;
  while (left > 0) {
    const step = left === 4 || left === 2 ? 2 : Math.min(3, left);
    radices.push(1 << step);
    left -= step;
  }
  return radices;
};

// All passes along one axis. The last writes only `outW` x `outH` texels.
const transformAxis = (
  gl: WebGL2RenderingContext,
  state: PingPong,
  axis: 0 | 1,
  sign: 1 | -1,
  outW: number,
  outH: number,
): void => {
  const program = getStockham(gl);
  const vao = getQuadVAO(gl);
  const n = axis === 0 ? state.dst.w : state.dst.h;
  let ns = 1;
  for (const radix of fftRadices(log2Int(n))) {
    const last = ns * radix === n;
    const { src, dst, spare } = state;
    drawPass(
      gl,
      dst,
      last ? outW : dst.w,
      axis === 0 || last ? outH : dst.h,
      program,
      () => {
        bindInput(gl, program, src.tex);
        gl.uniform1i(program.uniforms.u_axis, axis);
        gl.uniform1i(program.uniforms.u_n, n);
        gl.uniform1i(program.uniforms.u_ns, ns);
        gl.uniform1i(program.uniforms.u_radix, radix);
        gl.uniform1f(program.uniforms.u_sign, sign);
      },
      vao,
    );
    state.src = dst;
    state.dst = spare;
    state.spare = dst;
    ns *= radix;
  }
};

const extractLuminance = (
  gl: WebGL2RenderingContext,
  target: Target,
  sourceTex: TexEntry,
  srcW: number,
  srcH: number,
): void => {
  const { extract } = initCache(gl);
  drawPass(
    gl,
    target,
    target.w,
    target.h,
    extract,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sourceTex.tex);
      gl.uniform1i(extract.uniforms.u_source, 0);
      gl.uniform2f(extract.uniforms.u_srcRes, srcW, srcH);
      gl.uniform2f(extract.uniforms.u_padRes, target.w, target.h);
    },
    getQuadVAO(gl),
  );
};

// Run a forward 2D FFT on the luminance of the source canvas. The result has
// the padded size (power of two in each dim), with the DC bin at (0, 0).
export const forwardFFT2D = (
  gl: WebGL2RenderingContext,
  sourceTex: TexEntry,
  srcW: number,
  srcH: number,
): FFTResult | null => {
  if (!fft2dAvailable()) return null;
  const paddedW = nextPow2(srcW);
  const paddedH = nextPow2(srcH);
  const pair = pingPong(gl, paddedW, paddedH);
  if (!pair) return null;
  extractLuminance(gl, pair.a, sourceTex, srcW, srcH);
  const out = forwardFFT2DFromExtract(gl, pair.a, paddedW, paddedH);
  if (!out) return null;
  return {
    tex: out.tex,
    fbo: out.fbo,
    paddedW,
    paddedH,
    srcW,
    srcH,
    logW: log2Int(paddedW),
    logH: log2Int(paddedH),
  };
};

// Run an inverse 2D FFT on a frequency-domain texture (RG=complex, padded
// to pow2). The result still needs to be multiplied by 1/N; `finaliseIFFT`
// does that at the crop step. Give `cropW` and `cropH` when only that much of
// the top-left corner is read, as the last passes can then skip the padding.
export const inverseFFT2D = (
  gl: WebGL2RenderingContext,
  input: { tex: WebGLTexture; fbo: WebGLFramebuffer },
  paddedW: number,
  paddedH: number,
  cropW = paddedW,
  cropH = paddedH,
): FloatEntry | null => {
  if (!fft2dAvailable()) return null;
  const pair = pingPong(gl, paddedW, paddedH);
  if (!pair) return null;
  const { a, b } = pair;
  const first = input.tex === a.tex ? b : a;
  const state: PingPong = { src: input, dst: first, spare: first === a ? b : a };
  transformAxis(gl, state, 1, 1, paddedW, cropH);
  transformAxis(gl, state, 0, 1, cropW, cropH);
  return settled(gl, state, a, input);
};

// A single point needs no pass, so nothing has been written to the pair yet.
const settled = (
  gl: WebGL2RenderingContext,
  state: PingPong,
  target: FloatEntry,
  input: Spectrum,
): FloatEntry => {
  if (state.src !== input) return state.src as FloatEntry;
  if (target.fbo !== input.fbo) {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, input.fbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target.fbo);
    gl.blitFramebuffer(
      0,
      0,
      target.w,
      target.h,
      0,
      0,
      target.w,
      target.h,
      gl.COLOR_BUFFER_BIT,
      gl.NEAREST,
    );
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  return target;
};

// Run forward FFT starting from a pre-extracted float texture. Useful
// for filters that want to pre-process luminance (e.g. homomorphic's
// log(lum)) first. The caller writes a complex image (R=real, G=imag) into a
// padded-size texture, with FFT_PADDING_GLSL beyond the picture.
export const forwardFFT2DFromExtract = (
  gl: WebGL2RenderingContext,
  extracted: { tex: WebGLTexture; fbo: WebGLFramebuffer },
  paddedW: number,
  paddedH: number,
): FloatEntry | null => {
  if (!fft2dAvailable()) return null;
  const pair = pingPong(gl, paddedW, paddedH);
  if (!pair) return null;
  const { a, b } = pair;
  const first = extracted.tex === a.tex ? b : a;
  const state: PingPong = { src: extracted, dst: first, spare: first === a ? b : a };
  transformAxis(gl, state, 0, -1, paddedW, paddedH);
  transformAxis(gl, state, 1, -1, paddedW, paddedH);
  return settled(gl, state, a, extracted);
};

// Run the textbook radix-2 FFT up to a specific pipeline stage — used by the
// Butterfly Plot to visualise intermediate state. Stage numbering:
//   0                 → post-extract (padded spatial luminance)
//   1 … logW          → after that many row butterflies (bit-reverse is
//                       included in stage 1 to match Cooley-Tukey order)
//   logW + k          → after k column butterflies (bit-reverse in the first)
//   logW + logH       → fully-forward FFT (equivalent to forwardFFT2D)
export const forwardFFT2DToStage = (
  gl: WebGL2RenderingContext,
  sourceTex: TexEntry,
  srcW: number,
  srcH: number,
  stopStage: number,
): FFTResult | null => {
  if (!fft2dAvailable()) return null;
  const { bitrev, butterfly } = initCache(gl);
  const vao = getQuadVAO(gl);
  const paddedW = nextPow2(srcW);
  const paddedH = nextPow2(srcH);
  const logW = log2Int(paddedW);
  const logH = log2Int(paddedH);
  const pair = pingPong(gl, paddedW, paddedH);
  if (!pair) return null;
  extractLuminance(gl, pair.a, sourceTex, srcW, srcH);

  let src = pair.a;
  let dst = pair.b;
  const pass = (program: Program, setUniforms: () => void) => {
    drawPass(
      gl,
      dst,
      paddedW,
      paddedH,
      program,
      () => {
        bindInput(gl, program, src.tex);
        gl.uniform2f(program.uniforms.u_res, paddedW, paddedH);
        setUniforms();
      },
      vao,
    );
    [src, dst] = [dst, src];
  };
  for (let stage = 1; stage <= Math.min(stopStage, logW + logH); stage++) {
    const axis = stage <= logW ? 0 : 1;
    const s = axis === 0 ? stage : stage - logW;
    if (s === 1) {
      pass(bitrev, () => {
        gl.uniform1i(bitrev.uniforms.u_axis, axis);
        gl.uniform1i(bitrev.uniforms.u_logN, axis === 0 ? logW : logH);
      });
    }
    pass(butterfly, () => {
      gl.uniform1i(butterfly.uniforms.u_axis, axis);
      gl.uniform1i(butterfly.uniforms.u_m, 1 << s);
      gl.uniform1i(butterfly.uniforms.u_halfM, 1 << (s - 1));
      gl.uniform1f(butterfly.uniforms.u_sign, -1);
    });
  }
  return { tex: src.tex, fbo: src.fbo, paddedW, paddedH, srcW, srcH, logW, logH };
};

// Total pipeline stages for a given padded size — used by Butterfly Plot's
// "which stage" control.
export const fft2dStageCount = (paddedW: number, paddedH: number): number =>
  log2Int(paddedW) + log2Int(paddedH);

// Finalise an IFFT result — divide by N and composite against the source
// RGB (preserving hue) into the GL canvas at srcW × srcH. Caller should
// call `readoutToCanvas` after this.
export const finaliseIFFT = (
  gl: WebGL2RenderingContext,
  ifftResult: FloatEntry,
  sourceTex: TexEntry,
  srcW: number,
  srcH: number,
  paddedW: number,
  paddedH: number,
  targetCanvasW: number,
  targetCanvasH: number,
): void => {
  const cache = initCache(gl);
  const vao = getQuadVAO(gl);
  const invN = 1 / (paddedW * paddedH);

  drawPass(
    gl,
    null,
    targetCanvasW,
    targetCanvasH,
    cache.finalise,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, ifftResult.tex);
      gl.uniform1i(cache.finalise.uniforms.u_fft, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, sourceTex.tex);
      gl.uniform1i(cache.finalise.uniforms.u_source, 1);
      gl.uniform2f(cache.finalise.uniforms.u_srcRes, srcW, srcH);
      gl.uniform1f(cache.finalise.uniforms.u_invN, invN);
    },
    vao,
  );
};

resetWithGL(() => {
  _floatSupported = null;
  for (const name in _floatPool) delete _floatPool[name];
});
