import { colorRun } from "./utils/colorFusion";
import { renderColorRun } from "./utils/colorPass";
import { filterIndex, getFilterHistory } from "./filters/index";
import type {
  FilterCanvas,
  FilterDefinition,
  FilterOptionValues,
  FrameTiming,
} from "./filters/types";
import { graphicsFrame, checkGraphics } from "./gl/lifetime";
import { trimUploadPool, releasePooledTextures, glAvailable, glUnavailableStub } from "./gl/index";
import { releaseFloatTextures } from "./gl/fft2d";
import {
  clearCanvasPool,
  getFilterStatus,
  logFilterBackend,
  logFilterDispatched,
  releasePooledCanvas,
} from "./utils/index";
import { ofSize, restoreFromFilter, shrinkForFilter, validResolution } from "./utils/resolution";
import { mixWithInput, validMix, type FilterMix } from "./utils/mix";
import { trackAreas, type FilterArea } from "./utils/area";
import { withoutOff, type FilterBranch } from "./utils/branch";
import { clearMotionVectorsState } from "./filters/motionVectors";
import { releaseIdleEntries } from "./utils/entryState";
import { releaseJpegArtifactFloatTextures } from "./filters/jpegArtifactGL";

export interface FilterChainEntry {
  id: string;
  filter: string | FilterDefinition;
  displayName?: string;
  options?: FilterOptionValues;
  enabled?: boolean;
  /** The share of the full size to work at, from 0 to 1. The result comes back at full size. */
  resolution?: number;
  /** How much of the filter shows, and where. All of it if left out. */
  mix?: FilterMix;
  /**
   * The painted part of the picture it is for. The filters of an area have to be next to each
   * other. They start from the original picture, and the result is laid over what is below.
   */
  area?: FilterArea;
  /**
   * The branch it is on. The filters of a branch have to be next to each other. The result is
   * laid over that of the main line.
   */
  branch?: FilterBranch;
}

export interface TemporalFilterState {
  prevOutputs: Map<string, Uint8ClampedArray>;
  prevInputs: Map<string, Uint8ClampedArray>;
  ema: Map<string, Float32Array>;
  frameIndex: number;
}

export interface FilterRuntimeOptions {
  linearize?: boolean;
  wasmAcceleration?: boolean;
  webglAcceleration?: boolean;
  emaAlpha?: number;
  onError?: (error: Error, entry: FilterChainEntry) => void;
}

export interface FilterStepResult {
  id: string;
  name: string;
  filterName: string;
  canvas: FilterCanvas;
  ms: number;
  backend?: string;
  error?: string;
}

export interface ProcessFrameOptions extends FrameTiming {
  frameIndex?: number;
  isAnimating?: boolean;
  linearize?: boolean;
  wasmAcceleration?: boolean;
  webglAcceleration?: boolean;
  hasVideoInput?: boolean;
  degaussFrame?: number;
  startIndex?: number;
  /** The original picture, where the input is what earlier filters made of it. */
  source?: FilterCanvas;
  dispatch?: unknown;
  temporalState?: TemporalFilterState;
  resolveOptions?: (
    entry: FilterChainEntry,
    index: number,
    defaults: FilterOptionValues,
  ) => FilterOptionValues | undefined;
  onStep?: (step: FilterStepResult, index: number) => void;
  shouldAbort?: () => boolean;
  /**
   * Keep every step canvas checked out for preview/result consumers. Defaults
   * to true for API compatibility. When false, superseded step canvases are
   * ephemeral and must not be read from `result.steps` after processing.
   */
  retainStepCanvases?: boolean;
  /** When not retaining canvases, render these fused intermediates for
   * synchronous inspection by onStep. Copy what you need before it returns. */
  previewStep?: (id: string) => boolean;
}

export interface FilterChainResult {
  canvas: FilterCanvas;
  steps: FilterStepResult[];
  totalTime: number;
  frameIndex: number;
}

export interface FilterSession {
  readonly state: TemporalFilterState;
  getChain(): readonly FilterChainEntry[];
  setChain(chain: readonly FilterChainEntry[]): void;
  process(input: FilterCanvas, options?: ProcessFrameOptions): Promise<FilterChainResult>;
  reset(): void;
  dispose(): void;
}

const createTemporalState = (): TemporalFilterState => ({
  prevOutputs: new Map(),
  prevInputs: new Map(),
  ema: new Map(),
  frameIndex: 0,
});

const isCanvas = (value: unknown): value is FilterCanvas =>
  typeof value === "object" &&
  value !== null &&
  "width" in value &&
  "height" in value &&
  "getContext" in value &&
  typeof (value as { getContext?: unknown }).getContext === "function";

const get2dContext = (canvas: FilterCanvas) =>
  canvas.getContext("2d", { willReadFrequently: true }) as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null;

const clonePaletteOption = (value: unknown): unknown => {
  if (typeof value !== "object" || value === null) return value;
  const palette = value as Record<string, unknown>;
  const paletteOptions =
    typeof palette.options === "object" && palette.options !== null
      ? { ...(palette.options as Record<string, unknown>) }
      : palette.options;
  return { ...palette, options: paletteOptions };
};

const resolveEntry = (entry: FilterChainEntry): FilterDefinition | undefined =>
  typeof entry.filter === "string" ? filterIndex[entry.filter] : entry.filter;

const resolveEntryOptions = (
  entry: FilterChainEntry,
  filter: FilterDefinition,
): FilterOptionValues => {
  const base = filter.options ?? filter.defaults ?? {};
  const options: FilterOptionValues = { ...base, ...entry.options };
  if ("palette" in options) options.palette = clonePaletteOption(options.palette);
  return options;
};

const now = (): number => (typeof performance !== "undefined" ? performance.now() : Date.now());

export const runFilterChain = async (
  input: FilterCanvas,
  chain: readonly FilterChainEntry[],
  runtime: FilterRuntimeOptions = {},
  frame: ProcessFrameOptions = {},
): Promise<FilterChainResult> => {
  const temporal = frame.temporalState ?? createTemporalState();
  const ticket = graphicsFrame();
  checkGraphics(ticket);
  const frameIndex = frame.frameIndex ?? temporal.frameIndex;
  const enabled = withoutOff(chain, (entry) => entry.enabled !== false);
  const colors = colorRun(enabled, resolveEntry, (entry, index) => {
    const defaults = resolveEntryOptions(entry, resolveEntry(entry)!);
    return frame.resolveOptions?.(entry, index, defaults) ?? defaults;
  });
  const startIndex = Math.max(0, frame.startIndex ?? 0);
  const emaAlpha = Math.min(1, Math.max(0, runtime.emaAlpha ?? 0.1));
  const linearize = frame.linearize ?? runtime.linearize ?? true;
  const wasmAcceleration = frame.wasmAcceleration ?? runtime.wasmAcceleration ?? true;
  const webglAcceleration = frame.webglAcceleration ?? runtime.webglAcceleration ?? true;
  const isAnimating = frame.isAnimating ?? false;
  const retainStepCanvases = frame.retainStepCanvases ?? true;
  const source = frame.source ?? input;
  const areas = trackAreas(enabled, source, webglAcceleration);
  /** Belongs to the caller, or is still needed. */
  const isKept = (one: FilterCanvas) =>
    one === input || one === source || areas.waiting().includes(one);
  let canvas = input;
  const releaseAll = () => {
    for (const one of new Set([canvas, ...areas.waiting()]))
      if (one !== input && one !== source) releasePooledCanvas(one);
  };
  let totalTime = 0;
  const steps: FilterStepResult[] = [];
  let aborted = false;
  let uncommittedOutput: FilterCanvas | null = null;
  /** A smaller copy for a filter that works at a lower resolution. */
  let shrunk: FilterCanvas | null = null;

  try {
    for (let index = startIndex; index < enabled.length; index += 1) {
      if (frame.shouldAbort?.()) {
        aborted = true;
        break;
      }
      const entry = enabled[index];
      const filter = resolveEntry(entry);
      canvas = areas.enter(index, canvas);
      if (!filter) {
        const error = new Error(`Unknown filter: ${String(entry.filter)}`);
        runtime.onError?.(error, entry);
        canvas = areas.leave(index, canvas)?.canvas ?? canvas;
        steps.push({
          id: entry.id,
          name: entry.displayName ?? String(entry.filter),
          filterName: String(entry.filter),
          canvas,
          ms: 0,
          error: error.message,
        });
        continue;
      }

      const resolved = colors.options(index);
      const history = getFilterHistory(filter, resolved);
      if (!history.prevInput) temporal.prevInputs.delete(entry.id);
      if (!history.prevOutput) temporal.prevOutputs.delete(entry.id);
      if (!history.ema) temporal.ema.delete(entry.id);
      const shrinkStarted = now();
      const work = shrinkForFilter(canvas, validResolution(entry.resolution));
      if (work !== canvas) shrunk = work;
      const shrinkMs = now() - shrinkStarted;
      const inputContext = history.prevInput || history.ema ? get2dContext(work) : null;
      const inputSnapshot = inputContext
        ? inputContext.getImageData(0, 0, work.width, work.height).data
        : null;
      const group = colors.plan(index, resolved, webglAcceleration);
      if (group === null) {
        const start = now();
        const inspect = retainStepCanvases || (frame.onStep && frame.previewStep?.(entry.id));
        const preview = inspect ? renderColorRun(work, colors.prefix(index), linearize) : canvas;
        const step = {
          id: entry.id,
          name: entry.displayName ?? filter.name,
          filterName: filter.name,
          canvas: preview,
          ms: now() - start,
          backend: "Fused",
        };
        steps.push(step);
        totalTime += step.ms;
        if (inspect) {
          try {
            frame.onStep?.(step, index);
          } finally {
            if (!retainStepCanvases && preview !== canvas) releasePooledCanvas(preview);
          }
        }
        continue;
      }
      const options: FilterOptionValues & {
        palette?: Record<string, unknown>;
      } = {
        ...resolved,
        _chainIndex: index,
        _chainEntryId: entry.id,
        _linearize: linearize,
        _wasmAcceleration: wasmAcceleration,
        _webglAcceleration: webglAcceleration,
        _hasVideoInput: frame.hasVideoInput ?? false,
        _prevOutput: temporal.prevOutputs.get(entry.id) ?? null,
        _inputPixels: inputSnapshot,
        _prevInput: ofSize(temporal.prevInputs.get(entry.id), work),
        _ema: ofSize(temporal.ema.get(entry.id), work),
        _frameIndex: frameIndex,
        _mediaTime: frame.mediaTime,
        _playbackTime: frame.playbackTime,
        _degaussFrame: frame.degaussFrame ?? -2147483648,
        _isAnimating: isAnimating,
      };
      if (options.palette?.options && typeof options.palette.options === "object") {
        options.palette = {
          ...options.palette,
          options: {
            ...(options.palette.options as Record<string, unknown>),
            _wasmAcceleration: wasmAcceleration,
          },
        };
      }

      const started = now();
      let backend: string | undefined;
      let errorMessage: string | undefined;
      let caughtError: Error | undefined;
      let drawn: FilterCanvas = work;
      /** At full size, before it is mixed with the picture it started from. */
      let restored: FilterCanvas = canvas;
      let output: FilterCanvas = canvas;
      try {
        if (filter.requiresGL && !glAvailable()) {
          drawn = glUnavailableStub(work.width, work.height);
          logFilterBackend(filter.name, "GL-unavailable", "WebGL2 required but unavailable");
          backend = getFilterStatus(filter.name)?.label;
        } else {
          const previous = getFilterStatus(filter.name);
          const raw = group
            ? renderColorRun(work, group, linearize)
            : filter.func(work, options, frame.dispatch);
          backend = group ? "WebGL2" : logFilterDispatched(filter.name, filter, previous);
          const candidate = group ? raw : await raw;
          if (isCanvas(candidate)) {
            drawn = candidate;
          }
        }
        restored = restoreFromFilter(drawn, work, canvas, options);
        output = mixWithInput(canvas, restored, validMix(entry.mix), webglAcceleration);
      } catch (cause) {
        caughtError = cause instanceof Error ? cause : new Error(String(cause));
        errorMessage = caughtError.message;
      }
      if (output !== canvas) uncommittedOutput = output;
      const release = () => {
        for (const spent of new Set([restored, drawn, work]))
          if (spent !== canvas && spent !== output) releasePooledCanvas(spent);
        shrunk = null;
      };
      if (frame.shouldAbort?.()) {
        release();
        if (uncommittedOutput) {
          releasePooledCanvas(uncommittedOutput);
          uncommittedOutput = null;
        }
        aborted = true;
        break;
      }
      if (caughtError) runtime.onError?.(caughtError, entry);
      const elapsed = now() - started + shrinkMs;
      totalTime += elapsed;

      if (inputSnapshot && history.prevInput) temporal.prevInputs.set(entry.id, inputSnapshot);
      if (inputSnapshot && history.ema) {
        const previousEma = temporal.ema.get(entry.id);
        if (!previousEma || previousEma.length !== inputSnapshot.length) {
          temporal.ema.set(entry.id, new Float32Array(inputSnapshot));
        } else {
          const inverseAlpha = 1 - emaAlpha;
          for (let pixel = 0; pixel < previousEma.length; pixel += 1) {
            previousEma[pixel] =
              previousEma[pixel] * inverseAlpha + inputSnapshot[pixel] * emaAlpha;
          }
        }
      }

      const outputContext = history.prevOutput ? get2dContext(drawn) : null;
      if (outputContext) {
        temporal.prevOutputs.set(
          entry.id,
          outputContext.getImageData(0, 0, drawn.width, drawn.height).data,
        );
      }
      release();
      const previousCanvas = canvas;
      canvas = output;
      uncommittedOutput = null;
      const left = areas.leave(index, output);
      if (left) {
        canvas = left.canvas;
        // No step shows the area or the branch on its own.
        if (output !== previousCanvas) releasePooledCanvas(output);
        if (left.between) releasePooledCanvas(left.between);
        if (!retainStepCanvases)
          for (const one of left.spent) if (!isKept(one)) releasePooledCanvas(one);
      }

      const step: FilterStepResult = {
        id: entry.id,
        name: entry.displayName ?? filter.name,
        filterName: filter.name,
        canvas,
        ms: elapsed,
        ...(backend ? { backend } : {}),
        ...(errorMessage ? { error: errorMessage } : {}),
      };
      steps.push(step);
      if (!retainStepCanvases && !isKept(previousCanvas) && previousCanvas !== canvas) {
        releasePooledCanvas(previousCanvas);
      }
      frame.onStep?.(step, index);
    }

    if (aborted && !retainStepCanvases) {
      releaseAll();
      canvas = input;
    }
    checkGraphics(ticket);
    if (!aborted) temporal.frameIndex = frameIndex + 1;
    releaseIdleEntries();
    trimUploadPool();
    return { canvas, steps, totalTime, frameIndex };
  } catch (cause) {
    if (shrunk) releasePooledCanvas(shrunk);
    if (uncommittedOutput && uncommittedOutput !== input) {
      releasePooledCanvas(uncommittedOutput);
    }
    if (!retainStepCanvases) releaseAll();
    throw cause;
  }
};

export const createFilterSession = (
  initialChain: readonly FilterChainEntry[] = [],
  runtime: FilterRuntimeOptions = {},
): FilterSession => {
  const state = createTemporalState();
  let chain = [...initialChain];
  let disposed = false;
  let processing = false;
  let generation = 0;

  return {
    state,
    getChain: () => chain,
    setChain: (next) => {
      if (disposed) throw new Error("FilterSession has been disposed");
      generation += 1;
      chain = [...next];
      const activeIds = new Set(chain.map((entry) => entry.id));
      for (const id of state.prevOutputs.keys())
        if (!activeIds.has(id)) state.prevOutputs.delete(id);
      for (const id of state.prevInputs.keys()) if (!activeIds.has(id)) state.prevInputs.delete(id);
      for (const id of state.ema.keys()) if (!activeIds.has(id)) state.ema.delete(id);
    },
    process: async (input, options = {}) => {
      if (disposed) throw new Error("FilterSession has been disposed");
      if (processing) throw new Error("FilterSession is already processing a frame");
      const frameGeneration = generation;
      processing = true;
      try {
        // Keep writes private until the frame still belongs to this lifecycle.
        // Snapshots are replaced, so only the mutable EMA arrays need copying.
        const frameState: TemporalFilterState = {
          prevOutputs: new Map(state.prevOutputs),
          prevInputs: new Map(state.prevInputs),
          ema: new Map(Array.from(state.ema, ([id, values]) => [id, new Float32Array(values)])),
          frameIndex: state.frameIndex,
        };
        let aborted = false;
        const result = await runFilterChain(input, chain, runtime, {
          ...options,
          temporalState: frameState,
          shouldAbort: () => {
            aborted = disposed || generation !== frameGeneration || !!options.shouldAbort?.();
            return aborted;
          },
        });
        if (!aborted && !disposed && generation === frameGeneration)
          Object.assign(state, frameState);
        return result;
      } finally {
        processing = false;
      }
    },
    reset: () => {
      generation += 1;
      state.prevOutputs.clear();
      state.prevInputs.clear();
      state.ema.clear();
      state.frameIndex = 0;
      clearMotionVectorsState();
    },
    dispose: () => {
      generation += 1;
      state.prevOutputs.clear();
      state.prevInputs.clear();
      state.ema.clear();
      chain = [];
      disposed = true;
    },
  };
};

export const disposeSharedFilterResources = (): void => {
  clearCanvasPool();
  clearMotionVectorsState();
  releasePooledTextures();
  releaseFloatTextures();
  releaseJpegArtifactFloatTextures();
};
