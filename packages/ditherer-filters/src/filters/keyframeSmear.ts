import { createEntryState } from "../utils/entryState";
import { chainSlot } from "../utils/simulation";
import { RANGE } from "../constants/controlTypes";
import { defineFilter, type FilterOptionValues } from "./types";
import { logFilterBackend } from "../utils/index";
import {
  drawPass,
  ensureTexture,
  getGLCtx,
  getQuadVAO,
  glUnavailableStub,
  linkProgram,
  readoutToCanvas,
  releasePooledTexture,
  resizeGLCanvas,
  uploadSourceTexture,
  type Program,
  type TexEntry,
} from "../gl/index";

export const optionTypes = {
  keyframeInterval: {
    type: RANGE,
    range: [2, 30],
    step: 1,
    default: 8,
    desc: "How many frames pass before a new keyframe is captured",
  },
  smear: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.65,
    desc: "How strongly the held keyframe drags into the in-between frames",
  },
};

export const defaults = {
  keyframeInterval: optionTypes.keyframeInterval.default,
  smear: optionTypes.smear.default,
};

type KeyframeSmearOptions = FilterOptionValues & {
  keyframeInterval?: number;
  smear?: number;
  _frameIndex?: number;
};

const FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform sampler2D u_keyframe;
uniform float u_smearMix;

void main() {
  fragColor = mix(texture(u_source, v_uv), texture(u_keyframe, v_uv), u_smearMix);
}
`;

let _prog: Program | null = null;
type State = {
  intervalCache: number;
  framesSinceCapture: number;
  lastKey: TexEntry | null;
};
const createState = (): State => ({
  intervalCache: 0,
  framesSinceCapture: 0,
  lastKey: null,
});
const stateOf = createEntryState(createState, (_, slot) => {
  releasePooledTexture(`keyframeSmear:keyframe:${slot}`);
});
// That of the entry which is drawn now.
let state = createState();

const getProg = (gl: WebGL2RenderingContext): Program => {
  if (_prog) return _prog;
  _prog = linkProgram(gl, FS, ["u_source", "u_keyframe", "u_smearMix"] as const);
  return _prog;
};

const keyframeSmear = (input: any, options: KeyframeSmearOptions = defaults) => {
  state = stateOf(options);
  const keyframeInterval = Math.max(
    2,
    Math.round(Number(options.keyframeInterval ?? defaults.keyframeInterval)),
  );
  const smear = Math.max(0, Math.min(1, Number(options.smear ?? defaults.smear)));
  const frameIndex = Number(options._frameIndex ?? 0);
  const W = input.width,
    H = input.height;

  const ctx = getGLCtx();
  if (!ctx) return glUnavailableStub(W, H);

  const { gl, canvas } = ctx;
  const prog = getProg(gl);
  const vao = getQuadVAO(gl);
  resizeGLCanvas(canvas, W, H);

  const sourceTex = ensureTexture(gl, "keyframeSmear:source", W, H);
  uploadSourceTexture(gl, sourceTex, input);

  const keyTex = ensureTexture(gl, `keyframeSmear:keyframe:${chainSlot(options)}`, W, H);
  // A new texture is black, and an old one may be from another video.
  if (state.intervalCache !== keyframeInterval || state.lastKey !== keyTex || frameIndex === 0) {
    state.intervalCache = keyframeInterval;
    state.lastKey = keyTex;
    state.framesSinceCapture = keyframeInterval; // force capture this frame
  }
  if (state.framesSinceCapture >= keyframeInterval) {
    gl.bindTexture(gl.TEXTURE_2D, keyTex.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, input as TexImageSource);
    state.framesSinceCapture = 0;
  }

  const phase = Math.min(1, state.framesSinceCapture / Math.max(1, keyframeInterval));
  const smearMix = smear * (1 - phase * 0.45);

  drawPass(
    gl,
    null,
    W,
    H,
    prog,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sourceTex.tex);
      gl.uniform1i(prog.uniforms.u_source, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, keyTex.tex);
      gl.uniform1i(prog.uniforms.u_keyframe, 1);
      gl.uniform1f(prog.uniforms.u_smearMix, smearMix);
    },
    vao,
  );

  state.framesSinceCapture++;

  const rendered = readoutToCanvas(canvas, W, H);
  if (rendered) {
    logFilterBackend("Keyframe Smear", "WebGL2", `interval=${keyframeInterval} smear=${smear}`);
    return rendered;
  }
  return glUnavailableStub(W, H);
};

export default defineFilter({
  name: "Keyframe Smear",
  func: keyframeSmear,
  optionTypes,
  options: defaults,
  defaults,
  description:
    "Capture sparse keyframes and drag them through the in-between frames for compressed, smeared temporal interpolation",
  temporal: true,
  requiresGL: true,
});
