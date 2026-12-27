import { resetWithGL } from "../gl/lifetime";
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

const MAX_BYTES = 256 * 1024 * 1024; // cap on the array texture, 30 frames of 1080p

/** The recent frames, for each place in the chain. */
const ringBufs = new Map<number, { frames: Uint8ClampedArray[]; head: number; size: string }>();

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
    options: [
      { name: "Bright = recent", value: DIRECTION.BRIGHT_RECENT },
      { name: "Bright = oldest", value: DIRECTION.BRIGHT_OLDEST },
    ],
    default: DIRECTION.BRIGHT_RECENT,
    desc: "How the driver maps into older or newer history",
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
uniform int   u_invert;     // 1 = bright→oldest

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

type Ring = {
  tex: WebGLTexture;
  /** Width, height and depth that the texture was made with. */
  size: string;
  head: number;
  filled: number;
  lastFrame: number;
};
const rings = new Map<number, Ring>();

const ringFor = (
  gl: WebGL2RenderingContext,
  place: number,
  frame: number,
  w: number,
  h: number,
  depth: number,
): Ring | null => {
  // A ring is large, so let go of those of filters that have left the chain.
  for (const [at, { tex, lastFrame }] of rings)
    if (at !== place && Math.abs(frame - lastFrame) > 1) {
      gl.deleteTexture(tex);
      rings.delete(at);
    }
  const size = `${w}x${h}x${depth}`;
  const kept = rings.get(place);
  if (kept && kept.size === size) {
    if (frame === 0) kept.head = kept.filled = 0;
    kept.lastFrame = frame;
    return kept;
  }
  if (kept) gl.deleteTexture(kept.tex);
  rings.delete(place);
  const tex = gl.createTexture();
  if (!tex) return null;
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, w, h, depth, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  const ring = { tex, size, head: 0, filled: 0, lastFrame: frame };
  rings.set(place, ring);
  return ring;
};

const timeWarpDisplacement = (input: any, options = defaults) => {
  const { source, direction } = options;
  const { _frameIndex: frameIndex = 0, _chainIndex: place = 0 } = options as {
    _frameIndex?: number;
    _chainIndex?: number;
  };
  const W = input.width,
    H = input.height;
  const depth = Math.min(options.depth, Math.max(2, Math.floor(MAX_BYTES / (W * H * 4))));
  const invert = direction === DIRECTION.BRIGHT_OLDEST;

  if (glAvailable() && (options as { _webglAcceleration?: boolean })._webglAcceleration !== false) {
    const ctx = getGLCtx();
    if (ctx) {
      const { gl, canvas } = ctx;
      const prog = getProg(gl);
      const vao = getQuadVAO(gl);
      resizeGLCanvas(canvas, W, H);
      const ring = ringFor(gl, place, frameIndex, W, H, depth);
      if (ring) {
        const layer = ring.head % depth;
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, ring.tex);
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
        ring.head++;
        ring.filled = Math.min(ring.filled + 1, depth);

        drawPass(
          gl,
          null,
          W,
          H,
          prog,
          () => {
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D_ARRAY, ring.tex);
            gl.uniform1i(prog.uniforms.u_frames, 0);
            gl.uniform2f(prog.uniforms.u_res, W, H);
            gl.uniform1i(prog.uniforms.u_filled, ring.filled);
            gl.uniform1i(prog.uniforms.u_head, ring.head);
            gl.uniform1i(prog.uniforms.u_depth, depth);
            gl.uniform1i(prog.uniforms.u_source, SOURCE_ID[source] ?? 0);
            gl.uniform1i(prog.uniforms.u_invert, invert ? 1 : 0);
          },
          vao,
        );

        const rendered = readoutToCanvas(canvas, W, H);
        if (rendered) {
          logFilterBackend(
            "Time-warp Displacement",
            "WebGL2",
            `${source} depth=${depth} filled=${ring.filled}`,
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

  const size = `${W}x${H}x${depth}`;
  let ring = ringBufs.get(place);
  if (!ring || ring.size !== size || frameIndex === 0) {
    ring = { frames: [], head: 0, size };
    ringBufs.set(place, ring);
  }
  const { frames } = ring;
  frames[ring.head % depth] = new Uint8ClampedArray(buf);
  ring.head++;
  const { head } = ring;
  const filled = Math.min(head, depth);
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
      const frame = frames[(((head - 1 - frameOffset) % depth) + depth) % depth] || buf;
      outBuf[i] = frame[i];
      outBuf[i + 1] = frame[i + 1];
      outBuf[i + 2] = frame[i + 2];
      outBuf[i + 3] = frame[i + 3];
    }
  }

  outputCtx.putImageData(new ImageData(outBuf, W, H), 0, 0);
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

resetWithGL(() => {
  rings.clear();
});
