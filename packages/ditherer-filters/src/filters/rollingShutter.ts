import { ACTION, ENUM, RANGE } from "../constants/controlTypes";
import { defineFilter, type FilterOptionValues } from "./types";
import { SRGB_GLSL } from "./opticalConvolutionContracts";
import { motionFieldTexture } from "../utils/motionField";
import { ensureWholeTexture } from "../gl/motionSearch";
import { logFilterBackend } from "../utils/index";
import {
  drawPass,
  ensureTexture,
  getGLCtx,
  getQuadVAO,
  glUnavailableStub,
  linkProgram,
  readoutToCanvas,
  resizeGLCanvas,
  uploadSourceTexture,
  type Program,
} from "../gl/index";

const AXIS = { ROWS: "ROWS", COLUMNS: "COLUMNS" };
const DIRECTION = { FORWARD: "FORWARD", REVERSE: "REVERSE" };

export const optionTypes = {
  axis: {
    type: ENUM,
    options: [
      { name: "Row readout", value: AXIS.ROWS },
      { name: "Column readout", value: AXIS.COLUMNS },
    ],
    default: AXIS.ROWS,
    desc: "Sensor scan axis — rows produce classic CMOS bending; columns create a sideways scan",
  },
  direction: {
    type: ENUM,
    options: [
      { name: "Forward", value: DIRECTION.FORWARD },
      { name: "Reverse", value: DIRECTION.REVERSE },
    ],
    default: DIRECTION.FORWARD,
    desc: "Forward reads the top or left edge first",
  },
  readout: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.85,
    desc: "Fraction of a frame spanned by the sensor readout",
  },
  skew: {
    type: RANGE,
    range: [-64, 64],
    step: 1,
    default: 18,
    desc: "How far the camera pans during the readout, in pixels",
  },
  wobble: {
    type: RANGE,
    range: [0, 24],
    step: 0.5,
    default: 3,
    desc: "How far the camera shakes during the readout, in pixels",
  },
  exposureBlend: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.2,
    desc: "How long each line is exposed, which blurs what moves",
  },
  animSpeed: {
    type: RANGE,
    rate: true,
    range: [1, 30],
    step: 1,
    default: 15,
    desc: "Preview frame rate",
  },
  animate: {
    type: ACTION,
    label: "Animate",
    toggle: true,
    action: (actions: any, inputCanvas: any, _f: any, options: any) => {
      if (actions.isAnimating()) actions.stopAnimLoop();
      else actions.startAnimLoop(inputCanvas, options.animSpeed || 15);
    },
    desc: "Keeps running the filter, so that it moves on a still image too",
  },
};

export const defaults = {
  axis: optionTypes.axis.default,
  direction: optionTypes.direction.default,
  readout: optionTypes.readout.default,
  skew: optionTypes.skew.default,
  wobble: optionTypes.wobble.default,
  exposureBlend: optionTypes.exposureBlend.default,
  animSpeed: optionTypes.animSpeed.default,
};

type RollingShutterOptions = FilterOptionValues & {
  axis?: string;
  direction?: string;
  readout?: number;
  skew?: number;
  wobble?: number;
  exposureBlend?: number;
  animSpeed?: number;
  _frameIndex?: number;
  _prevInput?: Uint8ClampedArray | null;
};

// Both backends use nearest sampling. Resolve the signed offset once per
// scan line so a small sin() or UV rounding difference cannot shift a whole
// row by one pixel. Increasing scan positions start at the GL bottom edge.
export function shutterOffsets(
  width: number,
  height: number,
  options: RollingShutterOptions,
  frame: number,
) {
  const span = options.axis === AXIS.COLUMNS ? width : height;
  const skew = Number(options.skew ?? defaults.skew);
  const wobble = Number(options.wobble ?? defaults.wobble);
  const reverse = options.direction === DIRECTION.REVERSE;
  const offsets = new Array<number>(span);
  for (let i = 0; i < span; i++) {
    const position = (i + 0.5) / span;
    const scan = reverse ? 1 - position : position;
    const shift = (scan - 0.5) * skew + Math.sin(scan * 31.4159265 + frame * 0.37) * wobble;
    offsets[i] = Math.max(-128, Math.min(127, Math.round(shift)));
  }
  return offsets;
}

// Each line sees the scene at its own moment. For what moves, that moment lies between two frames:
// a search finds where each block came from, and every pixel then looks for the block that has
// reached it by the time its line is read. Fading from one frame to the other would show the
// thing twice instead of bending it.
const FS = `#version 300 es
precision highp float;
precision highp isampler2D;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform sampler2D u_previous;
uniform isampler2D u_motion;
uniform vec2 u_res;
uniform float u_havePrevious;
uniform float u_readout;
uniform sampler2D u_offsets;
uniform float u_exposureBlend;
uniform int u_axis;
uniform int u_reverse;
/** Pixels in a block, and in one step of the search. */
uniform vec2 u_block;
${SRGB_GLSL}

// Places are in pixels from the top left, as in gpu/rollingShutter.ts. The nearest pixel is
// taken, and one right between two is settled alike in both.
vec4 pixel(sampler2D from, vec2 q) {
  ivec2 p = ivec2(floor(clamp(q, vec2(0.5), u_res - 0.5) + 0.001));
  return texelFetch(from, ivec2(p.x, int(u_res.y) - 1 - p.y), 0);
}

void main() {
  vec2 pos = vec2(gl_FragCoord.x, u_res.y - gl_FragCoord.y);
  // The first line that is read is the top one.
  float scan = u_axis == 0 ? pos.y / u_res.y : pos.x / u_res.x;
  if (u_reverse == 1) scan = 1.0 - scan;
  float ago = u_havePrevious * clamp((1.0 - scan) * u_readout, 0.0, 1.0);
  int line = int(u_axis == 0 ? gl_FragCoord.y : gl_FragCoord.x);
  float displacement = round(texelFetch(u_offsets, ivec2(line, 0), 0).r * 255.0) - 128.0;
  vec2 q = clamp(pos + (u_axis == 0 ? vec2(1, 0) : vec2(0, -1)) * displacement,
    vec2(0.5), u_res - 0.5);
  vec4 current = pixel(u_source, q);
  fragColor = current;
  if (ago <= 0.0) return;

  vec4 previous = pixel(u_previous, q);
  vec3 still = abs(current.rgb - previous.rgb);
  // What passes in front has to win over an unchanged background.
  float least = round((still.r + still.g + still.b) * 255.0) + 15.3;
  vec2 move = vec2(0.0);
  ivec2 last = textureSize(u_motion, 0) - 1;
  ivec2 home = ivec2(q / u_block.x);
  for (int i = 0; i < 25; i++) {
    ivec2 cell = clamp(home + ivec2(i % 5, i / 5) - 2, ivec2(0), last);
    // From where a thing is to where it was.
    vec2 back = vec2(texelFetch(u_motion, cell, 0).rg) * u_block.y;
    if (back == vec2(0.0) || back == move) continue;
    vec3 d = abs(pixel(u_source, q - ago * back).rgb
      - pixel(u_previous, q + (1.0 - ago) * back).rgb);
    float cost = round((d.r + d.g + d.b) * 255.0);
    if (cost < least) { least = cost; move = back; }
  }
  if (move == vec2(0.0)) {
    // Nothing moved, but the light may have changed, as with a flash.
    vec3 mixed = mix(oc_srgbToLinear(current.rgb), oc_srgbToLinear(previous.rgb), ago);
    fragColor = vec4(oc_linearToSrgb(mixed), mix(current.a, previous.a, ago));
    return;
  }
  // A line is exposed for a while, in which things move on. The middle one takes this frame.
  bool now = ago < 0.50001;
  vec3 light = vec3(0.0);
  for (int i = -2; i <= 2; i++) {
    vec2 at = q + float(i) * 0.25 * u_exposureBlend * move;
    light += oc_srgbToLinear(now
      ? pixel(u_source, at - ago * move).rgb
      : pixel(u_previous, at + (1.0 - ago) * move).rgb);
  }
  fragColor = vec4(oc_linearToSrgb(light / 5.0), now ? current.a : previous.a);
}
`;

export const BLOCK = 8;
export const SEARCH = 16;
/** The search works on a picture of at most 480 pixels. */
export const shrinkBy = (width: number, height: number) =>
  Math.max(1, Math.ceil(Math.max(width, height) / 480));
/** Averages squares of pixels, so that the search reaches farther for less. */
const shrink = (pixels: Uint8ClampedArray, width: number, height: number, by: number) => {
  if (by === 1) return pixels;
  const w = Math.floor(width / by);
  const h = Math.floor(height / by);
  const small = new Uint8ClampedArray(w * h * 4);
  for (let y = 0, to = 0; y < h; y++) {
    for (let x = 0; x < w; x++, to += 4) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let yy = 0; yy < by; yy++) {
        let from = ((y * by + yy) * width + x * by) * 4;
        for (let xx = 0; xx < by; xx++, from += 4) {
          r += pixels[from];
          g += pixels[from + 1];
          b += pixels[from + 2];
        }
      }
      small[to] = r / (by * by);
      small[to + 1] = g / (by * by);
      small[to + 2] = b / (by * by);
      small[to + 3] = 255;
    }
  }
  return small;
};

let _prog: Program | null = null;
const getProg = (gl: WebGL2RenderingContext): Program => {
  if (_prog) return _prog;
  _prog = linkProgram(gl, FS, [
    "u_source",
    "u_previous",
    "u_res",
    "u_havePrevious",
    "u_readout",
    "u_offsets",
    "u_exposureBlend",
    "u_axis",
    "u_reverse",
    "u_motion",
    "u_block",
  ] as const);
  return _prog;
};

const rollingShutter = (input: any, options: RollingShutterOptions = defaults) => {
  const W = input.width,
    H = input.height;
  const previous = options._prevInput ?? null;
  const ctx = getGLCtx();
  if (!ctx) return glUnavailableStub(W, H);
  const { gl, canvas } = ctx;
  const prog = getProg(gl);
  const vao = getQuadVAO(gl);
  const by = shrinkBy(W, H);
  const readout = Number(options.readout ?? defaults.readout);
  const pixels =
    readout > 0 && previous?.length === W * H * 4 && Math.min(W, H) >= by
      ? input.getContext("2d")?.getImageData(0, 0, W, H).data
      : null;
  const motion =
    pixels &&
    motionFieldTexture({
      current: shrink(pixels, W, H, by),
      previous: shrink(previous!, W, H, by),
      width: Math.floor(W / by),
      height: Math.floor(H / by),
      cellSize: BLOCK,
      searchRadius: SEARCH,
      mode: "LUMA",
    });
  resizeGLCanvas(canvas, W, H);

  const sourceTex = ensureTexture(gl, "rollingShutter:source", W, H);
  uploadSourceTexture(gl, sourceTex, input);
  const previousTex = ensureTexture(gl, "rollingShutter:previous", W, H);
  const havePrevious = !!motion;
  const field = motion || ensureWholeTexture(gl, "rollingShutter:still", 1, 1, "ivec4");
  if (havePrevious) {
    gl.bindTexture(gl.TEXTURE_2D, previousTex.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, previous!);
  }

  const offsets = shutterOffsets(W, H, options, Number(options._frameIndex ?? 0));
  const lines = ensureTexture(gl, "rollingShutter:lines", offsets.length, 1);
  const shifts = new Uint8Array(offsets.length * 4);
  for (let i = 0; i < offsets.length; i++) {
    shifts[i * 4] = offsets[i] + 128;
    shifts[i * 4 + 3] = 255;
  }
  gl.bindTexture(gl.TEXTURE_2D, lines.tex);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, offsets.length, 1, gl.RGBA, gl.UNSIGNED_BYTE, shifts);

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
      gl.bindTexture(gl.TEXTURE_2D, havePrevious ? previousTex.tex : sourceTex.tex);
      gl.uniform1i(prog.uniforms.u_previous, 1);
      gl.uniform2f(prog.uniforms.u_res, W, H);
      gl.uniform1f(prog.uniforms.u_havePrevious, havePrevious ? 1 : 0);
      gl.uniform1f(prog.uniforms.u_readout, readout);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, field.tex);
      gl.uniform1i(prog.uniforms.u_motion, 3);
      gl.uniform2f(prog.uniforms.u_block, BLOCK * by, by);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, lines.tex);
      gl.uniform1i(prog.uniforms.u_offsets, 2);
      gl.uniform1f(
        prog.uniforms.u_exposureBlend,
        Number(options.exposureBlend ?? defaults.exposureBlend),
      );
      gl.uniform1i(prog.uniforms.u_axis, options.axis === AXIS.COLUMNS ? 1 : 0);
      gl.uniform1i(prog.uniforms.u_reverse, options.direction === DIRECTION.REVERSE ? 1 : 0);
    },
    vao,
  );

  const output = readoutToCanvas(canvas, W, H);
  if (!output) return glUnavailableStub(W, H);
  logFilterBackend(
    "Rolling Shutter",
    "WebGL2",
    `${options.axis ?? defaults.axis} skew=${options.skew ?? defaults.skew}`,
  );
  return output;
};

export default defineFilter({
  history: { prevInput: true },
  name: "Rolling Shutter",
  func: rollingShutter,
  optionTypes,
  options: defaults,
  defaults,
  description:
    "CMOS rolling-shutter readout that bends motion progressively across sensor rows or columns",
  temporal: true,
  autoAnimate: true,
  autoAnimateFps: 15,
  requiresGL: true,
});
