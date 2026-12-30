import { ENUM, PALETTE, RANGE } from "../constants/controlTypes";
import { nearest } from "../palettes/index";
import {
  cloneCanvas,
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

const ALGORITHM = { SCALE2X: "SCALE2X", EAGLE: "EAGLE", NEAREST: "NEAREST" };
const ALGO_ID: Record<string, number> = { SCALE2X: 0, EAGLE: 1, NEAREST: 2 };

export const optionTypes = {
  algorithm: {
    type: ENUM,
    options: [
      { name: "Scale2x", value: ALGORITHM.SCALE2X },
      { name: "Eagle", value: ALGORITHM.EAGLE },
      { name: "Nearest", value: ALGORITHM.NEAREST },
    ],
    default: ALGORITHM.SCALE2X,
    desc: "Pixel-art upscaling algorithm",
  },
  pixelSize: {
    type: RANGE,
    range: [1, 32],
    step: 1,
    default: 4,
    desc: "Size of the picture's pixels. Anything above 1 makes pixel art of a photo first; leave 1 for real pixel art",
  },
  tolerance: {
    type: RANGE,
    range: [0, 0.5],
    step: 0.01,
    default: 0.08,
    desc: "How different two colors can be and still count as the same line",
    visibleWhen: (opts: any) => opts.algorithm !== ALGORITHM.NEAREST,
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette and quantization" },
};

export const defaults = {
  algorithm: optionTypes.algorithm.default,
  pixelSize: optionTypes.pixelSize.default,
  tolerance: optionTypes.tolerance.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

// The picture with each square of `size` pixels averaged into one.
const reduce = (buf: Uint8ClampedArray, W: number, H: number, size: number) => {
  const width = Math.ceil(W / size);
  const height = Math.ceil(H / size);
  if (size === 1) return { buf, width, height };
  const small = new Uint8ClampedArray(width * height * 4);
  for (let gy = 0; gy < height; gy++) {
    for (let gx = 0; gx < width; gx++) {
      let r = 0,
        g = 0,
        b = 0,
        a = 0,
        count = 0;
      for (let y = gy * size; y < Math.min(H, (gy + 1) * size); y++) {
        for (let x = gx * size; x < Math.min(W, (gx + 1) * size); x++) {
          const i = getBufferIndex(x, y, W);
          r += buf[i] * buf[i + 3];
          g += buf[i + 1] * buf[i + 3];
          b += buf[i + 2] * buf[i + 3];
          a += buf[i + 3];
          count++;
        }
      }
      const o = (gy * width + gx) * 4;
      if (a > 0) {
        small[o] = r / a;
        small[o + 1] = g / a;
        small[o + 2] = b / a;
      }
      small[o + 3] = a / count;
    }
  }
  return { buf: small, width, height };
};

const copyPixel = (
  outBuf: Uint8ClampedArray,
  di: number,
  srcBuf: Uint8ClampedArray,
  si: number,
) => {
  outBuf[di] = srcBuf[si];
  outBuf[di + 1] = srcBuf[si + 1];
  outBuf[di + 2] = srcBuf[si + 2];
  outBuf[di + 3] = srcBuf[si + 3];
};

// Averages each square of u_size pixels into one pixel.
const REDUCE_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_source;
uniform vec2  u_res;
uniform vec2  u_grid;
uniform int   u_size;

void main() {
  vec2 cell = floor(v_uv * u_grid);
  cell.y = u_grid.y - 1.0 - cell.y;
  vec4 sum = vec4(0.0);
  float count = 0.0;
  for (int y = 0; y < 32; y++) {
    if (y >= u_size) break;
    for (int x = 0; x < 32; x++) {
      if (x >= u_size) break;
      vec2 at = cell * float(u_size) + vec2(x, y);
      if (at.x >= u_res.x || at.y >= u_res.y) break;
      vec4 c = texture(u_source, vec2((at.x + 0.5) / u_res.x, 1.0 - (at.y + 0.5) / u_res.y));
      sum += vec4(c.rgb * c.a, c.a);
      count += 1.0;
    }
  }
  fragColor = vec4(sum.a > 0.0 ? sum.rgb / sum.a : vec3(0.0), sum.a / count);
}
`;

// Output is 2× input dims. For each output pixel, identify the pixel of the
// pixel art and the quadrant (0..3), then apply Scale2x/Eagle rules by
// sampling its neighbours.
const UPSCALE_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_source;
uniform vec2  u_inRes;     // pixel art dims
uniform float u_size;      // size of its pixels in the source
uniform float u_tolerance;
uniform vec2  u_outRes;    // 2× source
uniform int   u_algo;      // 0 SCALE2X, 1 EAGLE, 2 NEAREST

vec4 samplePx(float x, float y) {
  float cx = clamp(floor(x), 0.0, u_inRes.x - 1.0);
  float cy = clamp(floor(y), 0.0, u_inRes.y - 1.0);
  vec2 uv = vec2((cx + 0.5) / u_inRes.x, 1.0 - (cy + 0.5) / u_inRes.y);
  return texture(u_source, uv);
}

bool eq(vec4 a, vec4 b) {
  // With alpha, or a black outline would count as the empty space around it.
  vec4 d = abs(a - b);
  // Half a byte more, as stored colors are rounded.
  return max(max(d.r, d.a), max(d.g, d.b)) <= u_tolerance + 0.5 / 255.0;
}

void main() {
  vec2 px = v_uv * u_outRes;
  // Quarters of the art's pixels.
  float ox = floor(floor(px.x) / u_size);
  float oy = floor((u_outRes.y - 1.0 - floor(px.y)) / u_size);

  float ix = floor(ox * 0.5);
  float iy = floor(oy * 0.5);
  int qx = int(mod(ox, 2.0));  // 0 = left, 1 = right
  int qy = int(mod(oy, 2.0));  // 0 = top, 1 = bottom

  vec4 P = samplePx(ix, iy);

  if (u_algo == 2) {
    fragColor = P;
    return;
  }

  if (u_algo == 0) {
    vec4 A = samplePx(ix, iy - 1.0);
    vec4 B = samplePx(ix - 1.0, iy);
    vec4 C = samplePx(ix + 1.0, iy);
    vec4 D = samplePx(ix, iy + 1.0);
    vec4 pick = P;
    if (qx == 0 && qy == 0) {
      if (eq(A, B) && !eq(A, C) && !eq(B, D)) pick = A;
    } else if (qx == 1 && qy == 0) {
      if (eq(A, C) && !eq(A, B) && !eq(C, D)) pick = A;
    } else if (qx == 0 && qy == 1) {
      if (eq(B, D) && !eq(A, B) && !eq(C, D)) pick = B;
    } else {
      if (eq(C, D) && !eq(A, C) && !eq(B, D)) pick = C;
    }
    fragColor = pick;
    return;
  }

  // EAGLE
  vec4 TL = samplePx(ix - 1.0, iy - 1.0);
  vec4 T  = samplePx(ix,       iy - 1.0);
  vec4 TR = samplePx(ix + 1.0, iy - 1.0);
  vec4 L  = samplePx(ix - 1.0, iy      );
  vec4 R  = samplePx(ix + 1.0, iy      );
  vec4 BL = samplePx(ix - 1.0, iy + 1.0);
  vec4 Bo = samplePx(ix,       iy + 1.0);
  vec4 BR = samplePx(ix + 1.0, iy + 1.0);
  vec4 pick = P;
  if (qx == 0 && qy == 0) { if (eq(T, L) && eq(T, TL)) pick = T; }
  else if (qx == 1 && qy == 0) { if (eq(T, R) && eq(T, TR)) pick = T; }
  else if (qx == 0 && qy == 1) { if (eq(Bo, L) && eq(Bo, BL)) pick = Bo; }
  else { if (eq(Bo, R) && eq(Bo, BR)) pick = Bo; }
  fragColor = pick;
}
`;

type Cache = { reduce: Program; up: Program };
let _cache: Cache | null = null;
const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    reduce: linkProgram(gl, REDUCE_FS, ["u_source", "u_res", "u_grid", "u_size"] as const),
    up: linkProgram(gl, UPSCALE_FS, [
      "u_source",
      "u_inRes",
      "u_outRes",
      "u_size",
      "u_tolerance",
      "u_algo",
    ] as const),
  };
  return _cache;
};

const scale2x = (input: any, options = defaults) => {
  const { algorithm, palette } = options;
  const size = Math.max(1, Math.min(32, Math.round(options.pixelSize ?? 1)));
  const tolerance = Math.max(0, options.tolerance ?? 0);
  const W = input.width,
    H = input.height;
  const oW = W * 2,
    oH = H * 2;

  if (glAvailable() && (options as { _webglAcceleration?: boolean })._webglAcceleration !== false) {
    const ctx = getGLCtx();
    if (ctx) {
      const { gl, canvas } = ctx;
      const cache = initCache(gl);
      const vao = getQuadVAO(gl);
      resizeGLCanvas(canvas, oW, oH);
      const sourceTex = ensureTexture(gl, "scale2x:source", W, H);
      uploadSourceTexture(gl, sourceTex, input);

      const gridW = Math.ceil(W / size),
        gridH = Math.ceil(H / size);
      let art = sourceTex;
      if (size > 1) {
        art = ensureTexture(gl, "scale2x:art", gridW, gridH);
        drawPass(
          gl,
          art,
          gridW,
          gridH,
          cache.reduce,
          () => {
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, sourceTex.tex);
            gl.uniform1i(cache.reduce.uniforms.u_source, 0);
            gl.uniform2f(cache.reduce.uniforms.u_res, W, H);
            gl.uniform2f(cache.reduce.uniforms.u_grid, gridW, gridH);
            gl.uniform1i(cache.reduce.uniforms.u_size, size);
          },
          vao,
        );
      }

      drawPass(
        gl,
        null,
        oW,
        oH,
        cache.up,
        () => {
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, art.tex);
          gl.uniform1i(cache.up.uniforms.u_source, 0);
          gl.uniform2f(cache.up.uniforms.u_inRes, gridW, gridH);
          gl.uniform1f(cache.up.uniforms.u_size, size);
          gl.uniform1f(cache.up.uniforms.u_tolerance, tolerance);
          gl.uniform2f(cache.up.uniforms.u_outRes, oW, oH);
          gl.uniform1i(cache.up.uniforms.u_algo, ALGO_ID[algorithm] ?? 0);
        },
        vao,
      );

      const rendered = readoutToCanvas(canvas, oW, oH);
      if (rendered) {
        const identity = paletteIsIdentity(palette);
        const out = identity ? rendered : applyPalettePassToCanvas(rendered, oW, oH, palette);
        if (out) {
          logFilterBackend(
            "Pixel Art Upscale",
            "WebGL2",
            `${algorithm}${identity ? "" : "+palettePass"}`,
          );
          return out;
        }
      }
    }
  }

  logFilterWasmStatus("Pixel Art Upscale", false, "fallback JS");
  const inputCtx = input.getContext("2d");
  if (!inputCtx) return input;

  const {
    buf,
    width: gridW,
    height: gridH,
  } = reduce(inputCtx.getImageData(0, 0, W, H).data, W, H, size);
  const colorsEqual = (i: number, j: number) =>
    Math.max(
      Math.abs(buf[i] - buf[j]),
      Math.abs(buf[i + 1] - buf[j + 1]),
      Math.abs(buf[i + 2] - buf[j + 2]),
      Math.abs(buf[i + 3] - buf[j + 3]),
    ) <=
    tolerance * 255 + 0.5;

  const output = cloneCanvas(input, false);
  output.width = oW;
  output.height = oH;
  const outputCtx = output.getContext("2d");
  if (!outputCtx) return input;

  const upW = gridW * 2,
    upH = gridH * 2;
  const up = new Uint8ClampedArray(upW * upH * 4);

  const getIdx = (x: number, y: number) =>
    getBufferIndex(Math.max(0, Math.min(gridW - 1, x)), Math.max(0, Math.min(gridH - 1, y)), gridW);

  for (let y = 0; y < gridH; y++) {
    for (let x = 0; x < gridW; x++) {
      const P = getIdx(x, y);
      const ox = x * 2,
        oy = y * 2;
      const d0 = (oy * upW + ox) * 4;
      const d1 = (oy * upW + ox + 1) * 4;
      const d2 = ((oy + 1) * upW + ox) * 4;
      const d3 = ((oy + 1) * upW + ox + 1) * 4;

      if (algorithm === ALGORITHM.NEAREST) {
        copyPixel(up, d0, buf, P);
        copyPixel(up, d1, buf, P);
        copyPixel(up, d2, buf, P);
        copyPixel(up, d3, buf, P);
      } else if (algorithm === ALGORITHM.SCALE2X) {
        const A = getIdx(x, y - 1),
          B = getIdx(x - 1, y),
          C = getIdx(x + 1, y),
          D = getIdx(x, y + 1);
        copyPixel(
          up,
          d0,
          buf,
          colorsEqual(A, B) && !colorsEqual(A, C) && !colorsEqual(B, D) ? A : P,
        );
        copyPixel(
          up,
          d1,
          buf,
          colorsEqual(A, C) && !colorsEqual(A, B) && !colorsEqual(C, D) ? A : P,
        );
        copyPixel(
          up,
          d2,
          buf,
          colorsEqual(B, D) && !colorsEqual(A, B) && !colorsEqual(C, D) ? B : P,
        );
        copyPixel(
          up,
          d3,
          buf,
          colorsEqual(C, D) && !colorsEqual(A, C) && !colorsEqual(B, D) ? C : P,
        );
      } else {
        const TL = getIdx(x - 1, y - 1),
          T = getIdx(x, y - 1),
          TR = getIdx(x + 1, y - 1);
        const L = getIdx(x - 1, y),
          R = getIdx(x + 1, y);
        const BL = getIdx(x - 1, y + 1),
          Bo = getIdx(x, y + 1),
          BR = getIdx(x + 1, y + 1);
        copyPixel(up, d0, buf, colorsEqual(T, L) && colorsEqual(T, TL) ? T : P);
        copyPixel(up, d1, buf, colorsEqual(T, R) && colorsEqual(T, TR) ? T : P);
        copyPixel(up, d2, buf, colorsEqual(Bo, L) && colorsEqual(Bo, BL) ? Bo : P);
        copyPixel(up, d3, buf, colorsEqual(Bo, R) && colorsEqual(Bo, BR) ? Bo : P);
      }
    }
  }

  for (let i = 0; i < up.length; i += 4) {
    const color = paletteGetColor(
      palette,
      rgba(up[i], up[i + 1], up[i + 2], up[i + 3]),
      palette.options,
      false,
    );
    up[i] = color[0];
    up[i + 1] = color[1];
    up[i + 2] = color[2];
  }

  const outBuf = new Uint8ClampedArray(oW * oH * 4);
  for (let y = 0; y < oH; y++) {
    for (let x = 0; x < oW; x++) {
      const from = (Math.floor(y / size) * upW + Math.floor(x / size)) * 4;
      copyPixel(outBuf, (y * oW + x) * 4, up, from);
    }
  }

  outputCtx.putImageData(new ImageData(outBuf, oW, oH), 0, 0);
  return output;
};

export default defineFilter({
  name: "Pixel Art Upscale",
  func: scale2x,
  optionTypes,
  options: defaults,
  defaults,
});
