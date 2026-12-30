import { frameDepth, frameTurn, updateFrameTexture } from "./frameRing";
import { RANGE } from "../constants/controlTypes";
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

export const optionTypes = {
  bands: {
    type: RANGE,
    range: [2, 20],
    step: 1,
    default: 8,
    desc: "Number of horizontal bands shown with different time offsets",
  },
  framesPerBand: {
    type: RANGE,
    range: [1, 10],
    step: 1,
    default: 3,
    desc: "How many frames older each band becomes than the one above it",
  },
};

export const defaults = {
  bands: optionTypes.bands.default,
  framesPerBand: optionTypes.framesPerBand.default,
};

type PovBandsOptions = FilterOptionValues & {
  bands?: number;
  framesPerBand?: number;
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
uniform int   u_filled;
uniform int   u_capacity;
uniform int   u_head;
uniform int   u_bands;
uniform int   u_framesPerBand;
uniform vec2  u_resolution;

void main() {
  if (u_filled <= 0) { fragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  // Share the rows out, as rounding the height of a band up could lose the last ones.
  int height = int(u_resolution.y);
  int row = height - 1 - int(floor(v_uv.y * u_resolution.y));
  int band = row * u_bands / height;
  int frameOffset = min(u_filled - 1, band * u_framesPerBand);
  int newest = (u_head - 1 + u_capacity) - (((u_head - 1 + u_capacity) / u_capacity) * u_capacity);
  int layerSigned = newest - frameOffset;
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
    "u_bands",
    "u_framesPerBand",
    "u_resolution",
  ] as const);
  return _prog;
};

const povBands = (input: any, options: PovBandsOptions = defaults) => {
  const bands = Math.max(2, Math.round(Number(options.bands ?? defaults.bands)));
  const framesPerBand = Math.max(
    1,
    Math.round(Number(options.framesPerBand ?? defaults.framesPerBand)),
  );
  const frameIndex = Number(options._frameIndex ?? 0);
  const W = input.width,
    H = input.height;

  const depth = frameDepth("POV Bands", W, H, bands * framesPerBand);
  const turn = frameTurn(
    "POV Bands",
    W,
    H,
    depth,
    frameIndex,
    options._chainIndex ?? 0,
    1,
    options._chainEntryId,
  );

  const ctx = getGLCtx();
  if (!ctx) return glUnavailableStub(W, H);

  const { gl, canvas } = ctx;
  const prog = getProg(gl);
  const vao = getQuadVAO(gl);
  resizeGLCanvas(canvas, W, H);

  const arrTex = updateFrameTexture(gl, turn, input, W, H, depth);
  if (!arrTex) return glUnavailableStub(W, H);

  drawPass(
    gl,
    null,
    W,
    H,
    prog,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, arrTex);
      gl.uniform1i(prog.uniforms.u_frames, 0);
      gl.uniform1i(prog.uniforms.u_filled, turn.count);
      gl.uniform1i(prog.uniforms.u_capacity, depth);
      gl.uniform1i(prog.uniforms.u_head, turn.newest + 1);
      gl.uniform1i(prog.uniforms.u_bands, bands);
      gl.uniform1i(prog.uniforms.u_framesPerBand, framesPerBand);
      gl.uniform2f(prog.uniforms.u_resolution, W, H);
    },
    vao,
  );

  const rendered = readoutToCanvas(canvas, W, H);
  if (rendered) {
    turn.commit();
    logFilterBackend("POV Bands", "WebGL2", `bands=${bands} fpb=${framesPerBand}`);
    return rendered;
  }
  return glUnavailableStub(W, H);
};

export default defineFilter({
  name: "POV Bands",
  func: povBands,
  optionTypes,
  options: defaults,
  defaults,
  description:
    "Split the frame into horizontal bands that each show a different recent moment in time",
  temporal: true,
  requiresGL: true,
});
