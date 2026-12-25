import {
  getFilterHistory,
  hasTemporalBehavior,
  mixWithInput,
  trackAreas,
  type FilterArea,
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

export type PreviewFrame = {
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

const runHere = ({
  input,
  steps,
  history,
  frameIndex,
  isAnimating,
  hasVideoInput,
}: PreviewFrame) => {
  const areas = trackAreas(steps, input);
  return steps.reduce((before, { filter, options, mix }, index) => {
    const current = areas.enter(index, before) as HTMLCanvasElement;
    const finish = (canvas: HTMLCanvasElement) =>
      (areas.leave(index, canvas)?.canvas ?? canvas) as HTMLCanvasElement;
    const pixels = hasTemporalBehavior({ filter } as never) ? readPixels(current) : undefined;
    const previous = history.get(index);
    const output = (filter.func as FilterFunction)(
      current,
      {
        ...options,
        _frameIndex: frameIndex,
        _isAnimating: isAnimating,
        _hasVideoInput: hasVideoInput,
        _prevInput: previous?.input ?? null,
        _prevOutput: previous?.output ?? null,
        _ema: previous?.ema ?? null,
      },
      undefined,
    );
    if (!(output instanceof HTMLCanvasElement)) return finish(current);
    const outputPixels = pixels && readPixels(output);
    if (outputPixels) {
      history.set(index, {
        input: pixels,
        output: outputPixels,
        ema: updateEma(previous?.ema, pixels),
      });
    }
    return finish(mixWithInput(current, output, mix ?? null) as HTMLCanvasElement);
  }, input);
};

// Apart from the worker that draws the picture, which previews must not hold up.
// The limit also covers starting it and compiling, which a slow machine takes long over,
// and stopping it there would only make it start over.
const TIME_LIMIT_MS = 20_000;
const worker = USE_WORKER ? createFilterWorker(TIME_LIMIT_MS) : null;
let last: Promise<unknown> = Promise.resolve();

const buffersOf = (
  steps: PreviewRunStep[],
  history: PreviewHistory,
  field: "input" | "output" | "ema",
  wanted: "prevInput" | "prevOutput" | "ema",
) => {
  const buffers: Record<string, ArrayBuffer> = {};
  steps.forEach(({ filter }, index) => {
    const pixels = history.get(index)?.[field];
    if (pixels && getFilterHistory(filter)[wanted])
      buffers[index] = pixels.slice().buffer as ArrayBuffer;
  });
  return buffers;
};

const runInWorker = async ({
  input,
  steps,
  history,
  frameIndex,
  isAnimating,
  hasVideoInput,
}: PreviewFrame) => {
  const pixels = readPixels(input);
  if (!pixels || !worker) return input;
  const imageData = pixels.buffer as ArrayBuffer;
  const result = await worker.run(
    {
      imageData,
      width: input.width,
      height: input.height,
      chain: steps.map(({ name, filter, options, mix, area, branch }, index) => ({
        id: String(index),
        filterName: filter.name,
        displayName: name,
        options: serializeOptions(options),
        ...(mix && { mix }),
        ...(area && { area }),
        ...(branch && { branch }),
      })),
      frameIndex,
      isAnimating,
      stepOutputs: false,
      hasVideoInput,
      linearize: false,
      wasmAcceleration: true,
      webglAcceleration: true,
      convertGrayscale: false,
      prevInputs: buffersOf(steps, history, "input", "prevInput"),
      prevOutputs: buffersOf(steps, history, "output", "prevOutput"),
      emaMaps: buffersOf(steps, history, "ema", "ema"),
      degaussFrame: NEVER,
    },
    [imageData],
  );
  steps.forEach((_, index) => {
    const output = result.prevOutputs[index];
    const previous = result.prevInputs[index];
    const ema = result.emaMaps[index];
    history.set(index, {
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
): HTMLCanvasElement | Promise<HTMLCanvasElement> => {
  if (!worker) return runHere(frame);
  const run = last.then(() => runInWorker(frame));
  last = run.catch(() => {});
  return run;
};
