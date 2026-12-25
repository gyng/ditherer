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

type DelayOptions = FilterOptionValues & typeof defaults & { _frameIndex?: number };

/** What all kept frames may take. Longer delays of large pictures are kept smaller. */
const MOST_BYTES = 256 * 1024 * 1024;

type State = { kept: FilterCanvas[]; newest: number; frame: number | null; size: string };
const stateOf = createEntryState<State>(() => ({ kept: [], newest: -1, frame: null, size: "" }));

const draw = (from: FilterCanvas, to: FilterCanvas) => {
  const context = to.getContext("2d") as CanvasRenderingContext2D | null;
  if (!context) return;
  context.clearRect(0, 0, to.width, to.height);
  context.drawImage(from as CanvasImageSource, 0, 0, to.width, to.height);
};

const delay = (input: FilterCanvas, options: DelayOptions = defaults) => {
  const wanted = Number(options.frames ?? defaults.frames);
  const frames = Math.max(1, Math.min(60, Math.round(Number.isFinite(wanted) ? wanted : 8)));
  const { width, height } = input;
  const share = Math.min(1, Math.sqrt(MOST_BYTES / (width * height * 4 * (frames + 1))));
  const size = [width, height, frames].join();
  const state = stateOf(options);
  if (state.size !== size) Object.assign(state, { kept: [], newest: -1, frame: null, size });
  const frame = options._frameIndex ?? 0;
  // Drawn again, as when a setting changes on a still, it is no later frame.
  if (state.frame !== frame) state.newest = (state.newest + 1) % (frames + 1);
  state.frame = frame;
  if (!state.kept[state.newest]) {
    const fresh = cloneCanvas(input, false) as FilterCanvas;
    fresh.width = Math.max(1, Math.round(width * share));
    fresh.height = Math.max(1, Math.round(height * share));
    state.kept[state.newest] = fresh;
  }
  draw(input, state.kept[state.newest]);
  // Until there are enough, the first one stands in.
  const full = state.kept.length > frames;
  const oldest = state.kept[full ? (state.newest + 1) % (frames + 1) : 0];
  const output = cloneCanvas(input, false) as FilterCanvas;
  draw(oldest, output);
  return output;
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
