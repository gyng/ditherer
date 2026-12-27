import { ACTION, RANGE, ENUM, PALETTE } from "../constants/controlTypes";
import { nearest } from "../palettes/index";
import { applyPaletteToBuffer } from "../palettes/backend";
import { cloneCanvas, getBufferIndex } from "../utils/index";
import { chainSlot, createRestartCheck } from "../utils/simulation";
import { defineFilter } from "./types";

const RULE = { CONWAY: "CONWAY", HIGHLIFE: "HIGHLIFE", SEEDS: "SEEDS" };
type State = {
  grid: Uint8Array;
  scratch: Uint8Array;
  rule: string;
  cellSize: number;
  threshold: number;
  freshInjectionEvery: number;
};
const states = new Map<number, State>();
const mustRestart = createRestartCheck();

export const optionTypes = {
  rule: {
    type: ENUM,
    options: [
      { name: "Conway (B3/S23)", value: RULE.CONWAY },
      { name: "Highlife (B36/S23)", value: RULE.HIGHLIFE },
      { name: "Seeds (B2/S)", value: RULE.SEEDS },
    ],
    default: RULE.CONWAY,
    desc: "Cellular automaton ruleset",
  },
  cellSize: { type: RANGE, range: [1, 32], step: 1, default: 4, desc: "Width of a cell in pixels" },
  steps: { type: RANGE, range: [1, 50], step: 1, default: 5, desc: "Simulation steps per frame" },
  threshold: {
    type: RANGE,
    range: [0, 255],
    step: 1,
    default: 128,
    desc: "Luminance cutoff for initial alive/dead state",
  },
  freshInjectionEvery: {
    type: RANGE,
    range: [0, 120],
    step: 1,
    default: 0,
    desc: "Inject fresh live cells from the source image every N frames; 0 disables periodic injection",
  },
  animSpeed: {
    type: RANGE,
    rate: true,
    range: [1, 30],
    step: 1,
    default: 8,
    desc: "How often to redraw an animated still",
  },
  animate: {
    type: ACTION,
    label: "Animate",
    toggle: true,
    action: (actions: any, inputCanvas: any, _filterFunc: any, options: any) => {
      if (actions.isAnimating()) {
        actions.stopAnimLoop();
      } else {
        actions.startAnimLoop(inputCanvas, options.animSpeed || 8);
      }
    },
    desc: "Keeps running the filter, so that it moves on a still image too",
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette and quantization" },
};

export const defaults = {
  rule: optionTypes.rule.default,
  cellSize: optionTypes.cellSize.default,
  steps: optionTypes.steps.default,
  threshold: optionTypes.threshold.default,
  freshInjectionEvery: optionTypes.freshInjectionEvery.default,
  animSpeed: optionTypes.animSpeed.default,
  palette: { ...optionTypes.palette.default, options: { levels: 2 } },
};

const injectSourceState = (
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  threshold: number,
  grid: Uint8Array,
  cellSize = 1,
) => {
  const columns = Math.ceil(width / cellSize);
  const rows = Math.ceil(height / cellSize);
  const middle = cellSize >> 1;
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < columns; x += 1) {
      const i = getBufferIndex(
        Math.min(width - 1, x * cellSize + middle),
        Math.min(height - 1, y * cellSize + middle),
        width,
      );
      const lum = 0.2126 * buf[i] + 0.7152 * buf[i + 1] + 0.0722 * buf[i + 2];
      if (lum > threshold) {
        grid[y * columns + x] = 1;
      }
    }
  }
};

// The next state for (alive << 4 | live neighbors).
const getTransitions = (rule: string): Uint8Array => {
  const next = new Uint8Array(32);
  const [birth, survive] =
    rule === RULE.HIGHLIFE
      ? [
          [3, 6],
          [2, 3],
        ]
      : rule === RULE.SEEDS
        ? [[2], []]
        : [[3], [2, 3]];
  for (const n of birth) next[n] = 1;
  for (const n of survive) next[16 | n] = 1;
  return next;
};

// One generation on a torus. Three columns of three cells are summed once each.
const advance = (
  grid: Uint8Array,
  out: Uint8Array,
  width: number,
  height: number,
  next: Uint8Array,
) => {
  const columns = new Uint8Array(width);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    const above = ((y + height - 1) % height) * width;
    const below = ((y + 1) % height) * width;
    for (let x = 0; x < width; x += 1) {
      columns[x] = grid[above + x] + grid[row + x] + grid[below + x];
    }
    let left = columns[width - 1];
    let middle = columns[0];
    for (let x = 0; x < width; x += 1) {
      const right = columns[x + 1 === width ? 0 : x + 1];
      const alive = grid[row + x];
      out[row + x] = next[(alive << 4) | (left + middle + right - alive)];
      left = middle;
      middle = right;
    }
  }
};

const cellularAutomata = (input: any, options = defaults) => {
  const { rule, steps, threshold, freshInjectionEvery, palette } = options;
  const frameIndex = (options as { _frameIndex?: number })._frameIndex || 0;
  const output = cloneCanvas(input, false);
  const inputCtx = input.getContext("2d");
  const outputCtx = output.getContext("2d");
  if (!inputCtx || !outputCtx) return input;

  const W = input.width,
    H = input.height;
  const buf = inputCtx.getImageData(0, 0, W, H).data;
  const cellSize = Math.max(1, Math.round(options.cellSize ?? defaults.cellSize));
  const columns = Math.ceil(W / cellSize);
  const rows = Math.ceil(H / cellSize);
  const slot = chainSlot(options);
  let state = states.get(slot);
  if (
    mustRestart(options, W, H, () => buf) ||
    !state ||
    state.rule !== rule ||
    state.cellSize !== cellSize ||
    state.threshold !== threshold ||
    state.freshInjectionEvery !== freshInjectionEvery
  ) {
    state = {
      grid: new Uint8Array(columns * rows),
      scratch: new Uint8Array(columns * rows),
      rule,
      cellSize,
      threshold,
      freshInjectionEvery,
    };
    states.set(slot, state);
    injectSourceState(buf, W, H, threshold, state.grid, cellSize);
  } else if (freshInjectionEvery > 0 && frameIndex > 0 && frameIndex % freshInjectionEvery === 0) {
    injectSourceState(buf, W, H, threshold, state.grid, cellSize);
  }

  const next = getTransitions(rule);
  for (let step = 0; step < steps; step += 1) {
    advance(state.grid, state.scratch, columns, rows, next);
    [state.grid, state.scratch] = [state.scratch, state.grid];
  }
  const { grid } = state;

  // Render: alive cells use original color, dead cells are dark
  const outBuf = new Uint8ClampedArray(buf.length);
  for (let i = 0; i < buf.length; i += 4) {
    const x = (i >> 2) % W;
    const y = ((i >> 2) / W) | 0;
    if (grid[((y / cellSize) | 0) * columns + ((x / cellSize) | 0)]) {
      outBuf[i] = buf[i];
      outBuf[i + 1] = buf[i + 1];
      outBuf[i + 2] = buf[i + 2];
    }
    outBuf[i + 3] = buf[i + 3];
  }
  applyPaletteToBuffer(
    outBuf,
    outBuf,
    W,
    H,
    palette,
    (options as { _wasmAcceleration?: boolean })._wasmAcceleration !== false,
  );

  outputCtx.putImageData(new ImageData(outBuf, W, H), 0, 0);
  return output;
};

export const __testing = {
  injectSourceState,
};

export default defineFilter({
  name: "Cellular Automata",
  func: cellularAutomata,
  optionTypes,
  options: defaults,
  defaults,
  temporal: true,
});
