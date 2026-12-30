import { createEntryState } from "../utils/entryState";
import { restoreTexture, type SavedTexture } from "../utils/temporalTextures";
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
  _chainIndex?: number;
  _chainEntryId?: string;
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
type Keyframe = {
  entry: string | undefined;
  w: number;
  h: number;
  frame: number;
  interval: number;
  elapsed: number;
  image: SavedTexture;
  topDown: boolean;
};
const stateOf = createEntryState<{ key?: Keyframe }>(
  () => ({}),
  (_, slot) => {
    releasePooledTexture(`keyframeSmear:keyframe:${slot}`);
  },
);

// The held picture is either a GL texture or a portable byte snapshot.
// A retry reuses the same phase. A seek or size change captures a new key.
export function heldKeyframe(
  w: number,
  h: number,
  interval: number,
  smear: number,
  frame: number,
  slot: number,
  entry?: string,
) {
  const holder = stateOf({ _chainIndex: slot });
  const old = holder.key;
  const elapsed =
    old &&
    old.entry === entry &&
    old.w === w &&
    old.h === h &&
    old.interval === interval &&
    frame !== 0 &&
    frame >= old.frame
      ? (old.elapsed + Number(frame !== old.frame)) % interval
      : 0;
  const key = elapsed ? old : undefined;
  return {
    image: key?.image,
    topDown: key?.topDown ?? false,
    weight: smear * (1 - (elapsed / interval) * 0.45),
    commit(image: SavedTexture, topDown = false) {
      holder.key = { entry, w, h, interval, frame, elapsed, image, topDown };
    },
  };
}

const getProg = (gl: WebGL2RenderingContext): Program => {
  if (_prog) return _prog;
  _prog = linkProgram(gl, FS, ["u_source", "u_keyframe", "u_smearMix"] as const);
  return _prog;
};

const keyframeSmear = (input: any, options: KeyframeSmearOptions = defaults) => {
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
  const key = heldKeyframe(
    W,
    H,
    keyframeInterval,
    smear,
    frameIndex,
    chainSlot(options),
    options._chainEntryId,
  );
  if (key.image instanceof ArrayBuffer) restoreTexture(gl, keyTex, key.image, key.topDown);
  else if (key.image !== keyTex) uploadSourceTexture(gl, keyTex, input);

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
      gl.uniform1f(prog.uniforms.u_smearMix, key.weight);
    },
    vao,
  );

  const rendered = readoutToCanvas(canvas, W, H);
  if (rendered) {
    key.commit(keyTex);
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
