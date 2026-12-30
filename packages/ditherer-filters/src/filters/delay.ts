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
  typeof defaults & { _frameIndex?: number; _isAnimating?: boolean; _chainEntryId?: string };

/** What all kept frames may take. Longer delays of large pictures are kept smaller. */
const MOST_BYTES = 256 * 1024 * 1024;
/** Further apart, it was off meanwhile. */
const FRAMES_APART = 4;

type State = {
  entry: string | undefined;
  /** The latest first. They can differ in size, as the working resolution can change. */
  kept: (FilterCanvas | ImageData)[];
  frame: number;
  shape: number;
  /** The longest delay so far, as one that changes can go back to it. */
  most: number;
  /** What a paused video looks like in small, to tell when it was edited or moved. */
  paused: Uint8ClampedArray | null;
};
const stateOf = createEntryState<State>(() => ({
  entry: undefined,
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

export function delayLength(value: unknown) {
  const n = Number(value ?? defaults.frames);
  return Math.max(1, Math.min(60, Math.round(Number.isFinite(n) ? n : defaults.frames)));
}

export const fitsDelay = (width: number, height: number, frames: number) =>
  width * height * 4 * (frames + 1) <= MOST_BYTES;

// Both renderers read the same timeline. An uncommitted GPU trial must never
// shift it, including when a repeated frame replaces the current picture.
function timeline(options: DelayOptions, width: number, height: number) {
  const frames = delayLength(options.frames);
  const state = stateOf(options);
  const frame = options._frameIndex ?? 0;
  const entry = options._chainEntryId;
  const passed = frame - state.frame;
  // An edit can put a different delay at this position. Do not read
  // its frames or evict them until a replacement draw actually commits.
  const same =
    state.entry === entry &&
    Math.abs(state.shape / (width / height) - 1) < 0.02 &&
    passed >= 0 &&
    (!options._isAnimating || passed <= FRAMES_APART);
  const kept = same ? state.kept : [];
  const most = Math.max(same ? state.most : 0, frames);
  const repeat = passed === 0;
  const commit = () => {
    Object.assign(state, { entry, frame, shape: width / height, most, paused: null, kept });
    return repeat ? kept.shift() : kept.length > most ? kept.pop() : undefined;
  };
  return { frames, state, kept, most, repeat, commit };
}

export function delayedSource(
  width: number,
  height: number,
  frames: number,
  frame: number,
  slot: number,
  entry: string,
) {
  const line = timeline(
    { frames, _frameIndex: frame, _chainIndex: slot, _chainEntryId: entry, _isAnimating: true },
    width,
    height,
  );
  if (!fitsDelay(width, height, line.most)) return null;
  const { kept, repeat } = line;
  const prior = kept[Math.min(frames - (repeat ? 0 : 1), kept.length - 1)];
  let pixels: ArrayBuffer | undefined;
  if (prior && !(repeat && kept.length === 1)) {
    if (prior.width !== width || prior.height !== height) return null;
    const image =
      "data" in prior ? prior : prior.getContext("2d")?.getImageData(0, 0, width, height);
    if (!image) return null;
    pixels = image.data.buffer;
  }
  return {
    pixels,
    commit: (image: ImageData) => {
      line.commit();
      kept.unshift(image);
    },
  };
}

const delay = (input: FilterCanvas, options: DelayOptions = defaults) => {
  const { width, height } = input;
  const { frames, state, kept, most, commit } = timeline(options, width, height);
  // A frame kept by WebGPU is already packed. Materialize it only when
  // canvas scaling or the pause detector actually needs it.
  const canvasAt = (index: number): FilterCanvas => {
    const saved = kept[index]!;
    if (!("data" in saved)) return saved;
    const canvas = cloneCanvas(input, false) as FilterCanvas;
    if (canvas.width !== saved.width || canvas.height !== saved.height)
      Object.assign(canvas, { width: saved.width, height: saved.height });
    canvas.getContext("2d")?.putImageData(saved, 0, 0);
    kept[index] = canvas;
    return canvas;
  };
  const show = () => {
    const output = cloneCanvas(input, false) as FilterCanvas;
    // Until there are enough, the first one stands in.
    draw(canvasAt(Math.min(frames, kept.length - 1)), output);
    return output;
  };
  if (!options._isAnimating) {
    if (kept !== state.kept)
      Object.assign(state, { entry: options._chainEntryId, kept, most: 0, paused: null });
    if (kept.length === 0) return input;
    // Paused, it stays as it was. Edited or moved, it is a still, and nothing went before.
    const now = small(input);
    const isPaused = state.paused
      ? apart(now, state.paused) < 0.5
      : apart(now, small(canvasAt(0))) < 12;
    state.paused ??= now;
    if (isPaused) return show();
    state.kept = [];
    return input;
  }

  const reusable = commit();
  const target =
    reusable && !("data" in reusable) ? reusable : (cloneCanvas(input, false) as FilterCanvas);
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
