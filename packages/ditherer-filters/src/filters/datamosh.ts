import { ACTION, RANGE, PALETTE } from "../constants/controlTypes";
import { defineFilter, type FilterOptionValues } from "./types";
import { nearest } from "../palettes/index";
import { applyPalettePassToCanvas, applyPaletteToBuffer } from "../palettes/backend";
import { cloneCanvas, getBufferIndex, logFilterBackend } from "../utils/index";
import { normalizePaletteOption, normalizeRangeOption } from "../utils/filterOptions";
import {
  drawPass,
  getGLCtx,
  getQuadVAO,
  linkProgram,
  readoutToCanvas,
  resizeGLCanvas,
  type Program,
} from "../gl/index";
import { ensureWholeTexture, uploadRows } from "../gl/motionSearch";
import {
  estimateMotionField,
  motionFieldTexture,
  motionScale,
  type MotionFieldRequest,
} from "../utils/motionField";
import { MOTION_SOURCE } from "../utils/motionVectors";

export const optionTypes = {
  blockSize: {
    type: RANGE,
    range: [4, 32],
    step: 1,
    default: 16,
    desc: "Macro-block size for motion compensation",
  },
  motionThreshold: {
    type: RANGE,
    range: [0, 100],
    step: 1,
    default: 20,
    desc: "Per-pixel error threshold for accepting a block's motion match",
  },
  displacement: {
    type: RANGE,
    range: [0, 30],
    step: 1,
    default: 8,
    desc: "Motion-vector search radius in pixels",
  },
  keyframeInterval: {
    type: RANGE,
    range: [0, 120],
    step: 1,
    default: 24,
    desc: "Frames between clean keyframe refreshes (0 = never refresh — smear forever)",
  },
  corruptChance: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.15,
    desc: "Probability a block's motion vector is corrupted (bloom/tearing)",
  },
  channelShift: {
    type: RANGE,
    range: [0, 10],
    step: 1,
    default: 2,
    desc: "RGB channel misalignment in pixels on moshed blocks",
  },
  animSpeed: {
    type: RANGE,
    rate: true,
    range: [1, 30],
    step: 1,
    default: 12,
    desc: "How often to redraw an animated still",
  },
  animate: {
    type: ACTION,
    label: "Animate",
    toggle: true,
    action: (actions: any, inputCanvas: any, _filterFunc: any, options: any) => {
      if (actions.isAnimating()) {
        actions.stopAnimLoop();
      } else {
        actions.startAnimLoop(inputCanvas, options.animSpeed || 12);
      }
    },
    desc: "Keeps running the filter, so that it moves on a still image too",
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette and quantization" },
};

export const defaults = {
  blockSize: optionTypes.blockSize.default,
  motionThreshold: optionTypes.motionThreshold.default,
  displacement: optionTypes.displacement.default,
  keyframeInterval: optionTypes.keyframeInterval.default,
  corruptChance: optionTypes.corruptChance.default,
  channelShift: optionTypes.channelShift.default,
  animSpeed: optionTypes.animSpeed.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

type DatamoshPalette = {
  options?: FilterOptionValues;
} & Record<string, unknown>;

type DatamoshOptions = FilterOptionValues & {
  blockSize?: number;
  motionThreshold?: number;
  displacement?: number;
  keyframeInterval?: number;
  corruptChance?: number;
  channelShift?: number;
  animSpeed?: number;
  palette?: DatamoshPalette;
  _prevInput?: Uint8ClampedArray | null;
  _prevOutput?: Uint8ClampedArray | null;
  _frameIndex?: number;
  _wasmAcceleration?: boolean;
  _webglAcceleration?: boolean;
};

// Deterministic per-frame PRNG for the corrupt-vector decisions.
const mulberry32 = (seed: number) => {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** How each block is damaged: its corruption in x and y, and the shift of its red. */
type Damage = { x: number; y: number; red: number };

export function datamoshSettings(options: DatamoshOptions) {
  const blockSize = normalizeRangeOption(options.blockSize, defaults.blockSize, 4, 32, true);
  const motionThreshold = normalizeRangeOption(
    options.motionThreshold,
    defaults.motionThreshold,
    0,
    100,
  );
  const displacement = normalizeRangeOption(
    options.displacement,
    defaults.displacement,
    0,
    30,
    true,
  );
  const keyframeInterval = normalizeRangeOption(
    options.keyframeInterval,
    defaults.keyframeInterval,
    0,
    120,
    true,
  );
  const corruptChance = normalizeRangeOption(options.corruptChance, defaults.corruptChance, 0, 1);
  const channelShift = normalizeRangeOption(
    options.channelShift,
    defaults.channelShift,
    0,
    10,
    true,
  );
  return {
    blockSize,
    motionThreshold,
    displacement,
    keyframeInterval,
    corruptChance,
    channelShift,
  };
}

export function blockDamage(
  W: number,
  H: number,
  blockSize: number,
  displacement: number,
  corruptChance: number,
  channelShift: number,
  frameIndex: number,
) {
  const rng = mulberry32(frameIndex * 7919 + 31337);
  return Array.from({ length: Math.ceil(W / blockSize) * Math.ceil(H / blockSize) }, (): Damage => {
    // Corrupt path: perturb the vector so the held frame blooms / tears.
    const jump = () => Math.round((rng() - 0.5) * (displacement + 4) * 2);
    const corrupt = rng() < corruptChance;
    const x = corrupt ? jump() : 0;
    const y = corrupt ? jump() : 0;
    const red = channelShift > 0 ? Math.round((rng() - 0.5) * channelShift * 2) : 0;
    return { x, y, red };
  });
}

export const motionLimit = (threshold: number, across: number, down: number) =>
  Math.floor(threshold * motionScale(MOTION_SOURCE.LUMA) * across * down + 0.001);

const MOSH_FS = `#version 300 es
precision highp float;
precision highp int;
precision highp isampler2D;
uniform sampler2D u_held;
uniform isampler2D u_field;
/** Per block: the corruption, the shift of red, and the largest sum of a good match. */
uniform isampler2D u_damage;
uniform ivec2 u_size;
uniform int u_cell;
out vec4 fragColor;

void main() {
  ivec2 p = ivec2(int(gl_FragCoord.x), u_size.y - 1 - int(gl_FragCoord.y));
  ivec4 vector = texelFetch(u_field, p / u_cell, 0);
  ivec4 damage = texelFetch(u_damage, p / u_cell, 0);
  ivec2 move = uint(vector.b) > uint(damage.a) ? ivec2(0) : vector.rg;
  ivec2 from = clamp(p + move + damage.rg, ivec2(0), u_size - 1);
  ivec2 red = ivec2(clamp(from.x + damage.b, 0, u_size.x - 1), from.y);
  fragColor = vec4(texelFetch(u_held, red, 0).r, texelFetch(u_held, from, 0).gba);
}
`;

let _mosh: Program | null = null;

const renderMosh = (
  request: MotionFieldRequest,
  held: Uint8ClampedArray,
  damage: Damage[],
  threshold: number,
) => {
  const field = motionFieldTexture(request);
  const context = field && getGLCtx();
  if (!field || !context) return null;
  const { gl, canvas } = context;
  const { width, height, cellSize } = request;
  const { w: cols, h: rows } = field;
  _mosh ??= linkProgram(gl, MOSH_FS, ["u_held", "u_field", "u_damage", "u_size", "u_cell"]);
  const { uniforms } = _mosh;

  const values = new Int32Array(damage.length * 4);
  damage.forEach(({ x, y, red }, block) => {
    const across = Math.min(cellSize, width - (block % cols) * cellSize);
    const down = Math.min(cellSize, height - Math.floor(block / cols) * cellSize);
    // The threshold as a sum. The addition makes up for thresholds that end just below
    // a whole number. It is stored as the bits of a uint.
    const limit = motionLimit(threshold, across, down);
    values.set([x, y, red, limit], block * 4);
  });
  const damageTexture = ensureWholeTexture(gl, "datamosh:damage", cols, rows, "ivec4");
  gl.bindTexture(gl.TEXTURE_2D, damageTexture.tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, cols, rows, gl.RGBA_INTEGER, gl.INT, values);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  const heldTexture = uploadRows(gl, "datamosh:held", held, width, height);

  resizeGLCanvas(canvas, width, height);
  drawPass(
    gl,
    null,
    width,
    height,
    _mosh,
    () => {
      [
        [heldTexture, uniforms.u_held] as const,
        [field, uniforms.u_field] as const,
        [damageTexture, uniforms.u_damage] as const,
      ].forEach(([texture, location], unit) => {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, texture.tex);
        gl.uniform1i(location, unit);
      });
      gl.uniform2i(uniforms.u_size, width, height);
      gl.uniform1i(uniforms.u_cell, cellSize);
    },
    getQuadVAO(gl),
  );
  return gl.isContextLost() ? null : readoutToCanvas(canvas, width, height);
};

// Datamoshing: when a codec's I-frames are dropped, the decoder keeps applying
// each macro-block's motion vectors to whatever is already in the frame buffer,
// dragging the held content along the motion field (the signature smear/bloom).
// This filter estimates the real per-block motion between the current and
// previous input frame, then predicts each block from the previous *output*
// frame at the motion-compensated position — P-frame prediction without an
// I-frame refresh. (The previous filter displaced blocks by a random offset and
// never estimated a vector at all.)
const datamosh = (input: any, options: DatamoshOptions = defaults) => {
  const {
    blockSize,
    motionThreshold,
    displacement,
    keyframeInterval,
    corruptChance,
    channelShift,
  } = datamoshSettings(options);
  const palette = normalizePaletteOption(options.palette, defaults.palette);

  const prevInput = options._prevInput ?? null;
  const prevOutput = options._prevOutput ?? null;
  const frameIndex = Number(options._frameIndex ?? 0);

  const inputCtx = input.getContext("2d");
  if (!inputCtx) return input;

  const W = input.width;
  const H = input.height;
  const buf = inputCtx.getImageData(0, 0, W, H).data;
  const wasm = options._wasmAcceleration !== false;

  const finish = (pixels: Uint8ClampedArray) => {
    const output = cloneCanvas(input, false);
    const outputCtx = output.getContext("2d");
    if (!outputCtx) return input;
    const outBuf = new Uint8ClampedArray(pixels.length);
    applyPaletteToBuffer(pixels, outBuf, W, H, palette, wasm);
    outputCtx.putImageData(new ImageData(outBuf, W, H), 0, 0);
    return output;
  };

  // On a keyframe (or with no reference frames) emit the clean current frame.
  if (
    !prevInput ||
    !prevOutput ||
    prevInput.length !== buf.length ||
    prevOutput.length !== buf.length ||
    (keyframeInterval > 0 && frameIndex % keyframeInterval === 0)
  ) {
    return finish(buf);
  }

  const threshold = (motionThreshold / 100) * 255;
  const request: MotionFieldRequest = {
    current: buf,
    previous: prevInput,
    width: W,
    height: H,
    cellSize: blockSize,
    // Bound the search so tiny blocks with a large displacement don't blow up the
    // per-frame cost (a 4px block matched over ±30px is unreliable anyway);
    // block sizes of ~15px and up still honour the full displacement.
    searchRadius: Math.min(displacement, blockSize * 2),
    mode: MOTION_SOURCE.LUMA,
  };

  const damage = blockDamage(
    W,
    H,
    blockSize,
    displacement,
    corruptChance,
    channelShift,
    frameIndex,
  );

  // Each block is predicted from the previous OUTPUT frame at the motion-compensated
  // position: held(p + v) ≈ current(p). When the best block error exceeds the threshold
  // there is no trustworthy motion, so the block is held in place rather than moved by a
  // bogus vector. Lower motionThreshold freezes more; higher moshes more.
  if (options._webglAcceleration !== false) {
    const rendered = renderMosh(request, prevOutput, damage, threshold);
    if (rendered) {
      logFilterBackend("Datamosh", "WebGL2", `block=${blockSize} radius=${request.searchRadius}`);
      return applyPalettePassToCanvas(rendered, W, H, palette, wasm) || rendered;
    }
  }

  const moshed = new Uint8ClampedArray(buf.length);
  const { vectors } = estimateMotionField(request, threshold, false);
  vectors.forEach((vector, block) => {
    const { x: jumpX, y: jumpY, red } = damage[block];
    const trusted = vector.error <= threshold;
    const vx = (trusted ? vector.dx : 0) + jumpX;
    const vy = (trusted ? vector.dy : 0) + jumpY;
    const cols = Math.ceil(W / blockSize);
    const startX = (block % cols) * blockSize;
    const startY = Math.floor(block / cols) * blockSize;
    for (let y = startY; y < Math.min(startY + blockSize, H); y++) {
      for (let x = startX; x < Math.min(startX + blockSize, W); x++) {
        const sx = Math.max(0, Math.min(W - 1, x + vx));
        const sy = Math.max(0, Math.min(H - 1, y + vy));
        const si = getBufferIndex(sx, sy, W);
        const ri = getBufferIndex(Math.max(0, Math.min(W - 1, sx + red)), sy, W);
        const i = getBufferIndex(x, y, W);
        moshed[i] = prevOutput[ri];
        moshed[i + 1] = prevOutput[si + 1];
        moshed[i + 2] = prevOutput[si + 2];
        moshed[i + 3] = prevOutput[si + 3];
      }
    }
  });
  logFilterBackend("Datamosh", "JS", `block=${blockSize} radius=${request.searchRadius}`);
  return finish(moshed);
};

export default defineFilter({
  history: { prevInput: true, prevOutput: true },
  name: "Datamosh",
  func: datamosh,
  options: defaults,
  optionTypes,
  defaults,
  noWASM:
    "Per-block full-search motion estimation plus a motion-compensated gather from the previous output frame; the heavy work is the SAD search, not vectorisable pixel math.",
  temporal: true,
});
