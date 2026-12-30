import { ACTION, RANGE, ENUM, PALETTE } from "../constants/controlTypes";
import { nearest } from "../palettes/index";
import { applyPaletteToBuffer } from "../palettes/backend";
import { cloneCanvas, getBufferIndex } from "../utils/index";
import { sourcePixels } from "../utils/sourcePixels";
import { createEntryState } from "../utils/entryState";
import { simulationStart } from "../utils/simulation";
import { defineFilter } from "./types";

const RULE = { CONWAY: "CONWAY", HIGHLIFE: "HIGHLIFE", SEEDS: "SEEDS" };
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

type CellPlane = Uint8Array<ArrayBuffer> | Uint32Array<ArrayBuffer>;
export const cellSettings = (o: Partial<Record<keyof typeof defaults, unknown>>) => ({
  cellSize: Math.max(1, Math.round(Number(o.cellSize ?? defaults.cellSize))),
  rule: String(o.rule ?? defaults.rule),
  threshold: Number(o.threshold ?? defaults.threshold),
  freshInjectionEvery: Number(o.freshInjectionEvery ?? defaults.freshInjectionEvery),
});
type Settings = ReturnType<typeof cellSettings>;
type Generation = {
  settings: Settings;
  seen: ReturnType<typeof simulationStart>["next"];
  grid: CellPlane;
  previous: CellPlane | undefined;
};
const stateOf = createEntryState<{ current?: Generation; scratch?: Uint8Array<ArrayBuffer> }>(
  () => ({}),
);

export function cellTurn(
  options: object,
  settings: Settings,
  width: number,
  height: number,
  readPixels: () => Uint8ClampedArray | null,
  trial = false,
) {
  const holder = stateOf(options);
  const old = holder.current;
  const { next, restart } = simulationStart(old?.seen, options, width, height, readPixels);
  const { rule, cellSize, threshold, freshInjectionEvery: every } = settings;
  const same =
    old &&
    old.seen.entry === next.entry &&
    old.seen.width === width &&
    old.seen.height === height &&
    old.settings.rule === rule &&
    old.settings.cellSize === cellSize &&
    old.settings.threshold === threshold &&
    old.settings.freshInjectionEvery === every;
  const previous = same
    ? trial && old.seen.frame === next.frame
      ? old.previous
      : !restart
        ? old.grid
        : undefined
    : undefined;
  return {
    previous,
    scratch: holder.scratch,
    inject: !previous || (every > 0 && next.frame > 0 && next.frame % every === 0),
    commit(grid: CellPlane, scratch?: Uint8Array<ArrayBuffer>) {
      if (trial) return;
      holder.current = { settings, seen: next, grid, previous };
      if (scratch) holder.scratch = scratch;
      else delete holder.scratch;
    },
  };
}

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
  const cutoff = threshold * 10000;
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < columns; x += 1) {
      const i = getBufferIndex(
        Math.min(width - 1, x * cellSize + middle),
        Math.min(height - 1, y * cellSize + middle),
        width,
      );
      // Keep ties exact. Floating sums can put gray 144 just above 144.
      const lum = 2126 * buf[i] + 7152 * buf[i + 1] + 722 * buf[i + 2];
      if (lum > cutoff) {
        grid[y * columns + x] = 1;
      }
    }
  }
};

// The next state for (alive << 4 | live neighbors).
export const getTransitions = (rule: string): Uint8Array => {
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
  const { steps, palette } = options;
  const settings = cellSettings(options);
  const { cellSize, rule, threshold } = settings;
  const output = cloneCanvas(input, false);
  const outputCtx = output.getContext("2d");
  const buf = sourcePixels(input, output);
  if (!buf || !outputCtx) return input;

  const W = input.width,
    H = input.height;
  const columns = Math.ceil(W / cellSize),
    rows = Math.ceil(H / cellSize);
  const turn = cellTurn(options, settings, W, H, () => buf);
  // Preserve the input to the most recent generation for a renderer trial.
  let grid = turn.previous ? new Uint8Array(turn.previous) : new Uint8Array(columns * rows);
  let scratch = turn.scratch?.length === grid.length ? turn.scratch : new Uint8Array(grid.length);
  if (turn.inject) injectSourceState(buf, W, H, threshold, grid, cellSize);
  const next = getTransitions(rule);
  for (let step = 0; step < steps; step++) {
    advance(grid, scratch, columns, rows, next);
    [grid, scratch] = [scratch, grid];
  }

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
  turn.commit(grid, scratch);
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
