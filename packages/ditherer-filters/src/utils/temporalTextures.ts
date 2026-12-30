import {
  ensureFloatTexture,
  uploadFloatTexture,
  ensureTexture,
  getExistingGLCtx,
  releasePooledTexture,
  type TexEntry,
} from "../gl/index";
import { createEntryState } from "./entryState";
import { chainSlot } from "./simulation";

export type SavedTexture = TexEntry | ArrayBuffer;
type Turn = {
  entry: string | undefined;
  width: number;
  height: number;
  frame: number;
  config: string;
  previous: SavedTexture | undefined;
  current: SavedTexture | undefined;
};
type Position = { _frameIndex?: unknown; _chainIndex?: unknown; _chainEntryId?: string };
const turnsOf = new Map<string, (options: object) => Turn>();

const createTurns = (name: string) =>
  createEntryState<Turn>(
    () => ({
      entry: undefined,
      width: 0,
      height: 0,
      frame: 0,
      config: "",
      previous: undefined,
      current: undefined,
    }),
    (_, slot) => {
      releasePooledTexture(`${name}:${slot}:0`);
      releasePooledTexture(`${name}:${slot}:1`);
    },
  );

// A repeated frame, including a renderer comparison, starts from the
// previous frame again. A new size, configuration or restart starts fresh.
// Each slot commits only after a successful draw.
export const textureFrame = (
  name: string,
  width: number,
  height: number,
  options: Position,
  config = "",
  trial = false,
) => {
  let turns = turnsOf.get(name);
  if (!turns) turnsOf.set(name, (turns = createTurns(name)));
  const last = turns(options);
  const frame = Number(options._frameIndex ?? 0);
  const entry = options._chainEntryId;
  const keep =
    last.entry === entry &&
    last.width === width &&
    last.height === height &&
    last.config === config &&
    frame !== 0 &&
    frame >= last.frame;
  const previous = keep ? (frame === last.frame ? last.previous : last.current) : undefined;
  return {
    previous,
    commit(current: SavedTexture) {
      if (!trial) Object.assign(last, { entry, width, height, frame, config, previous, current });
    },
  };
};

// Store the state in framebuffer row order on both backends so a change
// of renderer needs one transfer, without a row flip on the CPU.
export function readTexture(source: SavedTexture, floatRed = false) {
  if (source instanceof ArrayBuffer) return source;
  const gl = getExistingGLCtx()?.gl;
  if (!gl || gl.isContextLost() || !gl.isFramebuffer(source.fbo)) return null;
  const bytes = floatRed
    ? new Float32Array(4 * source.w * source.h)
    : new Uint8Array(4 * source.w * source.h);
  gl.bindFramebuffer(gl.FRAMEBUFFER, source.fbo);
  try {
    gl.readPixels(0, 0, source.w, source.h, gl.RGBA, floatRed ? gl.FLOAT : gl.UNSIGNED_BYTE, bytes);
    if (gl.isContextLost()) return null;
    if (floatRed) {
      const channel = new Float32Array(source.w * source.h);
      for (let j = 0; j < channel.length; j++) channel[j] = bytes[j * 4];
      return channel.buffer;
    }
    return bytes.buffer;
  } finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
}

export function restoreTexture(
  gl: WebGL2RenderingContext,
  target: TexEntry,
  bytes: ArrayBuffer,
  topDown = false,
) {
  gl.bindTexture(gl.TEXTURE_2D, target.tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, topDown);
  try {
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      0,
      0,
      target.w,
      target.h,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array(bytes),
    );
  } finally {
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  }
}

/** Read the last state and write the next one into distinct textures. */
export const statePair = (
  gl: WebGL2RenderingContext,
  name: string,
  width: number,
  height: number,
  options: Position,
  config = "",
) => {
  const frame = textureFrame(name, width, height, options, config);
  const key = `${name}:${chainSlot(options)}`;
  const a = ensureTexture(gl, `${key}:0`, width, height);
  const b = ensureTexture(gl, `${key}:1`, width, height);
  const read = frame.previous === b ? b : a;
  const write = read === b ? a : b;
  const saved = frame.previous instanceof ArrayBuffer;
  if (frame.previous instanceof ArrayBuffer) restoreTexture(gl, read, frame.previous);
  const fresh = !saved && frame.previous !== read;
  return { write, read, fresh, commit: () => frame.commit(write) };
};

// Preserve the red channel of an RGBA16F accumulator during renderer
// changes. The other channels are unused by the motion shader.
export function energyPair(
  gl: WebGL2RenderingContext,
  name: string,
  width: number,
  height: number,
  options: Position,
) {
  const key = `${name}:${chainSlot(options)}`;
  const a = ensureFloatTexture(gl, `${key}:0`, width, height);
  const b = ensureFloatTexture(gl, `${key}:1`, width, height);
  if (!a || !b) return statePair(gl, name + ":byte", width, height, options);
  const frame = textureFrame(name, width, height, options);
  const read = frame.previous === b ? b : a;
  const write = read === a ? b : a;
  const saved = frame.previous instanceof ArrayBuffer;
  if (frame.previous instanceof ArrayBuffer) {
    const channel = new Float32Array(frame.previous);
    const pixels = new Float32Array(4 * channel.length);
    for (let j = 0; j < channel.length; j++) pixels[j * 4] = channel[j];
    uploadFloatTexture(gl, read, width, height, pixels);
  }
  return {
    read,
    write,
    fresh: !saved && frame.previous !== read,
    commit: () => frame.commit(write),
  };
}
