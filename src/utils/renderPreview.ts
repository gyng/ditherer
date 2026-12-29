import { webGPUAcceleration } from "@src/ui/editorSettings";
import type { PreviewColors } from "./previewColors";
import { shaderInputs } from "./shaderInputs";
import {
  previewColorPasses,
  grayscale,
  checkGraphics,
  graphicsFrame,
  glAvailable,
  getFilterHistory,
  hasTemporalBehavior,
  mixWithInput,
  trackAreas,
  type FilterArea,
  type FrameTiming,
  type FilterBranch,
  type FilterMix,
} from "@gyng/ditherer-filters";
import type { FilterDefinition, FilterFunction, FilterOptionValues } from "@gyng/ditherer-filters";
import { createFilterWorker, USE_WORKER } from "@gyng/ditherer-filters/client";
import { serializeOptions } from "./serializeOptions";

const EMA_ALPHA = 0.1;
/** Finite, since it stands for "never" on the way to the worker. */
const NEVER = -2147483648;

export type PreviewRunStep = {
  place?: number;
  name: string;
  filter: FilterDefinition;
  options: FilterOptionValues;
  mix?: FilterMix | null;
  area?: FilterArea;
  branch?: FilterBranch | undefined;
};

type StepHistory = {
  input?: Uint8ClampedArray;
  output?: Uint8ClampedArray;
  ema?: Float32Array;
};
/** What each step saw and drew last, by its place. */
export type PreviewHistory = Map<number, StepHistory>;

export type PreviewFrame = FrameTiming & {
  transition?: boolean;
  colors?: PreviewColors | undefined;
  input: HTMLCanvasElement;
  steps: PreviewRunStep[];
  history: PreviewHistory;
  frameIndex: number;
  isAnimating: boolean;
  hasVideoInput: boolean;
};

const readPixels = (canvas: HTMLCanvasElement) =>
  canvas
    .getContext("2d", { willReadFrequently: true })
    ?.getImageData(0, 0, canvas.width, canvas.height).data;

const updateEma = (previous: Float32Array | undefined, pixels: Uint8ClampedArray) => {
  if (previous?.length !== pixels.length) return new Float32Array(pixels);
  for (let i = 0; i < previous.length; i++) {
    previous[i] = previous[i] * (1 - EMA_ALPHA) + pixels[i] * EMA_ALPHA;
  }
  return previous;
};

const runHere = (
  {
    input,
    colors,
    steps,
    history,
    frameIndex,
    mediaTime,
    playbackTime,
    isAnimating,
    hasVideoInput,
  }: PreviewFrame,
  timings?: Timing[],
) => {
  const source = colors?.convertGrayscale
    ? (grayscale.func(input, {
        _linearize: colors.linearize,
        _webglAcceleration: colors.webglAcceleration,
      }) as HTMLCanvasElement)
    : input;
  const areas = trackAreas(steps, source, colors?.webglAcceleration);
  const colorPass =
    colors?.webglAcceleration === false
      ? undefined
      : previewColorPasses(steps, colors?.linearize ?? false);
  function run(
    index: number,
    before: HTMLCanvasElement,
  ): HTMLCanvasElement | Promise<HTMLCanvasElement> {
    if (index === steps.length) return before;
    const { name, filter, options, mix, place } = steps[index];
    const started = timings ? performance.now() : 0;
    const current = areas.enter(index, before) as HTMLCanvasElement;
    const finish = (canvas: HTMLCanvasElement) =>
      run(index + 1, (areas.leave(index, canvas)?.canvas ?? canvas) as HTMLCanvasElement);
    const pixels =
      hasTemporalBehavior({ filter } as never) || filter.usesHistory?.(options)
        ? readPixels(current)
        : undefined;
    const previous = history.get(place ?? index);
    const result =
      colorPass?.(index, current) ??
      (filter.func as FilterFunction)(
        current,
        {
          ...shaderInputs(filter.name, options),
          _linearize: colors?.linearize ?? false,
          _webglAcceleration: colors?.webglAcceleration ?? true,
          _wasmAcceleration: colors?.wasmAcceleration ?? true,
          _chainIndex: place ?? index,
          _frameIndex: frameIndex,
          _mediaTime: mediaTime,
          _playbackTime: playbackTime,
          _isAnimating: isAnimating,
          _hasVideoInput: hasVideoInput,
          _prevInput: previous?.input ?? null,
          _prevOutput: previous?.output ?? null,
          _ema: previous?.ema ?? null,
        },
        undefined,
      );
    const complete = (output: HTMLCanvasElement | OffscreenCanvas) => {
      if (timings) timings.push({ name, ms: performance.now() - started });
      if (!(output instanceof HTMLCanvasElement)) {
        if (timings) throw new Error("Live filter unavailable");
        return finish(current);
      }
      const outputPixels = pixels && readPixels(output);
      if (outputPixels) {
        history.set(place ?? index, {
          input: pixels,
          output: outputPixels,
          ema: updateEma(previous?.ema, pixels),
        });
      }
      return finish(
        mixWithInput(current, output, mix ?? null, colors?.webglAcceleration) as HTMLCanvasElement,
      );
    };
    // Glitch waits for a codec round trip. Keep synchronous previews synchronous.
    return result instanceof Promise ? result.then(complete) : complete(result);
  }
  return run(0, source);
};

// Apart from the worker that draws the picture, which previews must not hold up.
// The limit also covers starting it and compiling, which a slow machine takes long over,
// and stopping it there would only make it start over.
const TIME_LIMIT_MS = 20_000;
const worker = USE_WORKER ? createFilterWorker(TIME_LIMIT_MS) : null;
let unavailable = false;
let last: Promise<unknown> = Promise.resolve();

const buffersOf = (
  steps: PreviewRunStep[],
  history: PreviewHistory,
  field: "input" | "output" | "ema",
  wanted: "prevInput" | "prevOutput" | "ema",
) => {
  const buffers: Record<string, ArrayBuffer> = {};
  steps.forEach(({ filter, place, options }, index) => {
    const pixels = history.get(place ?? index)?.[field];
    if (pixels && getFilterHistory(filter, options)[wanted])
      buffers[index] = pixels.slice().buffer as ArrayBuffer;
  });
  return buffers;
};

const runInWorker = async (
  {
    input,
    colors,
    steps,
    history,
    frameIndex,
    mediaTime,
    playbackTime,
    isAnimating,
    hasVideoInput,
    transition,
  }: PreviewFrame,
  client = worker,
  timings?: Timing[],
  stats?: { textures: number },
) => {
  const pixels = readPixels(input);
  if (!pixels || !client) {
    if (timings) throw new Error("Cannot read the live picture");
    return input;
  }
  const imageData = pixels.buffer as ArrayBuffer;
  const result = await client.run(
    {
      imageData,
      width: input.width,
      height: input.height,
      ...(timings ? { monitor: true, firstFrame: history.size === 0 } : { progress: true }),
      chain: steps.map(({ name, filter, options, mix, area, branch, place }, index) => ({
        ...(place !== undefined && { place }),
        id: String(index),
        filterName: filter.name,
        displayName: name,
        options: serializeOptions(
          transition
            ? options
            : shaderInputs(
                filter.name,
                options,
                typeof options._seconds === "number" ? options._seconds : null,
              ),
        ),
        ...(mix && { mix }),
        ...(area && { area }),
        ...(branch && { branch }),
      })),
      frameIndex,
      ...(mediaTime !== undefined && { mediaTime }),
      ...(playbackTime !== undefined && { playbackTime }),
      isAnimating,
      stepOutputs: false,
      webgpu: webGPUAcceleration.read(),
      hasVideoInput,
      linearize: colors?.linearize ?? false,
      wasmAcceleration: colors?.wasmAcceleration ?? true,
      webglAcceleration: colors?.webglAcceleration ?? true,
      convertGrayscale: colors?.convertGrayscale ?? false,
      prevInputs: buffersOf(steps, history, "input", "prevInput"),
      prevOutputs: buffersOf(steps, history, "output", "prevOutput"),
      emaMaps: buffersOf(steps, history, "ema", "ema"),
      degaussFrame: NEVER,
    },
    [imageData],
  );
  if (stats) stats.textures = result.textures ?? 0;
  if (timings) {
    if (result.stepTimes.length !== steps.length) throw new Error("A live filter is unavailable");
    timings.push(...result.stepTimes);
  }
  steps.forEach((_, index) => {
    const output = result.prevOutputs[index];
    const previous = result.prevInputs[index];
    const ema = result.emaMaps[index];
    history.set(steps[index].place ?? index, {
      ...(output && { output: new Uint8ClampedArray(output.imageData) }),
      ...(previous && { input: new Uint8ClampedArray(previous) }),
      ...(ema && { ema: new Float32Array(ema) }),
    });
  });
  const canvas = document.createElement("canvas");
  canvas.width = result.width;
  canvas.height = result.height;
  canvas
    .getContext("2d")
    ?.putImageData(
      new ImageData(new Uint8ClampedArray(result.imageData), result.width, result.height),
      0,
      0,
    );
  return canvas;
};

/**
 * Draws one frame through the steps. In a worker where there are any, so that
 * compiling shaders and slow filters do not freeze the page. One at a time, so
 * that waiting does not count toward the worker's time limit.
 */
export const renderPreview = (
  frame: PreviewFrame,
  signal?: AbortSignal,
): HTMLCanvasElement | Promise<HTMLCanvasElement> => {
  signal?.throwIfAborted();
  if (!worker) return runHere(frame);
  const run = last.then(async () => {
    signal?.throwIfAborted();
    if (unavailable) throw new Error("Preview worker unavailable. Reload to try again.");
    try {
      return await runInWorker(frame);
    } catch (first) {
      if (!(first instanceof Error && first.name === "WorkerFailure")) throw first;
      // Read fresh pixels: postMessage transferred the first buffer.
      try {
        return await runInWorker(frame);
      } catch (second) {
        if (
          "startup" in first &&
          first.startup &&
          second instanceof Error &&
          "startup" in second &&
          second.startup
        )
          unavailable = true;
        throw second;
      }
    }
  });
  last = run.catch(() => {});
  return run;
};

type Timing = { name: string; ms: number; backend?: string };
// Live owns its worker and its temporal buffers. Previews must never queue
// ahead of a show or leave GPU resources behind when it ends.
export function liveRenderer(previewOnly = false) {
  if (previewOnly && !USE_WORKER)
    throw new Error("Live preview needs worker support. Use the bin thumbnail.");
  const client = USE_WORKER ? createFilterWorker(1000) : null;
  try {
    client?.warm({ confirm: true });
  } catch {
    // If workers are blocked, report a failed startup through the normal
    // cue path. The editor and safety controls must still be available.
  }
  const stats = { textures: 0 };
  return {
    get starting() {
      return client?.starting;
    },
    async draw(frame: PreviewFrame) {
      const steps: Timing[] = [];
      if (client)
        return {
          canvas: await runInWorker(frame, client, steps, stats),
          steps,
          textures: stats.textures,
        };
      const ticket = graphicsFrame();
      checkGraphics(ticket);
      if (frame.steps.some((s) => s.filter.requiresGL) && !glAvailable())
        throw new Error("This look requires WebGL");
      const canvas = await runHere(frame, steps);
      checkGraphics(ticket);
      return { canvas, steps };
    },
    dispose: () => client?.dispose(),
  };
}
