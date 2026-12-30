import { ensureTexture, releasePooledTexture, type TexEntry } from "../gl/index";
import type { FilterCanvas } from "../filters/types";
import { createEntryState } from "./entryState";
import { chainSlot } from "./simulation";
import { restoreTexture, type SavedTexture } from "./temporalTextures";

type Pair = {
  entry: string | undefined;
  width: number;
  height: number;
  frame: number;
  a: SavedTexture | undefined;
  b: SavedTexture | undefined;
};
const pairs = new Map<string, (options: object) => Pair>();
const pairOf = (name: string) =>
  createEntryState<Pair>(
    () => ({ entry: undefined, width: 0, height: 0, frame: -1, a: undefined, b: undefined }),
    (_, slot) => {
      releasePooledTexture(`${name}:${slot}:A`);
      releasePooledTexture(`${name}:${slot}:B`);
    },
  );

export function abaPhase(frame: number, drift: number) {
  const phase = ((frame % 3) + 3) % 3;
  const offset =
    drift > 0 && (Math.sin(frame * 0.91) + Math.sin(frame * 0.37 + 1.7)) * 0.25 + 0.5 < drift;
  return (phase + Number(offset)) % 3;
}

// A and B are independent of the ghost accumulator. On a fresh source
// Bounce and Ghost seed both beats. Rebound waits to see each beat.
export function abaFrame(
  name: string,
  width: number,
  height: number,
  slot: number,
  frame: number,
  phase: number,
  reset = false,
  trial = false,
  entry?: string,
) {
  let source = pairs.get(name);
  if (!source) pairs.set(name, (source = pairOf(name)));
  const last = source({ _chainIndex: slot });
  const fresh =
    reset ||
    last.entry !== entry ||
    frame === 0 ||
    last.frame > frame ||
    last.width !== width ||
    last.height !== height;
  const seed = fresh && name !== "ABA Rebound";
  const captureA = seed || phase === 0;
  const captureB = name !== "Flicker" && (seed || phase === 1);
  const a = fresh || captureA ? undefined : last.a;
  const b = fresh || captureB ? undefined : last.b;
  const render =
    name === "ABA Ghost" ||
    (phase === 2 && !!(a || captureA) && (name === "Flicker" || !!(b || captureB)));
  return {
    a,
    b,
    captureA,
    captureB,
    fresh,
    render,
    commit(current?: SavedTexture, second = current) {
      if (trial || (captureA && !current) || (captureB && !second)) return;
      Object.assign(last, {
        entry,
        width,
        height,
        frame,
        a: captureA ? current : a,
        b: captureB ? second : b,
      });
    },
  };
}

export function abaTextures(
  gl: WebGL2RenderingContext,
  name: string,
  input: FilterCanvas,
  options: object,
  frame: number,
  phase: number,
  reset = false,
) {
  const slot = chainSlot(options);
  const entry = (options as { _chainEntryId?: string })._chainEntryId;
  const { width, height } = input;
  const aTex = ensureTexture(gl, `${name}:${slot}:A`, width, height);
  const bTex = name === "Flicker" ? aTex : ensureTexture(gl, `${name}:${slot}:B`, width, height);
  let beat = abaFrame(name, width, height, slot, frame, phase, reset, false, entry);
  const expired = (saved: SavedTexture | undefined, target: TexEntry) =>
    saved && !(saved instanceof ArrayBuffer) && saved !== target;
  if (expired(beat.a, aTex) || expired(beat.b, bTex))
    beat = abaFrame(name, width, height, slot, frame, phase, true, false, entry);
  const bind = (target: TexEntry, saved: SavedTexture | undefined, capture: boolean) => {
    if (capture) {
      gl.bindTexture(gl.TEXTURE_2D, target.tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, input as TexImageSource);
    } else if (beat.render && saved instanceof ArrayBuffer) restoreTexture(gl, target, saved, true);
  };
  bind(aTex, beat.a, beat.captureA);
  bind(bTex, beat.b, beat.captureB);
  return {
    aTex,
    bTex,
    fresh: beat.fresh,
    render: beat.render,
    commit: () => beat.commit(aTex, bTex),
  };
}

export function ghostSettings(phase: number, persistence: number, flash: number) {
  return {
    write: phase === 2 ? 1 : 0.18,
    settled: Math.min(
      1,
      (flash * (1 + 0.18 * persistence + 0.18 * persistence ** 2)) / (1 - persistence ** 3),
    ),
    carry: phase === 2 ? 1 : Math.min(0.65, persistence * 0.55),
  };
}
