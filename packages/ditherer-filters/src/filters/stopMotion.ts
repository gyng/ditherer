import { createEntryState } from "../utils/entryState";
import { RANGE } from "../constants/controlTypes";
import { cloneCanvas } from "../utils/index";
import { defineFilter } from "./types";

type State = {
  entry: string | undefined;
  heldFrame: Uint8ClampedArray<ArrayBuffer> | null;
  lastFrame: number;
  heldW: number;
  heldH: number;
  lastHoldFrames: number;
  holdCounter: number;
};
const createState = (): State => ({
  entry: undefined,
  heldFrame: null,
  lastFrame: -1,
  heldW: 0,
  heldH: 0,
  lastHoldFrames: 0,
  holdCounter: 0,
});
const stateOf = createEntryState(createState);

export const optionTypes = {
  holdFrames: {
    type: RANGE,
    range: [2, 30],
    step: 1,
    default: 6,
    desc: "How many frames to hold before capturing a new pose",
  },
};

export const defaults = {
  holdFrames: optionTypes.holdFrames.default,
};

// A calibration draw follows the canvas draw of that same frame. Read the
// held pose again without consuming another tick or replacing the snapshot.
export function heldSource(
  width: number,
  height: number,
  holdFrames: number,
  frameIndex: number,
  slot: number,
  trial = false,
  entry?: string,
) {
  const state = stateOf({ _chainIndex: slot });
  const valid =
    state.entry === entry &&
    state.heldW === width &&
    state.heldH === height &&
    state.lastHoldFrames === holdFrames &&
    frameIndex >= state.lastFrame;
  // Repainting a paused frame does not consume another frame of the hold.
  // A real draw at zero always starts a new sequence.
  const repeat = valid && state.lastFrame === frameIndex && (trial || frameIndex !== 0);
  const pixels =
    valid && (repeat || (frameIndex !== 0 && state.holdCounter < holdFrames - 1))
      ? (state.heldFrame ?? undefined)
      : undefined;
  return {
    pixels,
    commit: (input: Uint8ClampedArray) => {
      if (trial || repeat) return;
      state.entry = entry;
      state.lastFrame = frameIndex;
      if (pixels) {
        state.holdCounter++;
        return;
      }
      state.heldFrame = input.slice();
      state.heldW = width;
      state.heldH = height;
      state.lastHoldFrames = holdFrames;
      state.holdCounter = 0;
    },
  };
}

const stopMotion = (input: any, options = defaults) => {
  const {
    _frameIndex = 0,
    _chainIndex = 0,
    _chainEntryId,
  } = options as {
    _frameIndex?: number;
    _chainIndex?: number;
    _chainEntryId?: string;
  };
  const output = cloneCanvas(input, false);
  const inputCtx = input.getContext("2d");
  const outputCtx = output.getContext("2d");
  if (!inputCtx || !outputCtx) return input;

  const { width, height } = input;
  const frame = heldSource(
    width,
    height,
    options.holdFrames,
    Number(_frameIndex),
    Number(_chainIndex),
    false,
    _chainEntryId,
  );
  const pixels = frame.pixels ?? inputCtx.getImageData(0, 0, width, height).data;
  outputCtx.putImageData(new ImageData(pixels, width, height), 0, 0);
  frame.commit(pixels);
  return output;
};

export default defineFilter({
  name: "Stop Motion",
  func: stopMotion,
  optionTypes,
  options: defaults,
  defaults,
  description: "Hold each captured frame for several beats to create a choppy stop-motion feel",
  temporal: true,
  noGL: "frame-hold has no per-pixel math; a GL roundtrip would only add upload+readback latency",
  noWASM: "no per-pixel math; one-time canvas copy only",
});
