import { ensureFloatTexture, ensureTexture, type TexEntry } from "../gl/index";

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

type Turn = { width: number; height: number; frame: number; front: 0 | 1; config: string };
const turns = new Map<string, Turn>();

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
  const key = `${name}:${Number(options._chainIndex ?? 0)}`;
  const frame = Number(options._frameIndex ?? 0);
  const last = turns.get(key);
  const fresh =
    !last ||
    frame === 0 ||
    frame < last.frame ||
    last.width !== width ||
    last.height !== height ||
    last.config !== config;
  // The same frame drawn again starts from the same last state.
  const front = !last || last.frame === frame ? (last?.front ?? 0) : last.front === 0 ? 1 : 0;
  turns.set(key, { width, height, frame, front, config });
  const pair = [
    ensureTexture(gl, `${key}:0`, width, height),
    ensureTexture(gl, `${key}:1`, width, height),
  ];
  return { write: pair[front], read: pair[1 - front], fresh };
};
