import { getExistingGLCtx, releasePooledTextures, type TexEntry } from "../gl/index";
import { createEntryState } from "../utils/entryState";

type Planes = { carried: TexEntry; calmed: TexEntry };
type Snapshot = Planes | ArrayBuffer;
type Mode = "motion" | "repeat" | "reset";
type State = {
  entry?: string;
  turn: number;
  size: string;
  frame: number;
  mode: Mode;
  previous: Snapshot | undefined;
  current: Snapshot | undefined;
};
const stateOf = createEntryState<State>(
  () => ({ turn: 0, size: "", frame: -1, mode: "reset", previous: undefined, current: undefined }),
  (_state, slot) => void releasePooledTextures(`stableDither:${slot}:`),
);

// The two renderers share a timeline. Only a successful frame commits.
// A calibration replays the operation just performed by the reference.
// A real repeat instead keeps its motion and recomputes its held color.
export function stableTimeline(
  width: number,
  height: number,
  slot: number,
  frame: number,
  moving: boolean,
  hasPrevious: boolean,
  trial = false,
  entry?: string,
) {
  const state = stateOf({ _chainIndex: slot });
  const size = `${width}x${height}`;
  const matches = state.size === size && state.entry === entry;
  const same = matches && frame === state.frame;
  const replay = trial && same;
  const repeat = moving && same && state.mode !== "reset";
  const follows =
    moving && matches && hasPrevious && frame > state.frame && frame - state.frame <= 2;
  const mode: Mode = replay ? state.mode : repeat ? "repeat" : follows ? "motion" : "reset";
  const turn = replay || mode === "repeat" ? state.turn : 1 - state.turn;
  const previous =
    mode === "reset" ? undefined : replay || mode === "repeat" ? state.previous : state.current;
  const carried = mode === "repeat" ? state.current : previous;
  return {
    mode,
    turn,
    previous,
    carried,
    valid: !trial || same,
    commit(current: Snapshot) {
      if (!trial) Object.assign(state, { entry, size, frame, turn, mode, previous, current });
    },
  };
}

type Frame = ReturnType<typeof stableTimeline>;

// Keep the WebGL storage order so switching paths needs no full-frame flip
// or float conversion. The small motion grid is top-down, the color plane
// bottom-up. A WebGPU snapshot also survives GPUDevice loss.
export function readStableSnapshot({ previous, carried }: Frame, width: number, height: number) {
  if (!previous || !carried) return null;
  if (previous === carried && previous instanceof ArrayBuffer) return previous;
  const bytes = 8 * Math.ceil(width / 16) * Math.ceil(height / 16);
  const snapshot = new ArrayBuffer(bytes + 8 * width * height);
  function read(source: Snapshot, part: keyof Planes, start: number, length: number) {
    if (source instanceof ArrayBuffer) {
      new Uint8Array(snapshot, start, length).set(new Uint8Array(source, start, length));
      return true;
    }
    const gl = getExistingGLCtx()?.gl;
    const { fbo, w, h } = source[part];
    if (!gl || gl.isContextLost() || !gl.isFramebuffer(fbo) || w * h * 8 !== length) return false;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    try {
      if (gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_TYPE) !== gl.HALF_FLOAT) return false;
      gl.readPixels(
        0,
        0,
        w,
        h,
        gl.RGBA,
        gl.HALF_FLOAT,
        new Uint16Array(snapshot, start, length / 2),
      );
      return !gl.isContextLost();
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
  }
  return read(carried, "carried", 0, bytes) && read(previous, "calmed", bytes, 8 * width * height)
    ? snapshot
    : null;
}

export function restoreStableTextures(
  gl: WebGL2RenderingContext,
  frame: Frame,
  carried: TexEntry,
  calmed: TexEntry,
) {
  const upload = (source: Snapshot | undefined, target: TexEntry, start: number) => {
    if (!(source instanceof ArrayBuffer)) return;
    gl.bindTexture(gl.TEXTURE_2D, target.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    try {
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        0,
        0,
        target.w,
        target.h,
        gl.RGBA,
        gl.HALF_FLOAT,
        new Uint16Array(source, start, target.w * target.h * 4),
      );
    } finally {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    }
  };
  upload(frame.carried, carried, 0);
  upload(frame.previous, calmed, carried.w * carried.h * 8);
}
