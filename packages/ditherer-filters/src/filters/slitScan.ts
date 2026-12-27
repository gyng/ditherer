import { resetWithGL } from "../gl/lifetime";
import { RANGE, ENUM, BOOL } from "../constants/controlTypes";
import { defineFilter, type FilterOptionValues } from "./types";
import { logFilterBackend } from "../utils/index";
import {
  drawPass,
  getGLCtx,
  getQuadVAO,
  glUnavailableStub,
  linkProgram,
  readoutToCanvas,
  resizeGLCanvas,
  type Program,
} from "../gl/index";

const DIR = { HORIZONTAL: "HORIZONTAL", VERTICAL: "VERTICAL" };
const SCAN = { CENTER: "CENTER", LEFT: "LEFT", RIGHT: "RIGHT" };
const MAX_BYTES = 128 * 1024 * 1024; // cap on the array texture, 16 frames of 1080p

export const optionTypes = {
  direction: {
    type: ENUM,
    options: [
      { name: "Horizontal (columns = time)", value: DIR.HORIZONTAL },
      { name: "Vertical (rows = time)", value: DIR.VERTICAL },
    ],
    default: DIR.HORIZONTAL,
    desc: "Whether columns or rows represent time slices",
  },
  depth: {
    type: RANGE,
    range: [2, 60],
    step: 1,
    default: 30,
    desc: "Frames of history to scan across",
  },
  reverse: { type: BOOL, default: false, desc: "Flip the time direction" },
  scanLine: {
    type: ENUM,
    options: [
      { name: "Center", value: SCAN.CENTER },
      { name: "Left / Top", value: SCAN.LEFT },
      { name: "Right / Bottom", value: SCAN.RIGHT },
    ],
    default: SCAN.CENTER,
    desc: "Where the present is. Time runs back from there.",
  },
};

export const defaults = {
  direction: optionTypes.direction.default,
  depth: optionTypes.depth.default,
  reverse: optionTypes.reverse.default,
  scanLine: optionTypes.scanLine.default,
};

type SlitScanOptions = FilterOptionValues & {
  direction?: string;
  depth?: number;
  reverse?: boolean;
  scanLine?: string;
  _frameIndex?: number;
  _chainIndex?: number;
};

const FS = `#version 300 es
precision highp float;
precision highp sampler2DArray;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2DArray u_frames;
uniform int u_filled;
uniform int u_capacity;
uniform int u_head;       // next-write index modulo capacity
uniform int u_horizontal; // 1 horizontal, 0 vertical
uniform int u_reverse;
uniform int u_live;       // where the newest slice is: 0 start, 1 centre, 2 end
uniform vec2 u_resolution;

void main() {
  if (u_filled <= 0) { fragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  float slicePos = u_horizontal == 1 ? floor(v_uv.x * u_resolution.x) : floor(v_uv.y * u_resolution.y);
  float slices   = u_horizontal == 1 ? u_resolution.x : u_resolution.y;
  float along = slicePos / max(1.0, slices - 1.0);
  if (u_horizontal == 0) along = 1.0 - along;
  float age = u_live == 0 ? along : u_live == 2 ? 1.0 - along : abs(along * 2.0 - 1.0);
  if (u_reverse == 1) age = 1.0 - age;
  int idx = int(floor(age * float(u_filled - 1) + 0.5));
  // Newest layer = (head - 1) mod capacity. Reading idx frames back:
  int newest = (u_head - 1 + u_capacity) - (((u_head - 1 + u_capacity) / u_capacity) * u_capacity);
  int layerSigned = newest - idx;
  int layer = (layerSigned + u_capacity * 64) - (((layerSigned + u_capacity * 64) / u_capacity) * u_capacity);
  fragColor = texture(u_frames, vec3(v_uv, float(layer)));
}
`;

let _prog: Program | null = null;

type Ring = {
  tex: WebGLTexture;
  /** Width, height and depth that the texture was made with. */
  size: string;
  head: number;
  filled: number;
  lastFrame: number;
};
/** The recent frames, for each place in the chain. */
const rings = new Map<number, Ring>();

const getProg = (gl: WebGL2RenderingContext): Program => {
  if (_prog) return _prog;
  _prog = linkProgram(gl, FS, [
    "u_frames",
    "u_filled",
    "u_capacity",
    "u_head",
    "u_horizontal",
    "u_reverse",
    "u_live",
    "u_resolution",
  ] as const);
  return _prog;
};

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

const slitScan = (input: any, options: SlitScanOptions = defaults) => {
  const direction = String(options.direction ?? defaults.direction);
  const reverse = Boolean(options.reverse ?? defaults.reverse);
  const scanLine = String(options.scanLine ?? defaults.scanLine);
  let depth = Number(options.depth ?? defaults.depth);
  const frameIndex = Number(options._frameIndex ?? 0);
  const W = input.width,
    H = input.height;

  const bytesPerFrame = W * H * 4;
  const maxDepth = Math.max(2, Math.floor(MAX_BYTES / bytesPerFrame));
  depth = Math.min(Math.max(2, Math.round(depth)), maxDepth);

  const ctx = getGLCtx();
  if (!ctx) return glUnavailableStub(W, H);

  const { gl, canvas } = ctx;
  const prog = getProg(gl);
  const vao = getQuadVAO(gl);
  resizeGLCanvas(canvas, W, H);

  const ring = ringFor(gl, options._chainIndex ?? 0, frameIndex, W, H, depth);
  if (!ring) return glUnavailableStub(W, H);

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
      gl.uniform1i(prog.uniforms.u_filled, ring.filled);
      gl.uniform1i(prog.uniforms.u_capacity, depth);
      gl.uniform1i(prog.uniforms.u_head, ring.head);
      gl.uniform1i(prog.uniforms.u_horizontal, direction === DIR.HORIZONTAL ? 1 : 0);
      gl.uniform1i(prog.uniforms.u_reverse, reverse ? 1 : 0);
      gl.uniform1i(
        prog.uniforms.u_live,
        scanLine === SCAN.LEFT ? 0 : scanLine === SCAN.RIGHT ? 2 : 1,
      );
      gl.uniform2f(prog.uniforms.u_resolution, W, H);
    },
    vao,
  );

  const rendered = readoutToCanvas(canvas, W, H);
  if (rendered) {
    logFilterBackend("Slit Scan", "WebGL2", `dir=${direction} depth=${depth}`);
    return rendered;
  }
  return glUnavailableStub(W, H);
};

export default defineFilter({
  name: "Slit Scan",
  func: slitScan,
  optionTypes,
  options: defaults,
  defaults,
  description: "Each column/row shows a different point in time — surreal temporal stretching",
  temporal: true,
  requiresGL: true,
});

resetWithGL(() => {
  rings.clear();
});
