import { RANGE } from "../constants/controlTypes";
import { createEntryState } from "../utils/entryState";
import { cloneCanvas } from "../utils/index";
import { defineFilter, type FilterCanvas, type FilterOptionValues } from "./types";

export const optionTypes = {
  frames: {
    type: RANGE,
    range: [1, 60],
    step: 1,
    default: 8,
    label: "Delay",
    desc: "How many frames ago the picture is from",
  },
};

export const defaults = { frames: optionTypes.frames.default };

type DelayOptions = FilterOptionValues &
  typeof defaults & { _frameIndex?: number; _isAnimating?: boolean };

/** What all kept frames may take. Longer delays of large pictures are kept smaller. */
const MOST_BYTES = 256 * 1024 * 1024;
/** Further apart, it was off meanwhile. */
const FRAMES_APART = 4;

type State = {
  /** The latest first. They can differ in size, as the working resolution can change. */
  kept: FilterCanvas[];
  frame: number;
  shape: number;
  /** The longest delay so far, as one that changes can go back to it. */
  most: number;
  /** What a paused video looks like in small, to tell when it was edited or moved. */
  paused: Uint8ClampedArray | null;
};
const stateOf = createEntryState<State>(() => ({
  kept: [],
  frame: 0,
  shape: 0,
  most: 0,
  paused: null,
}));

const draw = (from: FilterCanvas, to: FilterCanvas) => {
  const context = to.getContext("2d") as CanvasRenderingContext2D | null;
  if (!context) return;
  context.clearRect(0, 0, to.width, to.height);
  context.drawImage(from as CanvasImageSource, 0, 0, to.width, to.height);
};

const SMALL = 16;
const small = (from: FilterCanvas) => {
  const canvas = cloneCanvas(from, false) as FilterCanvas;
  Object.assign(canvas, { width: SMALL, height: SMALL });
  draw(from, canvas);
  const context = canvas.getContext("2d") as CanvasRenderingContext2D | null;
  return context?.getImageData(0, 0, SMALL, SMALL).data ?? new Uint8ClampedArray();
};
const apart = (a: Uint8ClampedArray, b: Uint8ClampedArray) =>
  a.reduce((sum, value, index) => sum + Math.abs(value - b[index]!), 0) / Math.max(1, a.length);

const delay = (input: FilterCanvas, options: DelayOptions = defaults) => {
  const wanted = Number(options.frames ?? defaults.frames);
  const frames = Math.max(1, Math.min(60, Math.round(Number.isFinite(wanted) ? wanted : 8)));
  const { width, height } = input;
  const state = stateOf(options);
  const frame = options._frameIndex ?? 0;
  const passed = frame - state.frame;
  const isSameShape = Math.abs(state.shape / (width / height) - 1) < 0.02;
  if (!isSameShape || passed < 0 || (options._isAnimating && passed > FRAMES_APART))
    Object.assign(state, { kept: [], most: 0 });
  const { kept } = state;
  const show = () => {
    const output = cloneCanvas(input, false) as FilterCanvas;
    // Until there are enough, the first one stands in.
    draw(kept[Math.min(frames, kept.length - 1)]!, output);
    return output;
  };
  if (!options._isAnimating) {
    if (kept.length === 0) return input;
    // Paused, it stays as it was. Edited or moved, it is a still, and nothing went before.
    const now = small(input);
    const isPaused = state.paused
      ? apart(now, state.paused) < 0.5
      : apart(now, small(kept[0]!)) < 12;
    state.paused ??= now;
    if (isPaused) return show();
    state.kept = [];
    return input;
  }

  Object.assign(state, {
    frame,
    shape: width / height,
    most: Math.max(state.most, frames),
    paused: null,
  });
  const { most } = state;
  // Drawn again, as when a setting changes between two frames, it is the same one.
  const again = passed === 0 ? kept.shift() : undefined;
  const target =
    again ??
    (kept.length > most ? kept.pop() : undefined) ??
    (cloneCanvas(input, false) as FilterCanvas);
  const share = Math.min(1, Math.sqrt(MOST_BYTES / (width * height * 4 * (most + 1))));
  const size = {
    width: Math.max(1, Math.round(width * share)),
    height: Math.max(1, Math.round(height * share)),
  };
  if (target.width !== size.width || target.height !== size.height) Object.assign(target, size);
  draw(input, target);
  kept.unshift(target);

  return show();
};

export default defineFilter<DelayOptions>({
  name: "Delay",
  func: delay as never,
  options: defaults,
  optionTypes,
  defaults,
  description: "Shows the video as it was some frames ago. On a branch it makes echoes",
  temporal: true,
  noGL: "it only keeps frames and shows them later",
  noWASM: "it only keeps frames and shows them later",
});
