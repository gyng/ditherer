import { allowCode, type SourceCode } from "../utils/codePolicy";
import { graphicsFrame, checkGraphics, onGraphicsRestored } from "../gl/lifetime";
import { releaseIdleEntries } from "../utils/entryState";
import { filterIndex, getFilterHistory } from "../filters/index";
import type { FilterCanvas, FilterDefinition, FilterOptionValues } from "../filters/types";
import { deserializePalette } from "../palettes/index";
import type { SerializedPalette } from "../palettes/index";
import { grayscale } from "../filters/index";
import {
  logFilterDispatched,
  getFilterWasmStatuses,
  releasePooledCanvas,
  logFilterBackend,
} from "../utils/index";
import { getGLPoolSizes, glAvailable, glUnavailableStub } from "../gl/index";
import { ofSize, restoreFromFilter, shrinkForFilter, validResolution } from "../utils/resolution";
import { mixWithInput, validMix } from "../utils/mix";
import { trackAreas } from "../utils/area";
import type {
  SerializedOptionMap,
  WorkerFilterRequest,
  WorkerFilterResult,
  WorkerPrevOutputFrame,
  WorkerRequestMessage,
  WorkerStepTime,
} from "./types";

type SerializedPaletteOption = Partial<SerializedPalette> & {
  _serialized?: boolean;
} & SerializedOptionMap;

type WorkerFilterOptions = FilterOptionValues & {
  palette?: SerializedPaletteOption;
};
type WorkerMessageTarget = {
  postMessage: (message: unknown, transfer: Transferable[]) => void;
};
type WorkerCanvasLike = FilterCanvas & {
  width: number;
  height: number;
  getContext: (
    contextId: "2d",
  ) => OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
};
type WorkerCanvasFactory = (width: number, height: number) => WorkerCanvasLike;

const isRecord = (value: unknown): value is SerializedOptionMap =>
  typeof value === "object" && value !== null;

const getOptionObject = (value: unknown): SerializedOptionMap => (isRecord(value) ? value : {});

const deserializeOptions = (options: SerializedOptionMap | undefined): WorkerFilterOptions => {
  const opts: WorkerFilterOptions = isRecord(options) ? { ...options } : {};
  if (opts.palette && opts.palette._serialized) {
    opts.palette = deserializePalette(opts.palette);
  }
  return opts;
};

const defaultCanvasFactory: WorkerCanvasFactory = (width, height) =>
  new OffscreenCanvas(width, height) as unknown as WorkerCanvasLike;

const has2dContext = (canvas: unknown): canvas is WorkerCanvasLike =>
  typeof canvas === "object" &&
  canvas !== null &&
  "width" in canvas &&
  "height" in canvas &&
  typeof (canvas as WorkerCanvasLike).getContext === "function";

export const runWorkerFilterRequest = async (
  {
    imageData,
    sourceData,
    sourceWidth,
    sourceHeight,
    width,
    height,
    chain,
    frameIndex,
    mediaTime,
    playbackTime,
    isAnimating,
    stepOutputs = true,
    hasVideoInput = false,
    linearize,
    wasmAcceleration,
    webglAcceleration,
    convertGrayscale,
    prevOutputs,
    prevInputs,
    emaMaps,
    degaussFrame,
  }: WorkerFilterRequest,
  createCanvas: WorkerCanvasFactory = defaultCanvasFactory,
  progress?: (index: number) => void,
): Promise<WorkerFilterResult> => {
  const ticket = graphicsFrame();
  checkGraphics(ticket);
  let canvas = createCanvas(width, height);
  /** What areas and some branches start from. It stays until the end. */
  let source: WorkerCanvasLike | null = null;
  try {
    const initCtx = canvas.getContext("2d", { willReadFrequently: true }) as
      | OffscreenCanvasRenderingContext2D
      | CanvasRenderingContext2D
      | null;
    if (!initCtx) throw new Error("Failed to get 2d context");
    initCtx.putImageData(new ImageData(new Uint8ClampedArray(imageData), width, height), 0, 0);

    if (convertGrayscale) {
      const grayscaleCanvas = grayscale.func(canvas);
      if (has2dContext(grayscaleCanvas)) {
        if (grayscaleCanvas !== canvas) releasePooledCanvas(canvas);
        canvas = grayscaleCanvas;
      }
    }

    const stepTimes: WorkerStepTime[] = [];
    const newPrevOutputs: Record<string, WorkerPrevOutputFrame> = {};
    const newPrevInputs: Record<string, ArrayBuffer> = {};
    const newEmaMaps: Record<string, ArrayBuffer> = {};
    // Matches FilterContext's main-thread EMA alpha — ~10-frame window.
    const EMA_ALPHA = 0.1;

    const known = chain.filter(
      (entry) => typeof filterIndex[entry.filterName]?.func === "function",
    );
    if (known.some(({ area, branch }) => area || branch?.from === "source")) {
      source = canvas;
      if (sourceData) {
        const [across, down] = [sourceWidth ?? width, sourceHeight ?? height];
        source = createCanvas(across, down);
        source
          .getContext("2d")
          ?.putImageData(new ImageData(new Uint8ClampedArray(sourceData), across, down), 0, 0);
      }
    }
    releaseIdleEntries();
    const areas = trackAreas(known, source ?? canvas, webglAcceleration);
    const release = (spent: WorkerCanvasLike) => {
      if (spent !== source && !areas.waiting().includes(spent)) releasePooledCanvas(spent);
    };
    for (const [index, entry] of known.entries()) {
      progress?.(index);
      const filter: FilterDefinition = filterIndex[entry.filterName];
      canvas = areas.enter(index, canvas) as WorkerCanvasLike;
      /** Lays an area or a branch that ends here over what is below it. */
      const leave = () => {
        const left = areas.leave(index, canvas);
        if (!left) return;
        const part = canvas;
        canvas = left.canvas as WorkerCanvasLike;
        release(part);
        for (const one of new Set([left.between, ...left.spent]))
          if (one) release(one as WorkerCanvasLike);
      };

      const history = getFilterHistory(filter);
      const shrinkStarted = performance.now();
      const work = shrinkForFilter(canvas, validResolution(entry.resolution)) as WorkerCanvasLike;
      const shrinkMs = performance.now() - shrinkStarted;
      const opts = deserializeOptions(entry.options);
      opts._chainIndex = entry.place ?? index;
      opts._frameIndex = frameIndex;
      opts._mediaTime = mediaTime;
      opts._playbackTime = playbackTime;
      opts._isAnimating = isAnimating;
      opts._hasVideoInput = hasVideoInput;
      opts._linearize = linearize;
      opts._wasmAcceleration = wasmAcceleration;
      opts._webglAcceleration = webglAcceleration;
      opts._prevOutput =
        history.prevOutput && prevOutputs?.[entry.id]
          ? new Uint8ClampedArray(prevOutputs[entry.id])
          : null;
      opts._prevInput =
        history.prevInput && prevInputs?.[entry.id]
          ? ofSize(new Uint8ClampedArray(prevInputs[entry.id]), work)
          : null;
      opts._ema =
        history.ema && emaMaps?.[entry.id]
          ? ofSize(new Float32Array(emaMaps[entry.id]), work)
          : null;
      opts._degaussFrame = degaussFrame;

      // Capture input BEFORE the filter runs — same semantics as the main-
      // thread path: this frame's input becomes next frame's prev-input,
      // and feeds the EMA update after the filter finishes.
      let inputSnapshot: Uint8ClampedArray | null = null;
      const inCtx = work.getContext("2d", { willReadFrequently: true }) as
        | OffscreenCanvasRenderingContext2D
        | CanvasRenderingContext2D
        | null;
      if (inCtx && (history.prevInput || history.ema)) {
        inputSnapshot = inCtx.getImageData(0, 0, work.width, work.height).data;
      }
      opts._inputPixels = inputSnapshot;

      if (opts.palette?.options) {
        opts.palette = {
          ...opts.palette,
          options: {
            ...getOptionObject(opts.palette.options),
            _wasmAcceleration: wasmAcceleration,
          },
        };
      }

      const t0 = performance.now();
      let output: FilterCanvas | undefined;
      if (filter.requiresGL && !glAvailable()) {
        output = glUnavailableStub(work.width, work.height) as FilterCanvas;
        logFilterBackend(filter.name, "GL-unavailable", "WebGL2 required but unavailable");
      } else {
        try {
          const raw = filter.func(work, opts) as FilterCanvas | Promise<FilterCanvas> | undefined;
          // Filters may return a Promise for async work (e.g. glitchblob
          // round-trips the canvas through Blob+ImageBitmap). The sync
          // return shape stays untouched; the promise branch just gives
          // us a uniform contract for both.
          output =
            raw && typeof (raw as { then?: unknown }).then === "function"
              ? await (raw as Promise<FilterCanvas>)
              : (raw as FilterCanvas | undefined);
        } catch (err) {
          if (filter.name === "Custom shader") throw err;
          console.error(`Worker: filter "${entry.displayName}" threw:`, err);
          if (work !== canvas) releasePooledCanvas(work);
          leave();
          continue;
        }
      }
      logFilterDispatched(filter.name, { noGL: filter.noGL, noWASM: filter.noWASM });
      const drawn = has2dContext(output) ? output : null;
      const unmixed = drawn && restoreFromFilter(drawn, work, canvas, opts);
      const restored =
        unmixed &&
        (mixWithInput(canvas, unmixed, validMix(entry.mix), webglAcceleration) as WorkerCanvasLike);
      const stepMs = performance.now() - t0 + shrinkMs;
      const backend = getFilterWasmStatuses().get(filter.name)?.label;
      stepTimes.push(
        backend
          ? { id: entry.id, name: entry.displayName, filterName: filter.name, ms: stepMs, backend }
          : { id: entry.id, name: entry.displayName, filterName: filter.name, ms: stepMs },
      );

      let worked: ArrayBuffer | null = null;
      if (drawn && restored) {
        if (history.prevOutput && (drawn !== restored || entry.area || entry.branch)) {
          const pixels = drawn.getContext("2d")?.getImageData(0, 0, drawn.width, drawn.height);
          if (pixels) worked = pixels.data.buffer as ArrayBuffer;
        }
        // The worker has no step cache, so the previous canvas becomes
        // garbage the moment `canvas = output` lands. Return it to the
        // pool first; the next filter's `cloneCanvas` picks it up.
        for (const spent of new Set([canvas, work, drawn, unmixed]))
          if (spent && spent !== restored) release(spent as WorkerCanvasLike);
        canvas = restored;
      } else if (work !== canvas) {
        releasePooledCanvas(work);
      }
      leave();

      if (drawn && restored) {
        const outCtx =
          stepOutputs || history.prevOutput
            ? (canvas.getContext("2d") as
                | OffscreenCanvasRenderingContext2D
                | CanvasRenderingContext2D
                | null)
            : null;
        if (outCtx) {
          const outData = outCtx.getImageData(0, 0, canvas.width, canvas.height).data;
          newPrevOutputs[entry.id] = {
            imageData: outData.buffer,
            width: canvas.width,
            height: canvas.height,
            ...(worked ? { worked } : {}),
          };
        }
      }

      // Update per-entry temporal state after the filter finishes — this
      // frame's captured input becomes next frame's _prevInput, and feeds
      // the EMA blend. Mirrors FilterContext.filterOnMainThread so both
      // dispatch paths write to state the same way.
      if (inputSnapshot && history.prevInput) {
        newPrevInputs[entry.id] = inputSnapshot.buffer as ArrayBuffer;
      }
      if (inputSnapshot && history.ema) {
        const prevEmaBuf = emaMaps?.[entry.id];
        let ema: Float32Array;
        if (prevEmaBuf && prevEmaBuf.byteLength === inputSnapshot.length * 4) {
          ema = new Float32Array(prevEmaBuf);
          const oneMinusAlpha = 1 - EMA_ALPHA;
          for (let j = 0; j < ema.length; j++) {
            ema[j] = ema[j] * oneMinusAlpha + inputSnapshot[j] * EMA_ALPHA;
          }
        } else {
          ema = new Float32Array(inputSnapshot);
        }
        newEmaMaps[entry.id] = ema.buffer as ArrayBuffer;
      }
    }

    const resultCtx = canvas.getContext("2d", { willReadFrequently: true }) as
      | OffscreenCanvasRenderingContext2D
      | CanvasRenderingContext2D
      | null;
    if (!resultCtx) throw new Error("Failed to get result context");
    const resultData = resultCtx.getImageData(0, 0, canvas.width, canvas.height).data;

    checkGraphics(ticket);
    return {
      imageData: resultData.buffer as ArrayBuffer,
      width: canvas.width,
      height: canvas.height,
      stepTimes,
      prevOutputs: newPrevOutputs,
      prevInputs: newPrevInputs,
      emaMaps: newEmaMaps,
    };
  } finally {
    releasePooledCanvas(canvas);
    if (source && source !== canvas) releasePooledCanvas(source);
  }
};

if (typeof self !== "undefined") {
  self.onmessage = async (
    e: MessageEvent<(WorkerRequestMessage & { grants?: SourceCode[] }) | { warm: true }>,
  ) => {
    const workerScope = self as unknown as WorkerMessageTarget;
    if ("warm" in e.data) {
      workerScope.postMessage({ ready: true }, []);
      return;
    }
    const { id, grants, ...request } = e.data;
    if (typeof document === "undefined") for (const grant of grants ?? []) allowCode(grant);

    try {
      const render = () =>
        runWorkerFilterRequest(
          request,
          defaultCanvasFactory,
          request.monitor || request.progress
            ? (step) => workerScope.postMessage({ id, step }, [])
            : undefined,
        );
      const result = await render().catch(async (error: unknown) => {
        if (
          !request.progress ||
          !(error instanceof Error) ||
          error.message !== "Graphics context interrupted"
        )
          throw error;
        // Keep the transferred input here. The context may already have been
        // restored during an async filter, invalidating just this frame.
        workerScope.postMessage({ id, waiting: true }, []);
        try {
          checkGraphics(graphicsFrame());
        } catch {
          await new Promise<void>((resolve) => {
            const off = onGraphicsRestored(() => {
              off();
              resolve();
            });
          });
        }
        return render();
      });
      if (request.monitor) result.textures = getGLPoolSizes().texPool;

      const transfers: ArrayBuffer[] = [result.imageData];
      for (const frame of Object.values(result.prevOutputs)) {
        transfers.push(frame.imageData);
        if (frame.worked) transfers.push(frame.worked);
      }

      workerScope.postMessage({ id, result }, transfers);
    } catch (err: unknown) {
      workerScope.postMessage(
        {
          id,
          error: err instanceof Error ? err.message : String(err),
        },
        [],
      );
    }
  };
}
