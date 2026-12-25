import { createEntryState } from "../utils/entryState";
import { RANGE } from "../constants/controlTypes";
import { cloneCanvas } from "../utils/index";
import { defineFilter } from "./types";

type State = {
  heldFrame: Uint8ClampedArray | null;
  heldW: number;
  heldH: number;
  lastHoldFrames: number;
  holdCounter: number;
};
const createState = (): State => ({
  heldFrame: null,
  heldW: 0,
  heldH: 0,
  lastHoldFrames: 0,
  holdCounter: 0,
});
const stateOf = createEntryState(createState);
// That of the entry which is drawn now.
let state = createState();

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

const stopMotion = (input: any, options = defaults) => {
  state = stateOf(options);
  const { holdFrames } = options;
  const frameIndex = Number((options as { _frameIndex?: number })._frameIndex ?? 0);
  const output = cloneCanvas(input, false);
  const inputCtx = input.getContext("2d");
  const outputCtx = output.getContext("2d");
  if (!inputCtx || !outputCtx) return input;

  const W = input.width,
    H = input.height;
  const capture = () => new Uint8ClampedArray(inputCtx.getImageData(0, 0, W, H).data);

  // Frame 0 is a new video or a still, which must not show what was held before.
  if (
    !state.heldFrame ||
    frameIndex === 0 ||
    state.heldW !== W ||
    state.heldH !== H ||
    state.lastHoldFrames !== holdFrames
  ) {
    state.heldFrame = capture();
    state.heldW = W;
    state.heldH = H;
    state.lastHoldFrames = holdFrames;
    state.holdCounter = 0;
  } else if (state.holdCounter >= holdFrames - 1) {
    state.heldFrame = capture();
    state.holdCounter = 0;
  } else {
    state.holdCounter++;
  }

  outputCtx.putImageData(new ImageData(new Uint8ClampedArray(state.heldFrame), W, H), 0, 0);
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
