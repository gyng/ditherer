import { getFilterHistory, filterIndex } from "../filters/index";
import type { FilterCanvas } from "../filters/types";
import { takePooledCanvas, releasePooledCanvas } from "../utils/index";
import { opaqueRGBA } from "../utils/opaque";
import { restoreFromFilter, shrinkForFilter, validResolution } from "../utils/resolution";
import { deserializeOptions } from "../workers/options";
import { canvasPreview } from "../workers/preview";
import type { GPUAttempt } from "../workers/timing";
import type { WorkerFilterRequest as Request } from "../workers/types";
import { computeChain, planChain } from "./chain";
import { parallelFeedback } from "./parallelDiffusion";
import { checkDiffusion } from "./diffusionQuality";

type Work = Pick<Request, "width" | "height" | "chain">;

// A slow first draw can make Auto select a smaller working size before
// full-size calibration completes. Time that workload independently.
// The canvas renderer still owns all resizing, composition and history.
export function reducedWork(req: Request): Work | null {
  const [e] = req.chain;
  if (
    req.chain.length !== 1 ||
    !req.isAnimating ||
    !req.hasVideoInput ||
    req.stepOutputs !== false ||
    !req.webglAcceleration ||
    req.inputBitmap ||
    e.area ||
    e.branch ||
    e.mix ||
    (e.filterName !== "Cluster Quantize" &&
      e.filterName !== "Palette Optimizer" &&
      e.filterName !== "N-Candidate" &&
      e.filterName !== "Fax Machine" &&
      !parallelFeedback(e))
  )
    return null;
  const resolution = validResolution(e.resolution);
  if (resolution === 1) return null;
  const width = Math.round(req.width * resolution),
    height = Math.round(req.height * resolution);
  if (width * height < 16384 || req.width * req.height > 4096 * 2160) return null;
  const history = getFilterHistory(filterIndex[e.filterName], e.options);
  if (history.prevInput || history.prevOutput || history.ema) return null;
  const step = { ...e };
  delete step.resolution;
  delete step.previewSize;
  const work = { width, height, chain: [step] };
  return planChain({ ...req, ...work }) ? work : null;
}

function context(canvas: FilterCanvas) {
  return canvas.getContext("2d", { willReadFrequently: true }) as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null;
}

export async function drawReduced(req: Request, work: Work, trial: boolean, attempt?: GPUAttempt) {
  const start = performance.now();
  if (!opaqueRGBA(req.imageData)) return null;
  const {
    width,
    height,
    chain: [entry],
  } = req;
  const source = takePooledCanvas(width, height);
  let small: FilterCanvas | undefined,
    output: FilterCanvas | undefined,
    restored: FilterCanvas | undefined;
  try {
    const input = context(source);
    if (!input) return null;
    input.putImageData(new ImageData(new Uint8ClampedArray(req.imageData), width, height), 0, 0);
    small = shrinkForFilter(source, entry.resolution!);
    const pixels = context(small)?.getImageData(0, 0, work.width, work.height);
    if (!pixels) return null;
    const inputFrame = { ...req, ...work, imageData: pixels.data.buffer as ArrayBuffer };
    const result = await computeChain(inputFrame, trial, undefined, attempt);
    if (!result || result.width !== work.width || result.height !== work.height) return null;
    if (trial && parallelFeedback(entry)) {
      // Each restored pixel is only a fraction of a dot. Judge the actual
      // dither before scaling back up, using the same downsampled source.
      attempt?.validate?.(() =>
        checkDiffusion(work.chain[0], work.width, work.height, result.imageData, inputFrame),
      );
    }
    output = takePooledCanvas(work.width, work.height);
    const ctx = context(output);
    if (!ctx) return null;
    ctx.putImageData(
      new ImageData(new Uint8ClampedArray(result.imageData), work.width, work.height),
      0,
      0,
    );
    restored = restoreFromFilter(output, small, source, deserializeOptions(entry.options));
    const frame = context(restored)?.getImageData(0, 0, width, height);
    if (!frame) return null;
    const step = result.stepTimes[0];
    // The preview still has to be drawn if Auto returns to full size.
    step.resizeMs = Math.max(0, performance.now() - start - step.ms);
    const preview = canvasPreview(restored, entry.previewSize);
    if (preview) result.previews = { [entry.id]: preview };
    step.ms = performance.now() - start;
    return { ...result, width, height, imageData: frame.data.buffer as ArrayBuffer };
  } finally {
    releasePooledCanvas(source);
    releasePooledCanvas(small);
    releasePooledCanvas(output);
    releasePooledCanvas(restored);
  }
}
