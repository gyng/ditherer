import { updateAverage } from "./average";
import { explain } from "./timing";
import type { DeferTrial } from "../gpu/route";
import { opaqueRGBA } from "../utils/opaque";
import { canvasPreview } from "./preview";
import { spatialIO } from "../utils/glSinglePass";
import { paletteIsIdentity } from "../palettes/backend";
import { colorRun } from "../utils/colorFusion";
import { renderColorRun } from "../utils/colorPass";
import { allowCode, type SourceCode } from "../utils/codePolicy";
import { graphicsFrame, checkGraphics, onGraphicsRestored } from "../gl/lifetime";
import { releaseIdleEntries } from "../utils/entryState";
import { filterIndex, getFilterHistory } from "../filters/index";
import { optionTypes as diffusionOptions } from "../filters/errorDiffusingFilterFactory";
import type { FilterCanvas, FilterDefinition } from "../filters/types";
import { deserializeOptions, getOptionObject } from "./options";
import { grayscale } from "../filters/index";
import {
  logFilterDispatched,
  getFilterStatus,
  releasePooledCanvas,
  logFilterBackend,
  wasmReady,
} from "../utils/index";
import { trimUploadPool, getGLPoolSizes, glAvailable, glUnavailableStub } from "../gl/index";
import { ofSize, restoreFromFilter, shrinkForFilter, validResolution } from "../utils/resolution";
import { mixWithInput, validMix } from "../utils/mix";
import { trackAreas } from "../utils/area";
import type {
  WorkerFilterRequest,
  WorkerFilterResult,
  WorkerPrevOutputFrame,
  WorkerRequestMessage,
  WorkerStepTime,
} from "./types";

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

const defaultCanvasFactory: WorkerCanvasFactory = (width, height) =>
  new OffscreenCanvas(width, height) as unknown as WorkerCanvasLike;

const has2dContext = (canvas: unknown): canvas is WorkerCanvasLike =>
  typeof canvas === "object" &&
  canvas !== null &&
  "width" in canvas &&
  "height" in canvas &&
  typeof (canvas as WorkerCanvasLike).getContext === "function";

type GpuRouter = typeof import("../gpu/route");
let loadingRouter: Promise<GpuRouter | null> | undefined;
let readyRouter: GpuRouter | null | undefined;

// During playback show the normal frame while the optional chunk loads.
function gpuRouter(background = false) {
  loadingRouter ??= import("../gpu/route").then(
    (route) => (readyRouter = route),
    () => (readyRouter = null),
  );
  return background ? readyRouter : loadingRouter;
}

// A large JS scan can occupy the worker for a second and prevent the
// module from finishing. Riemersma has no JS scan at all. Give the first
// eligible video draws one shared deadline before timing either renderer.
const WASM_GRACE_MS = 80;
let wasmPending = true;
let wasmWait: Promise<void> | undefined;
const stopWaiting = () => {
  wasmPending = false;
};
const initialized = wasmReady.then(stopWaiting, stopWaiting);
function diffusionStartup(request: WorkerFilterRequest) {
  if (!wasmPending || !request.hasVideoInput || !request.wasmAcceleration) return;
  const { width, height, chain } = request;
  // All row scans share this control from the diffusion factory. A
  // perceptual scan uses its own JS matcher even when WASM is available.
  const largeScan = chain.some(
    ({ filterName, options, resolution }) =>
      width * height * validResolution(resolution) ** 2 >= 512 * 512 &&
      (filterName === "Riemersma" ||
        (!options?.perceptual &&
          filterIndex[filterName]?.optionTypes?.errorStrategy === diffusionOptions.errorStrategy)),
  );
  if (!largeScan) return;
  return (wasmWait ??= new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      stopWaiting();
      resolve();
    }, WASM_GRACE_MS);
    void initialized.then(() => {
      clearTimeout(timer);
      resolve();
    });
  }));
}

export const runWorkerFilterRequest = async (
  request: WorkerFilterRequest,
  createCanvas: WorkerCanvasFactory = defaultCanvasFactory,
  progress?: (index: number) => void,
  defer?: DeferTrial,
): Promise<WorkerFilterResult> => {
  if (request.inputBitmap) {
    const { inputBitmap, ...bytes } = request;
    const { width, height } = request;
    if (inputBitmap.width !== width || inputBitmap.height !== height)
      throw Error("Video frame dimensions changed");
    if (
      request.webgpu &&
      typeof navigator !== "undefined" &&
      navigator.gpu &&
      !request.displayP3 &&
      !request.convertGrayscale &&
      request.chain.length <= 16
    ) {
      // A new source can reuse a bitmap route after replacing its worker.
      // Start automatic playback while the optional chunk loads. Explicit
      // packed requests without WebGL still get their first direct draw.
      const route = await gpuRouter(!!defer && request.webglAcceleration);
      if (route?.canPresent(request, !!defer)) {
        progress?.(0);
        const rendered = await route.present(request).catch(() => null);
        if (rendered) {
          releaseIdleEntries();
          return rendered;
        }
      }
    }
    // The snapshot still represents this exact frame after a settings change,
    // an alpha rejection or a device loss. Never retry from the live video.
    const canvas = createCanvas(width, height);
    try {
      const context = canvas.getContext("2d");
      if (!context) throw Error("Cannot read video snapshot");
      context.drawImage(inputBitmap, 0, 0);
      bytes.imageData = context.getImageData(0, 0, width, height).data.buffer as ArrayBuffer;
    } finally {
      releasePooledCanvas(canvas);
    }
    return runWorkerFilterRequest(bytes, createCanvas, progress, defer);
  }
  const startup = diffusionStartup(request);
  if (startup) await startup;
  // Age history once per picture, including complete WebGPU draws. A
  // mixed chain can enter the canvas runner more than once in one frame.
  releaseIdleEntries();
  if (
    request.webgpu &&
    typeof navigator !== "undefined" &&
    navigator.gpu &&
    !request.displayP3 &&
    !request.convertGrayscale &&
    request.chain.length <= 16 &&
    !request.chain.some((e) => e.area) &&
    !(request.sourceData && request.chain.some((e) => e.branch))
  ) {
    const route = await gpuRouter(!!defer);
    if (route)
      return route.render(
        request,
        (part, offset, silent, trial) =>
          runExisting(
            { ...part, webgpu: false },
            createCanvas,
            progress && !silent ? (i) => progress(offset + i) : undefined,
            trial,
          ),
        progress,
        defer,
      );
    return explain(
      await runExisting(request, createCanvas, progress),
      route === null ? "failed" : "loading",
    );
  }
  const result = await runExisting(request, createCanvas, progress);
  if (request.webgpu === undefined) return result;
  if (!request.webgpu) return explain(result, "disabled");
  if (typeof navigator === "undefined" || !navigator.gpu) return explain(result, "unavailable");
  return explain(result, "settings");
};
const runExisting = async (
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
    displayP3 = false,
    stepOutputs = true,
    shareFinalOutput = false,
    autoFuse = true,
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
  trial = false,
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
      const grayscaleCanvas = grayscale.func(canvas, {
        _linearize: linearize,
        _webglAcceleration: webglAcceleration,
      });
      if (has2dContext(grayscaleCanvas)) {
        if (grayscaleCanvas !== canvas) releasePooledCanvas(canvas);
        canvas = grayscaleCanvas;
      }
    }

    const stepTimes: WorkerStepTime[] = [];
    const newPrevOutputs: Record<string, WorkerPrevOutputFrame> = {};
    let sharedOutput: ArrayBuffer | undefined;
    let previews: Record<string, WorkerPrevOutputFrame> | undefined;
    function capturePreview(id: string, source: FilterCanvas, limit?: number) {
      const preview = canvasPreview(source, limit, createCanvas);
      if (preview) (previews ??= Object.create(null))[id] = preview;
    }
    const newPrevInputs: Record<string, ArrayBuffer> = {};
    const newEmaMaps: Record<string, ArrayBuffer> = {};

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
    const areas = trackAreas(known, source ?? canvas, webglAcceleration);
    const release = (spent: WorkerCanvasLike) => {
      if (spent !== source && !areas.waiting().includes(spent)) releasePooledCanvas(spent);
    };
    if (
      displayP3 &&
      (!glAvailable() ||
        !webglAcceleration ||
        known.length !== chain.length ||
        known.length > 16 ||
        stepOutputs ||
        convertGrayscale ||
        known.some(
          (e) =>
            e.area ||
            e.branch ||
            e.mix ||
            (e.resolution ?? 1) !== 1 ||
            !filterIndex[e.filterName]?.colorOperation?.(deserializeOptions(e.options)),
        ))
    )
      throw new Error("This chain cannot be processed in Display P3");
    let opaque: boolean | undefined;
    const opaqueSource = () => {
      if (stepOutputs || !autoFuse) return false;
      return (opaque ??= opaqueRGBA(imageData));
    };
    let resident = 0;
    if (
      webglAcceleration &&
      !displayP3 &&
      !stepOutputs &&
      autoFuse &&
      known.length > 1 &&
      known.every((e) => !e.area && !e.branch)
    ) {
      for (const e of known) {
        const f = filterIndex[e.filterName];
        if (
          !f?.spatialPass ||
          f.history ||
          e.mix ||
          (e.resolution ?? 1) !== 1 ||
          !paletteIsIdentity(deserializeOptions(e.options).palette)
        )
          break;
        resident++;
        if (e.previewSize) break;
      }
      if (resident < 2 || !opaqueSource() || !glAvailable()) resident = 0;
    }
    const colors = colorRun(
      known,
      (e) => filterIndex[e.filterName],
      (e) => deserializeOptions(e.options),
      opaqueSource,
      displayP3,
    );
    let singleStart: number | undefined;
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

      const opts = colors.options(index);
      const history = getFilterHistory(filter, opts);
      const shrinkStarted = performance.now();
      if (known.length === 1) singleStart = shrinkStarted;
      const work = shrinkForFilter(canvas, validResolution(entry.resolution)) as WorkerCanvasLike;
      const shrinkMs = performance.now() - shrinkStarted;
      const group = colors.plan(index, opts, webglAcceleration !== false);
      if (group === null) {
        const started = performance.now();
        if (stepOutputs || entry.previewSize) {
          const preview = renderColorRun(work, colors.prefix(index), linearize);
          try {
            if (!stepOutputs) capturePreview(entry.id, preview, entry.previewSize);
            else {
              const pixels = preview
                .getContext("2d")
                ?.getImageData(0, 0, preview.width, preview.height);
              if (pixels)
                newPrevOutputs[entry.id] = {
                  imageData: pixels.data.buffer as ArrayBuffer,
                  width: preview.width,
                  height: preview.height,
                };
            }
          } finally {
            if (preview !== work) releasePooledCanvas(preview);
          }
        }
        stepTimes.push({
          id: entry.id,
          name: entry.displayName,
          filterName: filter.name,
          ms: performance.now() - started,
          backend: "Fused",
        });
        continue;
      }
      opts._chainIndex = entry.place ?? index;
      opts._chainEntryId = entry.id;
      opts._frameIndex = frameIndex;
      opts._mediaTime = mediaTime;
      opts._playbackTime = playbackTime;
      opts._isAnimating = isAnimating;
      opts._hasVideoInput = hasVideoInput;
      opts._linearize = linearize;
      opts._wasmAcceleration = wasmAcceleration;
      opts._webglAcceleration = webglAcceleration;
      // Keep a replayable field only for actual renderer comparisons.
      if (entry.filterName === "Reaction-Diffusion" || entry.filterName === "Stable Fluids")
        opts._simulationTrial = trial;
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

      if (index < resident)
        Object.assign(opts, { [spatialIO]: { read: index > 0, write: index + 1 < resident } });
      const t0 = performance.now();
      let output: FilterCanvas | undefined;
      let backend: string | undefined;
      if (filter.requiresGL && !glAvailable()) {
        output = glUnavailableStub(work.width, work.height) as FilterCanvas;
        logFilterBackend(filter.name, "GL-unavailable", "WebGL2 required but unavailable");
        backend = getFilterStatus(filter.name)?.label;
      } else {
        try {
          const previous = getFilterStatus(filter.name);
          const raw = group
            ? renderColorRun(work, group, !!linearize)
            : (filter.func(work, opts) as FilterCanvas | Promise<FilterCanvas> | undefined);
          backend =
            index + 1 < resident
              ? "Resident"
              : group
                ? "WebGL2"
                : logFilterDispatched(filter.name, filter, previous);
          // Filters may return a Promise for async work (e.g. glitchblob
          // round-trips the canvas through Blob+ImageBitmap). The sync
          // return shape stays untouched; the promise branch just gives
          // us a uniform contract for both.
          output =
            raw && typeof (raw as { then?: unknown }).then === "function"
              ? await (raw as Promise<FilterCanvas>)
              : (raw as FilterCanvas | undefined);
        } catch (err) {
          if (index < resident || filter.name === "Custom shader") throw err;
          console.error(`Worker: filter "${entry.displayName}" threw:`, err);
          if (work !== canvas) releasePooledCanvas(work);
          leave();
          continue;
        }
      }
      const drawn = has2dContext(output) ? output : null;
      const unmixed = drawn && restoreFromFilter(drawn, work, canvas, opts);
      const restored =
        unmixed &&
        (mixWithInput(canvas, unmixed, validMix(entry.mix), webglAcceleration) as WorkerCanvasLike);
      const stepMs = performance.now() - t0 + shrinkMs;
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
        if (!stepOutputs && entry.previewSize) capturePreview(entry.id, canvas, entry.previewSize);
        const outCtx =
          stepOutputs || history.prevOutput
            ? (canvas.getContext("2d") as
                | OffscreenCanvasRenderingContext2D
                | CanvasRenderingContext2D
                | null)
            : null;
        if (outCtx) {
          const outData = outCtx.getImageData(0, 0, canvas.width, canvas.height).data;
          if (shareFinalOutput && index === known.length - 1) sharedOutput = outData.buffer;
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
      if (inputSnapshot && history.ema)
        newEmaMaps[entry.id] = updateAverage(inputSnapshot, emaMaps?.[entry.id], trial);
    }

    const resultCtx = canvas.getContext("2d", { willReadFrequently: true }) as
      | OffscreenCanvasRenderingContext2D
      | CanvasRenderingContext2D
      | null;
    if (!resultCtx) throw new Error("Failed to get result context");
    const resultData =
      sharedOutput ?? resultCtx.getImageData(0, 0, canvas.width, canvas.height).data.buffer;

    // A WebGL draw can finish only when we read its pixels. For a lone
    // step, report through that read just as WebGPU does. In longer chains
    // the wait may belong to several steps, so don't charge it to the last.
    if (singleStart !== undefined && stepTimes[0])
      stepTimes[0].ms = performance.now() - singleStart;

    checkGraphics(ticket);
    return {
      imageData: resultData as ArrayBuffer,
      width: canvas.width,
      height: canvas.height,
      stepTimes,
      prevOutputs: newPrevOutputs,
      ...(previews ? { previews } : {}),
      prevInputs: newPrevInputs,
      emaMaps: newEmaMaps,
    };
  } finally {
    trimUploadPool();
    releasePooledCanvas(canvas);
    if (source && source !== canvas) releasePooledCanvas(source);
  }
};

if (typeof self !== "undefined") {
  // A worker has at most one trial, including mixed chains. Never build a
  // queue of old video frames or make a new picture wait for a sample.
  let checking = false;
  self.onmessage = async (
    e: MessageEvent<
      (WorkerRequestMessage & { grants?: SourceCode[] }) | { warm: true; shader?: string }
    >,
  ) => {
    const workerScope = self as unknown as WorkerMessageTarget;
    if ("warm" in e.data) {
      if (e.data.shader) {
        const filter = filterIndex[e.data.shader];
        if (filter?.spatialPass) {
          try {
            filter.func(new OffscreenCanvas(1, 1), {
              ...filter.defaults,
              [spatialIO]: { warm: true },
            });
          } catch {
            /* The normal render reports unavailable programs. */
          }
        }
        return;
      }
      workerScope.postMessage({ ready: true }, []);
      return;
    }
    const { id, grants, ...request } = e.data;
    if (typeof document === "undefined") for (const grant of grants ?? []) allowCode(grant);

    let afterReply: (() => Promise<void>) | undefined;
    const defer: DeferTrial = (check) => {
      if (checking) return;
      checking = true;
      afterReply = check;
    };
    defer.busy = () => checking;
    try {
      const render = () =>
        runWorkerFilterRequest(
          request,
          defaultCanvasFactory,
          request.monitor || request.progress
            ? (step) => workerScope.postMessage({ id, step }, [])
            : undefined,
          request.isAnimating && request.stepOutputs === false ? defer : undefined,
        );
      const result = await render().catch(async (error: unknown) => {
        if (
          !request.progress ||
          !(error instanceof Error) ||
          error.message !== "Graphics context interrupted"
        )
          throw error;
        // A mixed chain may already have reserved a trial on the lost context.
        if (afterReply) {
          afterReply = undefined;
          checking = false;
        }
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

      const transfers = new Set<ArrayBuffer>([
        result.imageData,
        ...Object.values(result.prevInputs),
        ...Object.values(result.emaMaps),
      ]);
      for (const frame of [
        ...Object.values(result.prevOutputs),
        ...Object.values(result.previews ?? {}),
      ]) {
        transfers.add(frame.imageData);
        if (frame.worked) transfers.add(frame.worked);
      }
      const response: Transferable[] = [...transfers];
      if (result.bitmap) response.push(result.bitmap);
      try {
        // Only the sampled replies need a copy. Transferring those bytes
        // would detach the reference and possibly a mixed group's input.
        workerScope.postMessage({ id, result }, afterReply ? [] : response);
      } catch (error) {
        result.bitmap?.close();
        throw error;
      }
      if (afterReply) {
        const check = afterReply;
        afterReply = undefined;
        setTimeout(async () => {
          try {
            await check();
          } catch {
            // A failed optional measurement must never fail a displayed frame.
          } finally {
            checking = false;
          }
        }, 0);
      }
    } catch (err: unknown) {
      workerScope.postMessage(
        {
          id,
          error: err instanceof Error ? err.message : String(err),
        },
        [],
      );
    } finally {
      if (afterReply) checking = false;
      request.inputBitmap?.close();
    }
  };
}
