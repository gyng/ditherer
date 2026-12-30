import { frameTurn, frameDepth, updateFrameTexture } from "./frameRing";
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
  _chainEntryId?: string;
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

const slitScan = (input: any, options: SlitScanOptions = defaults) => {
  const direction = String(options.direction ?? defaults.direction);
  const reverse = Boolean(options.reverse ?? defaults.reverse);
  const scanLine = String(options.scanLine ?? defaults.scanLine);
  const frameIndex = Number(options._frameIndex ?? 0);
  const W = input.width,
    H = input.height;
  const depth = frameDepth("Slit Scan", W, H, Number(options.depth ?? defaults.depth));
  const ctx = getGLCtx();
  if (!ctx) return glUnavailableStub(W, H);

  const { gl, canvas } = ctx;
  const prog = getProg(gl);
  const vao = getQuadVAO(gl);
  resizeGLCanvas(canvas, W, H);

  const turn = frameTurn(
    "Slit Scan",
    W,
    H,
    depth,
    frameIndex,
    options._chainIndex ?? 0,
    1,
    options._chainEntryId,
  );
  const { newest: layer, count } = turn;
  const tex = updateFrameTexture(gl, turn, input, W, H, depth);
  if (!tex) return glUnavailableStub(W, H);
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
      gl.uniform1i(prog.uniforms.u_filled, count);
      gl.uniform1i(prog.uniforms.u_capacity, depth);
      gl.uniform1i(prog.uniforms.u_head, layer + 1);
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
    turn.commit();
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
