import { RANGE } from "../constants/controlTypes";
import { defineFilter, type FilterOptionValues } from "./types";
import { cloneCanvas, logFilterBackend } from "../utils/index";
import {
  drawPass,
  ensureTexture,
  getGLCtx,
  getQuadVAO,
  glUnavailableStub,
  linkProgram,
  readoutToCanvas,
  resizeGLCanvas,
  type Program,
} from "../gl/index";

export const optionTypes = {
  strength: {
    type: RANGE,
    range: [0, 3],
    step: 0.05,
    default: 1.8,
    desc: "How aggressively the third beat overshoots away from A using the A-to-B motion vector",
  },
  threshold: {
    type: RANGE,
    range: [0, 80],
    step: 1,
    default: 10,
    desc: "Ignore small A-to-B changes before adding rebound overshoot",
  },
  cadenceDrift: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.45,
    desc: "How much the emphasized rebound beat wanders between strict ABA timing and a looser variable-frame cadence",
  },
};

export const defaults = {
  strength: optionTypes.strength.default,
  threshold: optionTypes.threshold.default,
  cadenceDrift: optionTypes.cadenceDrift.default,
};

type AbaReboundOptions = FilterOptionValues &
  typeof defaults & {
    _frameIndex?: number;
    _chainIndex?: number;
  };

/** The size at which A and B were last stored, for each place in the chain. */
const stored = new Map<number, { a: string; b: string }>();

const FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_a;
uniform sampler2D u_b;
uniform float u_strength;
uniform float u_threshold;     // 0..1

void main() {
  vec3 a = texture(u_a, v_uv).rgb;
  vec3 b = texture(u_b, v_uv).rgb;
  vec3 d = b - a;
  float magnitude = (abs(d.r) + abs(d.g) + abs(d.b)) / 3.0;
  float overshoot = magnitude <= u_threshold ? 0.0 : (1.5 + u_strength * 2.0);
  fragColor = vec4(clamp(b + d * overshoot, 0.0, 1.0), texture(u_b, v_uv).a);
}
`;

let _prog: Program | null = null;
const getProg = (gl: WebGL2RenderingContext): Program => {
  if (_prog) return _prog;
  _prog = linkProgram(gl, FS, ["u_a", "u_b", "u_strength", "u_threshold"] as const);
  return _prog;
};

const computeEffectivePhase = (frameIndex: number, cadenceDrift: number) => {
  const phase = ((frameIndex % 3) + 3) % 3;
  const cadenceOffset =
    cadenceDrift <= 0
      ? 0
      : (Math.sin(frameIndex * 0.91) + Math.sin(frameIndex * 0.37 + 1.7)) * 0.25 + 0.5 <
          cadenceDrift
        ? 1
        : 0;
  return (phase + cadenceOffset) % 3;
};

const abaRebound = (input: any, options: AbaReboundOptions = defaults) => {
  const strength = Math.max(0, Number(options.strength ?? defaults.strength));
  const threshold = Math.max(0, Number(options.threshold ?? defaults.threshold));
  const cadenceDrift = Math.max(
    0,
    Math.min(1, Number(options.cadenceDrift ?? defaults.cadenceDrift)),
  );
  const frameIndex = Number(options._frameIndex ?? 0);
  const W = input.width,
    H = input.height;

  const ctx = getGLCtx();
  if (!ctx) return glUnavailableStub(W, H);

  const { gl, canvas } = ctx;
  const place = options._chainIndex ?? 0;
  const aTex = ensureTexture(gl, `abaRebound:A${place}`, W, H);
  const bTex = ensureTexture(gl, `abaRebound:B${place}`, W, H);
  let has = stored.get(place);
  if (!has || frameIndex === 0) {
    has = { a: "", b: "" };
    stored.set(place, has);
  }
  const size = `${W}x${H}`;
  const phase = computeEffectivePhase(frameIndex, cadenceDrift);

  if (phase === 0) {
    has.a = size;
    gl.bindTexture(gl.TEXTURE_2D, aTex.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, input as TexImageSource);
    return cloneCanvas(input, true);
  }
  if (phase === 1) {
    has.b = size;
    gl.bindTexture(gl.TEXTURE_2D, bTex.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, input as TexImageSource);
    return cloneCanvas(input, true);
  }

  // There is nothing to rebound from yet, as at the start or after a new size.
  if (has.a !== size || has.b !== size) return cloneCanvas(input, true);

  const prog = getProg(gl);
  const vao = getQuadVAO(gl);
  resizeGLCanvas(canvas, W, H);

  drawPass(
    gl,
    null,
    W,
    H,
    prog,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, aTex.tex);
      gl.uniform1i(prog.uniforms.u_a, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, bTex.tex);
      gl.uniform1i(prog.uniforms.u_b, 1);
      gl.uniform1f(prog.uniforms.u_strength, strength);
      gl.uniform1f(prog.uniforms.u_threshold, threshold / 255);
    },
    vao,
  );

  const rendered = readoutToCanvas(canvas, W, H);
  if (rendered) {
    logFilterBackend("ABA Rebound", "WebGL2", `strength=${strength}`);
    return rendered;
  }
  return glUnavailableStub(W, H);
};

export default defineFilter<AbaReboundOptions>({
  name: "ABA Rebound",
  func: abaRebound,
  optionTypes,
  options: defaults,
  defaults,
  description:
    "Store A and B, then slam the emphasized beat forward into an extreme overshoot whose cadence can drift off the strict ABA grid",
  temporal: true,
  requiresGL: true,
});
