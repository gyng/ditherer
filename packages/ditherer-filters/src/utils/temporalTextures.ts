import {
  ensureFloatTexture,
  ensureTexture,
  releasePooledTexture,
  type TexEntry,
} from "../gl/index";
import { createEntryState } from "./entryState";
import { chainSlot } from "./simulation";

/**
 * Uploads the running average of the input. As floats where the browser has them, so
 * that a gain applied to the difference does not amplify rounding. Shaders multiply
 * what they read with `scale` to get 0 to 1.
 */
export const uploadEma = (
  gl: WebGL2RenderingContext,
  name: string,
  ema: Float32Array,
  width: number,
  height: number,
): { tex: WebGLTexture; scale: number } => {
  const float = ensureFloatTexture(gl, `${name}16f`, width, height);
  const entry = float ?? ensureTexture(gl, name, width, height);
  gl.bindTexture(gl.TEXTURE_2D, entry.tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texSubImage2D(
    gl.TEXTURE_2D,
    0,
    0,
    0,
    width,
    height,
    gl.RGBA,
    float ? gl.FLOAT : gl.UNSIGNED_BYTE,
    float ? ema : new Uint8ClampedArray(ema),
  );
  return { tex: entry.tex, scale: float ? 1 / 255 : 1 };
};

type Turn = {
  width: number;
  height: number;
  frame: number;
  front: 0 | 1;
  config: string;
  fresh: boolean;
  pair: [TexEntry, TexEntry] | null;
};
const turnsOf = new Map<string, (options: object) => Turn>();

const createTurns = (name: string) =>
  createEntryState<Turn>(
    () => ({ width: 0, height: 0, frame: 0, front: 0, config: "", fresh: true, pair: null }),
    (_, slot) => {
      releasePooledTexture(`${name}:${slot}:0`);
      releasePooledTexture(`${name}:${slot}:1`);
    },
  );

/**
 * Two textures that hold what a filter remembers from frame to frame: read the last
 * state, write the next one. `fresh` says that there is no last state to read: at the
 * first frame, after a restart, at another size, or with another `config`.
 * Each entry of a chain has its own pair.
 */
export const statePair = (
  gl: WebGL2RenderingContext,
  name: string,
  width: number,
  height: number,
  options: { _frameIndex?: unknown; _chainIndex?: unknown },
  config = "",
): { read: TexEntry; write: TexEntry; fresh: boolean } => {
  let turns = turnsOf.get(name);
  if (!turns) turnsOf.set(name, (turns = createTurns(name)));
  const last = turns(options);
  const key = `${name}:${chainSlot(options)}`;
  const pair: [TexEntry, TexEntry] = [
    ensureTexture(gl, `${key}:0`, width, height),
    ensureTexture(gl, `${key}:1`, width, height),
  ];
  const frame = Number(options._frameIndex ?? 0);
  // Textures that were freed meanwhile come back empty.
  const isKept = last.pair?.[0] === pair[0] && last.pair[1] === pair[1];
  const isSame = isKept && last.width === width && last.height === height && last.config === config;
  // The same frame drawn again starts from the same last state, if it had one.
  const isAgain = isSame && last.frame === frame;
  const fresh = !isSame || frame === 0 || frame < last.frame || (isAgain && last.fresh);
  const front = isAgain || !isKept ? last.front : last.front === 0 ? 1 : 0;
  Object.assign(last, { width, height, frame, front, config, fresh, pair });
  return { write: pair[front], read: pair[front === 0 ? 1 : 0], fresh };
};
