import { frameTurn, frameDepth, updateFrameTexture } from "./frameRing";
import { RANGE, ENUM } from "../constants/controlTypes";
import { cloneCanvas, getBufferIndex, logFilterBackend, logFilterWasmStatus } from "../utils/index";
import { defineFilter } from "./types";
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

const SOURCE = {
  LUMINANCE: "LUMINANCE",
  X: "X",
  Y: "Y",
};

const DIRECTION = {
  BRIGHT_RECENT: "BRIGHT_RECENT",
  BRIGHT_OLDEST: "BRIGHT_OLDEST",
};

const SOURCE_ID: Record<string, number> = { LUMINANCE: 0, X: 1, Y: 2 };

export const optionTypes = {
  depth: {
    type: RANGE,
    range: [4, 30],
    step: 1,
    default: 16,
    desc: "How many frames of history the warp can sample across",
  },
  source: {
    type: ENUM,
    options: [
      { name: "Luminance", value: SOURCE.LUMINANCE },
      { name: "Position X", value: SOURCE.X },
      { name: "Position Y", value: SOURCE.Y },
    ],
    default: SOURCE.LUMINANCE,
    desc: "What drives the per-pixel frame delay",
  },
  direction: {
    type: ENUM,
    // The values say the opposite of what they do. Saved looks hold them, so only the names
    // tell what is shown.
    options: [
      { name: "Bright = oldest", value: DIRECTION.BRIGHT_RECENT },
      { name: "Bright = recent", value: DIRECTION.BRIGHT_OLDEST },
    ],
    default: DIRECTION.BRIGHT_RECENT,
    desc: "Which end of the history bright pixels show, or the right or bottom edge by position",
  },
};

export const defaults = {
  depth: optionTypes.depth.default,
  source: optionTypes.source.default,
  direction: optionTypes.direction.default,
};

const TW_FS = `#version 300 es
precision highp float;
precision highp sampler2DArray;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2DArray u_frames;
uniform vec2  u_res;
uniform int   u_filled;
uniform int   u_head;       // ringHead (next write slot)
uniform int   u_depth;
uniform int   u_source;     // 0 LUMINANCE, 1 X, 2 Y
uniform int   u_invert;     // 1 = bright→recent

void main() {
  vec2 px = v_uv * u_res;
  float x = floor(px.x);
  float y = u_res.y - 1.0 - floor(px.y);

  // Current frame for driving value.
  int newestLayer = ((u_head - 1) % u_depth + u_depth) % u_depth;
  vec4 cur = texture(u_frames, vec3(v_uv, float(newestLayer)));

  float t;
  if (u_source == 1) t = x / max(1.0, u_res.x - 1.0);
  else if (u_source == 2) t = y / max(1.0, u_res.y - 1.0);
  else t = 0.2126 * cur.r + 0.7152 * cur.g + 0.0722 * cur.b;

  if (u_invert == 1) t = 1.0 - t;

  int offset = int(min(float(u_filled - 1), floor(t * float(u_filled - 1) + 0.5)));
  int layer = ((u_head - 1 - offset) % u_depth + u_depth) % u_depth;
  fragColor = texture(u_frames, vec3(v_uv, float(layer)));
}
`;

let _prog: Program | null = null;

const getProg = (gl: WebGL2RenderingContext): Program => {
  if (_prog) return _prog;
  _prog = linkProgram(gl, TW_FS, [
    "u_frames",
    "u_res",
    "u_filled",
    "u_head",
    "u_depth",
    "u_source",
    "u_invert",
  ] as const);
  return _prog;
};

const timeWarpDisplacement = (input: any, options = defaults) => {
  const { source, direction } = options;
  const {
    _frameIndex: frameIndex = 0,
    _chainIndex: place = 0,
    _chainEntryId: entry,
  } = options as {
    _frameIndex?: number;
    _chainIndex?: number;
    _chainEntryId?: string;
  };
  const W = input.width,
    H = input.height;
  const depth = frameDepth("Time-warp Displacement", W, H, options.depth);
  const turn = frameTurn("Time-warp Displacement", W, H, depth, frameIndex, place, 1, entry);
  const invert = direction === DIRECTION.BRIGHT_OLDEST;

  if (glAvailable() && (options as { _webglAcceleration?: boolean })._webglAcceleration !== false) {
    const ctx = getGLCtx();
    if (ctx) {
      const { gl, canvas } = ctx;
      const prog = getProg(gl);
      const vao = getQuadVAO(gl);
      resizeGLCanvas(canvas, W, H);
      const tex = updateFrameTexture(gl, turn, input, W, H, depth);
      if (tex) {
        drawPass(
          gl,
          null,
          W,
          H,
          prog,
          () => {
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
            gl.uniform1i(prog.uniforms.u_frames, 0);
            gl.uniform2f(prog.uniforms.u_res, W, H);
            gl.uniform1i(prog.uniforms.u_filled, turn.count);
            gl.uniform1i(prog.uniforms.u_head, turn.newest + 1 + depth);
            gl.uniform1i(prog.uniforms.u_depth, depth);
            gl.uniform1i(prog.uniforms.u_source, SOURCE_ID[source] ?? 0);
            gl.uniform1i(prog.uniforms.u_invert, invert ? 1 : 0);
          },
          vao,
        );

        const rendered = readoutToCanvas(canvas, W, H);
        if (rendered) {
          turn.commit();
          logFilterBackend(
            "Time-warp Displacement",
            "WebGL2",
            `${source} depth=${depth} filled=${turn.count}`,
          );
          return rendered;
        }
      }
    }
  }

  logFilterWasmStatus("Time-warp Displacement", false, "fallback JS");
  const output = cloneCanvas(input, false);
  const inputCtx = input.getContext("2d");
  const outputCtx = output.getContext("2d");
  if (!inputCtx || !outputCtx) return input;

  const buf = inputCtx.getImageData(0, 0, W, H).data;

  const frames = [buf, ...(turn.read() ?? []).map(({ pixels }) => new Uint8ClampedArray(pixels))];
  const filled = frames.length;
  const outBuf = new Uint8ClampedArray(buf.length);

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = getBufferIndex(x, y, W);
      let t =
        source === SOURCE.X
          ? x / Math.max(1, W - 1)
          : source === SOURCE.Y
            ? y / Math.max(1, H - 1)
            : (0.2126 * buf[i] + 0.7152 * buf[i + 1] + 0.0722 * buf[i + 2]) / 255;

      if (invert) t = 1 - t;

      const frameOffset = Math.min(filled - 1, Math.round(t * (filled - 1)));
      const frame = frames[frameOffset] ?? buf;
      outBuf[i] = frame[i];
      outBuf[i + 1] = frame[i + 1];
      outBuf[i + 2] = frame[i + 2];
      outBuf[i + 3] = frame[i + 3];
    }
  }

  outputCtx.putImageData(new ImageData(outBuf, W, H), 0, 0);
  turn.commit(buf.buffer);
  return output;
};

export default defineFilter({
  name: "Time-warp Displacement",
  func: timeWarpDisplacement,
  optionTypes,
  options: defaults,
  defaults,
  description:
    "Sample different moments from recent history on a per-pixel basis for surreal time-sliced motion warping",
  temporal: true,
});
