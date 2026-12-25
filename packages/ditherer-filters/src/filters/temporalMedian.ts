import { createEntryState } from "../utils/entryState";
import { RANGE } from "../constants/controlTypes";
import { defineFilter, type FilterOptionValues } from "./types";
import { cloneCanvas, logFilterBackend, logFilterWasmStatus } from "../utils/index";
import {
  drawPass,
  getGLCtx,
  getQuadVAO,
  glAvailable,
  linkProgram,
  readoutToCanvas,
  resizeGLCanvas,
  type Program,
} from "../gl/index";

type State = {
  historyFrames: Uint8ClampedArray[];
  historyHead: number;
  historyWidth: number;
  historyHeight: number;
  historyDepth: number;
  lastFrameIndex: number;
  arrTex: WebGLTexture | null;
  arrSize: string;
  glHistoryHead: number;
  glHistoryFilled: number;
  glHistoryW: number;
  glHistoryH: number;
  glHistoryWindow: number;
};
const createState = (): State => ({
  historyFrames: [],
  historyHead: 0,
  historyWidth: 0,
  historyHeight: 0,
  historyDepth: 0,
  lastFrameIndex: -1,
  arrTex: null,
  arrSize: "",
  glHistoryHead: 0,
  glHistoryFilled: 0,
  glHistoryW: 0,
  glHistoryH: 0,
  glHistoryWindow: 0,
});
const stateOf = createEntryState(createState, ({ arrTex }) => {
  if (arrTex) getGLCtx()?.gl.deleteTexture(arrTex);
});
// That of the entry which is drawn now.
let state = createState();

const resetHistory = (width: number, height: number, depth: number) => {
  state.historyFrames = [];
  state.historyHead = 0;
  state.historyWidth = width;
  state.historyHeight = height;
  state.historyDepth = depth;
};

const insertionSort = (values: number[], length: number) => {
  for (let i = 1; i < length; i++) {
    const value = values[i];
    let j = i - 1;
    while (j >= 0 && values[j] > value) {
      values[j + 1] = values[j];
      j--;
    }
    values[j + 1] = value;
  }
};

const medianFromHistory = (
  frames: Uint8ClampedArray[],
  filled: number,
  pixelIndex: number,
  scratch: number[],
) => {
  for (let i = 0; i < filled; i++) {
    scratch[i] = frames[i][pixelIndex];
  }
  insertionSort(scratch, filled);
  return scratch[Math.floor(filled * 0.5)];
};

export const optionTypes = {
  windowSize: {
    type: RANGE,
    range: [3, 9],
    step: 2,
    default: 5,
    desc: "How many recent frames participate in the temporal median consensus",
  },
};

export const defaults = {
  windowSize: optionTypes.windowSize.default,
};

type TemporalMedianOptions = FilterOptionValues & {
  windowSize?: number;
  _frameIndex?: number;
  _webglAcceleration?: boolean;
};

// One TEXTURE_2D_ARRAY with 9 layers holds the recent frames; each frame we
// texSubImage3D into the (head % N) layer and sample all `filled` layers in
// the shader to take a per-pixel, per-channel median.
const MAX_WINDOW = 9;
const TMED_FS = `#version 300 es
precision highp float;
precision highp sampler2DArray;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2DArray u_frames;
uniform int  u_filled;
uniform int  u_latest;

void sortInPlace(inout float v[${MAX_WINDOW}], int n) {
  for (int i = 1; i < ${MAX_WINDOW}; i++) {
    if (i >= n) break;
    float x = v[i];
    int j = i - 1;
    for (int k = 0; k < ${MAX_WINDOW}; k++) {
      if (j < 0) break;
      if (v[j] <= x) break;
      v[j + 1] = v[j];
      j--;
    }
    v[j + 1] = x;
  }
}

void main() {
  float vr[${MAX_WINDOW}];
  float vg[${MAX_WINDOW}];
  float vb[${MAX_WINDOW}];
  float a = 0.0;
  for (int i = 0; i < ${MAX_WINDOW}; i++) {
    if (i >= u_filled) break;
    vec4 s = texture(u_frames, vec3(v_uv, float(i)));
    vr[i] = s.r;
    vg[i] = s.g;
    vb[i] = s.b;
    if (i == u_latest) a = s.a;
  }
  sortInPlace(vr, u_filled);
  sortInPlace(vg, u_filled);
  sortInPlace(vb, u_filled);
  int mid = u_filled / 2;
  // GLSL array[int] — use pick loop to dodge driver quirks on arbitrary index.
  float r = 0.0, g = 0.0, b = 0.0;
  for (int i = 0; i < ${MAX_WINDOW}; i++) {
    if (i == mid) { r = vr[i]; g = vg[i]; b = vb[i]; }
  }
  fragColor = vec4(r, g, b, a);
}
`;

type Cache = { prog: Program };
let _cache: Cache | null = null;

const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  const prog = linkProgram(gl, TMED_FS, ["u_frames", "u_filled", "u_latest"] as const);
  _cache = { prog };
  return _cache;
};

const ensureArrayTex = (gl: WebGL2RenderingContext, w: number, h: number) => {
  const size = `${w}x${h}`;
  if (state.arrTex && state.arrSize === size) return state.arrTex;
  if (state.arrTex) gl.deleteTexture(state.arrTex);
  const tex = gl.createTexture();
  if (!tex) return null;
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage3D(
    gl.TEXTURE_2D_ARRAY,
    0,
    gl.RGBA8,
    w,
    h,
    MAX_WINDOW,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    null,
  );
  state.arrTex = tex;
  state.arrSize = size;
  return tex;
};

// Persistent upload state for the array texture.

const temporalMedian = (input: any, options: TemporalMedianOptions = defaults) => {
  state = stateOf(options);
  const windowSize = Math.min(
    MAX_WINDOW,
    Math.max(3, Math.round(Number(options.windowSize ?? defaults.windowSize))),
  );
  const frameIndex = Number(options._frameIndex ?? 0);
  const W = input.width;
  const H = input.height;

  if (glAvailable() && options._webglAcceleration !== false) {
    const ctx = getGLCtx();
    if (ctx) {
      const { gl, canvas } = ctx;
      const cache = initCache(gl);
      const vao = getQuadVAO(gl);
      resizeGLCanvas(canvas, W, H);
      const frames = ensureArrayTex(gl, W, H);
      if (frames) {
        const restartedAnimation = frameIndex === 0 && state.lastFrameIndex > 0;
        if (
          state.glHistoryW !== W ||
          state.glHistoryH !== H ||
          state.glHistoryWindow !== windowSize ||
          restartedAnimation
        ) {
          state.glHistoryW = W;
          state.glHistoryH = H;
          state.glHistoryWindow = windowSize;
          state.glHistoryHead = 0;
          state.glHistoryFilled = 0;
        }
        state.lastFrameIndex = frameIndex;

        // The shader reads the first `filled` layers, so the ring is only as long as the window.
        const layer = state.glHistoryHead % windowSize;
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, frames);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texSubImage3D(
          gl.TEXTURE_2D_ARRAY,
          0,
          0,
          0,
          layer,
          W,
          H,
          1,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          input as TexImageSource,
        );
        state.glHistoryHead++;
        state.glHistoryFilled = Math.min(state.glHistoryFilled + 1, windowSize);
        const filled = state.glHistoryFilled;

        drawPass(
          gl,
          null,
          W,
          H,
          cache.prog,
          () => {
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D_ARRAY, frames);
            gl.uniform1i(cache.prog.uniforms.u_frames, 0);
            gl.uniform1i(cache.prog.uniforms.u_filled, filled);
            gl.uniform1i(cache.prog.uniforms.u_latest, layer);
          },
          vao,
        );

        const rendered = readoutToCanvas(canvas, W, H);
        if (rendered) {
          logFilterBackend("Time Median", "WebGL2", `window=${windowSize} filled=${filled}`);
          return rendered;
        }
      }
    }
  }

  logFilterWasmStatus("Time Median", false, "fallback JS");
  const output = cloneCanvas(input, false);
  const inputCtx = input.getContext("2d");
  const outputCtx = output.getContext("2d");
  if (!inputCtx || !outputCtx) return input;

  const source = inputCtx.getImageData(0, 0, W, H).data;
  const restartedAnimation = frameIndex === 0 && state.lastFrameIndex > 0;

  if (
    state.historyWidth !== W ||
    state.historyHeight !== H ||
    state.historyDepth !== windowSize ||
    restartedAnimation
  ) {
    resetHistory(W, H, windowSize);
  }
  state.lastFrameIndex = frameIndex;

  state.historyFrames[state.historyHead % windowSize] = new Uint8ClampedArray(source);
  state.historyHead += 1;

  const filled = Math.min(state.historyHead, windowSize);
  const activeFrames = state.historyFrames.slice(0, filled);
  const outBuf = new Uint8ClampedArray(source.length);
  const scratchR = new Array<number>(filled);
  const scratchG = new Array<number>(filled);
  const scratchB = new Array<number>(filled);

  for (let i = 0; i < source.length; i += 4) {
    outBuf[i] = medianFromHistory(activeFrames, filled, i, scratchR);
    outBuf[i + 1] = medianFromHistory(activeFrames, filled, i + 1, scratchG);
    outBuf[i + 2] = medianFromHistory(activeFrames, filled, i + 2, scratchB);
    outBuf[i + 3] = source[i + 3];
  }

  outputCtx.putImageData(new ImageData(outBuf, W, H), 0, 0);
  return output;
};

export default defineFilter({
  name: "Time Median",
  func: temporalMedian,
  optionTypes,
  options: defaults,
  defaults,
  description:
    "Take the per-pixel median across recent frames to suppress brief motion and flicker while preserving stable structure",
  temporal: true,
});
