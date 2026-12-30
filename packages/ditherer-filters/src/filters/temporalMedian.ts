import { frameTurn, updateFrameTexture } from "./frameRing";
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
  _chainIndex?: number;
  _chainEntryId?: string;
  _webglAcceleration?: boolean;
};

// One TEXTURE_2D_ARRAY with up to 9 layers holds the recent frames; each frame we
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

const temporalMedian = (input: any, options: TemporalMedianOptions = defaults) => {
  const windowSize = Math.min(
    MAX_WINDOW,
    Math.max(3, Math.round(Number(options.windowSize ?? defaults.windowSize))),
  );
  const frameIndex = Number(options._frameIndex ?? 0);
  const W = input.width;
  const H = input.height;
  const turn = frameTurn(
    "Time Median",
    W,
    H,
    windowSize,
    frameIndex,
    options._chainIndex ?? 0,
    1,
    options._chainEntryId,
  );

  if (glAvailable() && options._webglAcceleration !== false) {
    const ctx = getGLCtx();
    if (ctx) {
      const { gl, canvas } = ctx;
      const cache = initCache(gl);
      const vao = getQuadVAO(gl);
      resizeGLCanvas(canvas, W, H);
      const frames = updateFrameTexture(gl, turn, input, W, H, windowSize);
      if (frames) {
        const { newest: layer, count: filled } = turn;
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
          turn.commit();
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
  const activeFrames = [
    source,
    ...(turn.read() ?? []).map(({ pixels }) => new Uint8ClampedArray(pixels)),
  ];
  const filled = activeFrames.length;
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
  turn.commit(source.buffer);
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
