import { resetWithGL } from "../gl/lifetime";
import { ACTION, RANGE, PALETTE } from "../constants/controlTypes";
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
import { defineFilter } from "./types";
import { applyPalettePassToCanvas, paletteIsIdentity } from "../palettes/backend";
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
  jitterX: {
    type: RANGE,
    range: [0, 100],
    default: 4,
    desc: "Maximum horizontal pixel displacement per row",
  },
  jitterXSpread: {
    type: RANGE,
    range: [0, 5],
    default: 0.5,
    step: 0.1,
    desc: "How much horizontal jitter carries over to the next row",
  },
  jitterY: {
    type: RANGE,
    range: [0, 100],
    default: 0,
    desc: "Maximum vertical pixel displacement per column",
  },
  jitterYSpread: {
    type: RANGE,
    range: [0, 5],
    default: 0.5,
    step: 0.1,
    desc: "How much vertical jitter carries over to the next column",
  },
  animSpeed: {
    type: RANGE,
    rate: true,
    range: [1, 30],
    step: 1,
    default: 12,
    desc: "Preview animation frame rate",
  },
  animate: {
    type: ACTION,
    label: "Animate",
    toggle: true,
    desc: "Start or stop frame-varying row and column jitter",
    action: (actions: any, inputCanvas: any, _filterFunc: any, options: any) => {
      if (actions.isAnimating()) {
        actions.stopAnimLoop();
      } else {
        actions.startAnimLoop(inputCanvas, options.animSpeed || 12);
      }
    },
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette and quantization" },
};

export const defaults = {
  jitterX: optionTypes.jitterX.default,
  jitterXSpread: optionTypes.jitterXSpread.default,
  jitterY: optionTypes.jitterY.default,
  jitterYSpread: optionTypes.jitterYSpread.default,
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

// The offsets are worked out on the CPU, as each carries over to the next, and
// uploaded in pixels: R moves a column up or down, G moves a row sideways.
const JITTER_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_source;
uniform sampler2D u_maps;
uniform vec2  u_res;

void main() {
  ivec2 size = ivec2(u_res);
  ivec2 p = ivec2(v_uv * u_res);
  p.y = size.y - 1 - p.y;
  int dy = int(texelFetch(u_maps, ivec2(p.x, 0), 0).r);
  int dx = int(texelFetch(u_maps, ivec2(p.y, 0), 0).g);
  ivec2 from = (p + ivec2(dx, dy)) % size;
  fragColor = texelFetch(u_source, ivec2(from.x, size.y - 1 - from.y), 0);
}
`;

type Cache = { prog: Program; mapTex: WebGLTexture | null; mapLen: number };
let _cache: Cache | null = null;
const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    prog: linkProgram(gl, JITTER_FS, ["u_source", "u_maps", "u_res"] as const),
    mapTex: null,
    mapLen: 0,
  };
  return _cache;
};

const ensureMapTex = (gl: WebGL2RenderingContext, cache: Cache, len: number) => {
  if (cache.mapTex && cache.mapLen === len) return cache.mapTex;
  if (cache.mapTex) gl.deleteTexture(cache.mapTex);
  const tex = gl.createTexture();
  if (!tex) return null;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, len, 1, 0, gl.RG, gl.FLOAT, null);
  cache.mapTex = tex;
  cache.mapLen = len;
  return tex;
};

export function jitterOffsets(
  W: number,
  H: number,
  frameIndex: number,
  options: Pick<typeof defaults, "jitterX" | "jitterY" | "jitterXSpread" | "jitterYSpread">,
) {
  const { jitterX, jitterXSpread, jitterY, jitterYSpread } = options;
  // Build both jitter maps — sequential dependency forces CPU.
  const rng = mulberry32(frameIndex * 7919 + 31337);
  const jitterYMap = new Int32Array(W);
  const jitterXMap = new Int32Array(H);
  // A spread above one amplifies the carry exponentially. Wrap it before
  // a float texture loses single-pixel precision or an integer overflows.
  const limit = 2 ** 24;
  let jitterFactor = 0;
  for (let i = 0; i < W; i++) {
    jitterFactor += rng() * jitterY;
    if (jitterFactor >= limit) jitterFactor %= H;
    jitterYMap[i] = Math.round(jitterFactor) % H;
    jitterFactor *= jitterYSpread;
  }
  jitterFactor = 0;
  for (let i = 0; i < H; i++) {
    jitterFactor += rng() * jitterX;
    if (jitterFactor >= limit) jitterFactor %= W;
    jitterXMap[i] = Math.round(jitterFactor) % W;
    jitterFactor *= jitterXSpread;
  }

  return { jitterXMap, jitterYMap };
}

const jitterFilter = (input: any, options = defaults) => {
  const { jitterX, jitterY, palette } = options;
  const frameIndex = (options as { _frameIndex?: number })._frameIndex || 0;
  const W = input.width;
  const H = input.height;

  const { jitterXMap, jitterYMap } = jitterOffsets(W, H, frameIndex, options);

  if (glAvailable() && (options as { _webglAcceleration?: boolean })._webglAcceleration !== false) {
    const ctx = getGLCtx();
    if (ctx) {
      const { gl, canvas } = ctx;
      const cache = initCache(gl);
      const vao = getQuadVAO(gl);
      resizeGLCanvas(canvas, W, H);
      const sourceTex = ensureTexture(gl, "jitter:source", W, H);
      uploadSourceTexture(gl, sourceTex, input);

      const mapLen = Math.max(W, H);
      const mapTex = ensureMapTex(gl, cache, mapLen);
      if (mapTex) {
        const offsets = new Float32Array(mapLen * 2);
        for (let i = 0; i < W; i++) offsets[i * 2] = jitterYMap[i];
        for (let i = 0; i < H; i++) offsets[i * 2 + 1] = jitterXMap[i];
        gl.bindTexture(gl.TEXTURE_2D, mapTex);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, mapLen, 1, gl.RG, gl.FLOAT, offsets);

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
            gl.bindTexture(gl.TEXTURE_2D, mapTex);
            gl.uniform1i(cache.prog.uniforms.u_maps, 1);
            gl.uniform2f(cache.prog.uniforms.u_res, W, H);
          },
          vao,
        );

        const rendered = readoutToCanvas(canvas, W, H);
        if (rendered) {
          const identity = paletteIsIdentity(palette);
          const out = identity ? rendered : applyPalettePassToCanvas(rendered, W, H, palette);
          if (out) {
            logFilterBackend(
              "Jitter",
              "WebGL2",
              `x=${jitterX} y=${jitterY}${identity ? "" : "+palettePass"}`,
            );
            return out;
          }
        }
      }
    }
  }

  logFilterWasmStatus("Jitter", false, "fallback JS");
  const output = cloneCanvas(input, false);
  const inputCtx = input.getContext("2d");
  const outputCtx = output.getContext("2d");
  if (!inputCtx || !outputCtx) return input;

  const buf = inputCtx.getImageData(0, 0, W, H).data;
  const outBuf = new Uint8ClampedArray(buf.length);

  for (let x = 0; x < W; x += 1) {
    for (let y = 0; y < H; y += 1) {
      const i = getBufferIndex(x, y, W);
      const jI = getBufferIndex((x + jitterXMap[y]) % W, (y + jitterYMap[x]) % H, W);

      const pixel = rgba(buf[jI], buf[jI + 1], buf[jI + 2], buf[jI + 3]);
      const color = paletteGetColor(palette, pixel, palette.options, false);
      fillBufferPixel(outBuf, i, color[0], color[1], color[2], color[3]);
    }
  }

  outputCtx.putImageData(new ImageData(outBuf, output.width, output.height), 0, 0);
  return output;
};

export default defineFilter({
  name: "Jitter",
  func: jitterFilter,
  options: defaults,
  optionTypes,
  defaults,
  temporal: true,
});

resetWithGL(() => {
  _cache = null;
});
