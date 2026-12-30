import { resetWithGL } from "../gl/lifetime";
import { ACTION, RANGE, BOOL, PALETTE } from "../constants/controlTypes";
import { defineFilter, type FilterOptionValues } from "./types";
import { nearest } from "../palettes/index";
import {
  cloneCanvas,
  fillBufferPixel,
  getBufferIndex,
  rgba,
  paletteGetColor,
  logFilterBackend,
  logFilterWasmStatus,
} from "../utils/index";
import { applyPalettePassToCanvas, paletteIsIdentity } from "../palettes/backend";
import {
  normalizeBooleanOption,
  normalizePaletteOption,
  normalizeRangeOption,
} from "../utils/filterOptions";
import {
  drawPass,
  ensureTexture,
  getGLCtx,
  getQuadVAO,
  glAvailable,
  linkProgram,
  readoutToCanvas,
  resizeGLCanvas,
  uploadSourceTexture,
  type Program,
} from "../gl/index";

export const optionTypes = {
  noiseAmount: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.5,
    desc: "Strength of the snow",
  },
  barHeight: {
    type: RANGE,
    range: [1, 100],
    step: 1,
    default: 20,
    desc: "Height of horizontal noise bars in pixels",
  },
  barIntensity: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.6,
    desc: "Extra snow energy inside horizontal noise bands",
  },
  verticalHold: {
    type: RANGE,
    range: [0, 50],
    step: 1,
    default: 0,
    rate: true,
    desc: "How far the picture rolls with each frame, with the black bar that lies between two pictures",
  },
  ghosting: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.3,
    desc: "Strength of delayed multipath ghost echoes",
  },
  ghostDelay: {
    type: RANGE,
    range: [1, 60],
    step: 1,
    default: 10,
    desc: "Horizontal delay (px) of the first ghost echo",
  },
  color: { type: BOOL, default: false, desc: "Use color noise instead of monochrome" },
  persistence: {
    type: RANGE,
    range: [0, 0.5],
    step: 0.05,
    default: 0,
    desc: "Blend previous frame's noise — bright dots linger like real CRT static",
  },
  animSpeed: {
    type: RANGE,
    rate: true,
    range: [1, 30],
    step: 1,
    default: 15,
    desc: "How often to redraw an animated still",
  },
  animate: {
    type: ACTION,
    label: "Animate",
    toggle: true,
    action: (actions: any, inputCanvas: any, _filterFunc: any, options: any) => {
      if (actions.isAnimating()) {
        actions.stopAnimLoop();
      } else {
        actions.startAnimLoop(inputCanvas, options.animSpeed || 15);
      }
    },
    desc: "Keeps running the filter, so that it moves on a still image too",
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette and quantization" },
};

export const defaults = {
  noiseAmount: optionTypes.noiseAmount.default,
  barHeight: optionTypes.barHeight.default,
  barIntensity: optionTypes.barIntensity.default,
  verticalHold: optionTypes.verticalHold.default,
  ghosting: optionTypes.ghosting.default,
  ghostDelay: optionTypes.ghostDelay.default,
  color: optionTypes.color.default,
  persistence: optionTypes.persistence.default,
  animSpeed: optionTypes.animSpeed.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

const mulberry32 = (seed: number) => {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

type AnalogStaticOptions = FilterOptionValues & {
  noiseAmount?: number;
  barHeight?: number;
  barIntensity?: number;
  verticalHold?: number;
  ghosting?: number;
  ghostDelay?: number;
  color?: boolean;
  persistence?: number;
  animSpeed?: number;
  palette?: {
    options?: FilterOptionValues;
  } & Record<string, unknown>;
  _frameIndex?: number;
  _prevOutput?: Uint8ClampedArray | null;
  _webglAcceleration?: boolean;
};

// Shader mirrors the JS path behaviourally. Noise bands raise the per-pixel
// snow variance inside drifting horizontal bands (not a DC brightness shift);
// ghosting composites a few attenuated, delay-shifted full-RGB echoes of the
// image (multipath), with the delay controllable via u_ghostDelay. Both are
// seeded from frameIndex; persistence blends with the previous output texture.
const AS_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_source;
uniform sampler2D u_prev;
uniform vec2  u_res;
uniform int   u_hasPrev;
uniform float u_noiseAmount;
uniform float u_barHeight;
uniform float u_barIntensity;
uniform float u_roll;
uniform float u_total;
uniform vec2  u_grain;
uniform float u_ghosting;
uniform float u_ghostDelay;
uniform int   u_color;
uniform float u_persistence;
uniform float u_seed;
uniform float u_frameIndex;
uniform float u_levels;

float hash(vec2 p, float s) {
  vec3 q = fract(p.xyx * 0.1031 + s);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

// Snow passes the same 4.2 MHz band as the picture. So along a line it has 442 values at the most,
// however many pixels there are, and down the screen one for each line.
float grain(float at, float line, float s) {
  return hash(vec2(at, line), s) + hash(vec2(at + 31.0, line + 57.0), s) - 1.0;
}
float snow(float x, float y, float s) {
  float at = x * u_grain.x;
  float line = floor(y * u_grain.y);
  return mix(grain(floor(at), line, s), grain(floor(at) + 1.0, line, s), fract(at)) * 1.73;
}

vec4 samplePx4(float sx, float sy) {
  float cx = clamp(floor(sx), 0.0, u_res.x - 1.0);
  float cy = clamp(floor(sy), 0.0, u_res.y - 1.0);
  vec2 uv = vec2((cx + 0.5) / u_res.x, 1.0 - (cy + 0.5) / u_res.y);
  return texture(u_source, uv);
}

vec3 samplePx(float sx, float sy) {
  return samplePx4(sx, sy).rgb;
}

void main() {
  vec2 px = v_uv * u_res;
  float x = floor(px.x);
  float y = u_res.y - 1.0 - floor(px.y);

  // Of the 525 lines in a picture 45 are blank. They show when the set loses its vertical hold.
  float srcY = mod(y - u_roll + u_total, u_total);

  vec4 baseS = samplePx4(x, srcY);
  vec3 c = baseS.rgb;
  float outA = baseS.a;   // preserve source alpha (out.a = src.a)

  // Multipath ghosting: a few attenuated, delay-shifted full-RGB echoes.
  if (u_ghosting > 0.0) {
    float delay = max(u_ghostDelay, 1.0);
    float g1 = u_ghosting * 0.5;
    float g2 = u_ghosting * 0.25;
    float g3 = u_ghosting * 0.125;
    vec3 e1 = samplePx(x - delay,       srcY);
    vec3 e2 = samplePx(x - delay * 2.0, srcY);
    vec3 e3 = samplePx(x - delay * 3.0, srcY);
    c = c * (1.0 - (g1 + g2 + g3)) + e1 * g1 + e2 * g2 + e3 * g3;
  }

  if (srcY >= u_res.y) c = vec3(0.0);

  // Noise bands: drifting horizontal bands of ELEVATED per-pixel snow variance
  // (not a DC luminance offset). Band pattern scrolls over frames.
  float barDrift = u_frameIndex * 1.5;
  float barId = floor((y + barDrift) / max(u_barHeight, 1.0));
  float barA = clamp((hash(vec2(barId, 7.0), 1.0) - 0.6) / 0.4, 0.0, 1.0);
  float amp = u_noiseAmount + u_barIntensity * barA;

  if (amp > 0.0) {
    if (u_color == 1) {
      // Parts of one, as the hash drops whole numbers. A set finds color in the noise near the
      // color carrier, which holds a fifth of the detail.
      float i = snow(x * 0.2, y, u_seed + 0.43) * 0.6;
      float q = snow(x * 0.2, y, u_seed + 0.71) * 0.6;
      c += (snow(x, y, u_seed + 0.17) + vec3(0.956 * i + 0.621 * q, -0.272 * i - 0.647 * q,
        -1.106 * i + 1.703 * q)) * amp;
    } else {
      c += snow(x, y, u_seed) * amp;
    }
  }

  vec3 rgb = clamp(c, 0.0, 1.0);

  if (u_persistence > 0.0 && u_hasPrev == 1) {
    vec4 prev = texture(u_prev, vec2((x + 0.5) / u_res.x, 1.0 - (y + 0.5) / u_res.y));
    rgb = rgb * (1.0 - u_persistence) + prev.rgb * u_persistence;
  }

  if (u_levels > 1.5) {
    float q = u_levels - 1.0;
    rgb = floor(rgb * q + 0.5) / q;
  }
  fragColor = vec4(rgb, outA);
}
`;

type Cache = {
  prog: Program;
  prevTex: WebGLTexture | null;
  prevBuf: Uint8ClampedArray | null;
  w: number;
  h: number;
};
let _cache: Cache | null = null;
const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  const prog = linkProgram(gl, AS_FS, [
    "u_source",
    "u_prev",
    "u_res",
    "u_hasPrev",
    "u_noiseAmount",
    "u_barHeight",
    "u_barIntensity",
    "u_roll",
    "u_total",
    "u_grain",
    "u_ghosting",
    "u_ghostDelay",
    "u_color",
    "u_persistence",
    "u_seed",
    "u_frameIndex",
    "u_levels",
  ] as const);
  _cache = { prog, prevTex: null, prevBuf: null, w: 0, h: 0 };
  return _cache;
};

const ensurePrevTex = (gl: WebGL2RenderingContext, cache: Cache, w: number, h: number) => {
  if (cache.prevTex && cache.w === w && cache.h === h) return cache.prevTex;
  if (cache.prevTex) gl.deleteTexture(cache.prevTex);
  const tex = gl.createTexture();
  if (!tex) return null;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  cache.prevTex = tex;
  cache.prevBuf = null;
  cache.w = w;
  cache.h = h;
  return tex;
};

export function staticSettings(options: AnalogStaticOptions, width: number, height: number) {
  const noiseAmount = normalizeRangeOption(options.noiseAmount, defaults.noiseAmount, 0, 1);
  const barHeight = normalizeRangeOption(options.barHeight, defaults.barHeight, 1, 100, true);
  const barIntensity = normalizeRangeOption(options.barIntensity, defaults.barIntensity, 0, 1);
  const verticalHold = normalizeRangeOption(options.verticalHold, defaults.verticalHold, 0, 50);
  const ghosting = normalizeRangeOption(options.ghosting, defaults.ghosting, 0, 1);
  const ghostDelay = normalizeRangeOption(options.ghostDelay, defaults.ghostDelay, 1, 60, true);
  const colorNoise = normalizeBooleanOption(options.color, defaults.color);
  const persistence = normalizeRangeOption(options.persistence, defaults.persistence, 0, 0.5);
  const palette = normalizePaletteOption(options.palette, defaults.palette);
  const frameIndex = normalizeRangeOption(options._frameIndex, 0, 0, Number.MAX_SAFE_INTEGER, true);
  const prevOutput = options._prevOutput ?? null;

  const total = Math.round((height * 525) / 480);
  const roll = Math.round(verticalHold * frameIndex) % total;

  const seed = ((frameIndex * 7919 + 31337) % 1000000) * 0.001;
  return {
    noiseAmount,
    barHeight,
    barIntensity,
    ghosting,
    ghostDelay,
    colorNoise,
    persistence,
    palette,
    frameIndex,
    prevOutput,
    roll,
    total,
    // 4.2 MHz over the 52.66 µs of a line.
    grainX: Math.min(1, 442 / width),
    grainY: Math.min(1, 480 / height),
    seed,
  };
}
const analogStatic = (input: any, options: AnalogStaticOptions = defaults) => {
  const {
    noiseAmount,
    barHeight,
    barIntensity,
    ghosting,
    ghostDelay,
    colorNoise,
    persistence,
    palette,
    frameIndex,
    prevOutput,
    roll,
    total,
    grainX,
    grainY,
    seed,
  } = staticSettings(options, input.width, input.height);
  const W = input.width;
  const H = input.height;
  if (glAvailable() && options._webglAcceleration !== false) {
    const ctx = getGLCtx();
    if (ctx) {
      const { gl, canvas } = ctx;
      const cache = initCache(gl);
      const vao = getQuadVAO(gl);
      resizeGLCanvas(canvas, W, H);
      const sourceTex = ensureTexture(gl, "analogStatic:source", W, H);
      uploadSourceTexture(gl, sourceTex, input);

      const prevTex = ensurePrevTex(gl, cache, W, H);
      const hasPrev = !!(prevOutput && prevTex && prevOutput.length === W * H * 4);
      if (hasPrev && prevTex && prevOutput) {
        if (!cache.prevBuf || cache.prevBuf.length !== prevOutput.length) {
          cache.prevBuf = new Uint8ClampedArray(prevOutput.length);
        }
        cache.prevBuf.set(prevOutput);
        gl.bindTexture(gl.TEXTURE_2D, prevTex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, cache.prevBuf);
      }

      drawPass(
        gl,
        null,
        W,
        H,
        cache.prog,
        () => {
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, sourceTex.tex);
          gl.uniform1i(cache.prog.uniforms.u_source, 0);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, prevTex);
          gl.uniform1i(cache.prog.uniforms.u_prev, 1);
          gl.uniform2f(cache.prog.uniforms.u_res, W, H);
          gl.uniform1i(cache.prog.uniforms.u_hasPrev, hasPrev ? 1 : 0);
          gl.uniform1f(cache.prog.uniforms.u_noiseAmount, noiseAmount);
          gl.uniform1f(cache.prog.uniforms.u_barHeight, Math.max(1, barHeight));
          gl.uniform1f(cache.prog.uniforms.u_barIntensity, barIntensity);
          gl.uniform1f(cache.prog.uniforms.u_roll, roll);
          gl.uniform1f(cache.prog.uniforms.u_total, total);
          gl.uniform2f(cache.prog.uniforms.u_grain, grainX, grainY);
          gl.uniform1f(cache.prog.uniforms.u_ghosting, ghosting);
          gl.uniform1f(cache.prog.uniforms.u_ghostDelay, Math.max(1, ghostDelay));
          gl.uniform1i(cache.prog.uniforms.u_color, colorNoise ? 1 : 0);
          gl.uniform1f(cache.prog.uniforms.u_persistence, persistence);
          gl.uniform1f(cache.prog.uniforms.u_seed, seed);
          gl.uniform1f(cache.prog.uniforms.u_frameIndex, frameIndex);
          const identity = paletteIsIdentity(palette);
          const pOpts = (palette as { options?: { levels?: number } }).options;
          gl.uniform1f(cache.prog.uniforms.u_levels, identity ? (pOpts?.levels ?? 256) : 256);
        },
        vao,
      );

      const rendered = readoutToCanvas(canvas, W, H);
      if (rendered) {
        const identity = paletteIsIdentity(palette);
        const out = identity ? rendered : applyPalettePassToCanvas(rendered, W, H, palette);
        if (out) {
          logFilterBackend(
            "Analog Static",
            "WebGL2",
            `noise=${noiseAmount}${identity ? "" : "+palettePass"}`,
          );
          return out;
        }
      }
    }
  }

  logFilterWasmStatus("Analog Static", false, "fallback JS");
  const output = cloneCanvas(input, false);
  const inputCtx = input.getContext("2d");
  const outputCtx = output.getContext("2d");
  if (!inputCtx || !outputCtx) return input;

  const buf = inputCtx.getImageData(0, 0, W, H).data;
  const outBuf = new Uint8ClampedArray(buf.length);

  const rng = mulberry32(frameIndex * 7919 + 31337);

  const barH = Math.max(1, barHeight);
  // Per-row extra snow amplitude: drifting horizontal bands of ELEVATED noise
  // variance rather than a flat DC luminance offset. The band pattern is stable
  // per band id and scrolls downward over frames, so a fixed frame is invariant.
  const barDrift = frameIndex * 1.5;
  const barBoost = new Float32Array(H);
  for (let y = 0; y < H; y++) {
    const barId = Math.floor((y + barDrift) / barH);
    const barRng = mulberry32(Math.imul(barId, 0x9e3779b1));
    const barA = Math.max(0, Math.min(1, (barRng() - 0.6) / 0.4));
    barBoost[y] = barIntensity * barA;
  }

  const g1 = ghosting * 0.5;
  const g2 = ghosting * 0.25;
  const g3 = ghosting * 0.125;
  const gKeep = 1 - (g1 + g2 + g3);
  const hasPrev = persistence > 0 && !!prevOutput && prevOutput.length === buf.length;
  const keep = persistence;
  const fresh = 1 - persistence;

  // One line of band-limited snow for each channel, as in the shader.
  const snow = [new Float32Array(W), new Float32Array(W), new Float32Array(W)];
  const drawSnow = (line: Float32Array, step: number) => {
    const values = Float32Array.from(
      { length: Math.ceil(W * step) + 2 },
      () => (rng() + rng() - 1) * 1.73,
    );
    for (let x = 0; x < W; x++) {
      const at = Math.floor(x * step);
      const part = x * step - at;
      line[x] = values[at] * (1 - part) + values[at + 1] * part;
    }
  };
  let lastLine = -1;

  for (let y = 0; y < H; y++) {
    const srcY = (y - roll + total) % total;
    const amp = noiseAmount + barBoost[y];
    const blank = srcY >= H;
    const line = Math.floor(y * grainY);
    if (line !== lastLine && amp > 0) {
      lastLine = line;
      drawSnow(snow[0], grainX);
      if (colorNoise) {
        drawSnow(snow[1], grainX * 0.2);
        drawSnow(snow[2], grainX * 0.2);
      }
    }

    for (let x = 0; x < W; x++) {
      const si = getBufferIndex(x, Math.min(srcY, H - 1), W);
      const di = getBufferIndex(x, y, W);

      let r = buf[si];
      let g = buf[si + 1];
      let b = buf[si + 2];

      // Multipath ghosting: attenuated, delay-shifted full-RGB echoes.
      if (blank) {
        r = 0;
        g = 0;
        b = 0;
      } else if (ghosting > 0) {
        const e1 = getBufferIndex(Math.max(0, x - ghostDelay), srcY, W);
        const e2 = getBufferIndex(Math.max(0, x - ghostDelay * 2), srcY, W);
        const e3 = getBufferIndex(Math.max(0, x - ghostDelay * 3), srcY, W);
        r = Math.round(r * gKeep + buf[e1] * g1 + buf[e2] * g2 + buf[e3] * g3);
        g = Math.round(g * gKeep + buf[e1 + 1] * g1 + buf[e2 + 1] * g2 + buf[e3 + 1] * g3);
        b = Math.round(b * gKeep + buf[e1 + 2] * g1 + buf[e2 + 2] * g2 + buf[e3 + 2] * g3);
      }

      if (amp > 0) {
        if (colorNoise) {
          const n = snow[0][x];
          const i = snow[1][x] * 0.6;
          const q = snow[2][x] * 0.6;
          const add = (value: number, noise: number) =>
            Math.max(0, Math.min(255, Math.round(value + noise * amp * 255)));
          r = add(r, n + 0.956 * i + 0.621 * q);
          g = add(g, n - 0.272 * i - 0.647 * q);
          b = add(b, n - 1.106 * i + 1.703 * q);
        } else {
          const n = snow[0][x] * amp * 255;
          r = Math.max(0, Math.min(255, Math.round(r + n)));
          g = Math.max(0, Math.min(255, Math.round(g + n)));
          b = Math.max(0, Math.min(255, Math.round(b + n)));
        }
      }

      // Persistence blends with the previous frame BEFORE quantization, so a
      // reduced-level palette stays on-palette (matching the GL path).
      if (hasPrev) {
        const p = prevOutput as Uint8ClampedArray;
        r = Math.round(r * fresh + p[di] * keep);
        g = Math.round(g * fresh + p[di + 1] * keep);
        b = Math.round(b * fresh + p[di + 2] * keep);
      }

      const c = paletteGetColor(palette, rgba(r, g, b, 255), palette.options, false);
      fillBufferPixel(outBuf, di, c[0], c[1], c[2], buf[si + 3]);
    }
  }

  outputCtx.putImageData(new ImageData(outBuf, W, H), 0, 0);
  return output;
};

export default defineFilter({
  history: { prevOutput: true },
  name: "Analog Static",
  func: analogStatic,
  optionTypes,
  options: defaults,
  defaults,
  temporal: true,
});

resetWithGL(() => {
  _cache = null;
});
