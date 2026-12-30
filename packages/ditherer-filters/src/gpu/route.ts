import { ringEffects } from "./frameRing";
import { cacheFrameSource } from "../filters/frameRing";
import { captureMotion } from "./motionVectors";
import { captureDots } from "./flipDots";
import { captureVector, vectorPlayback, type VectorRaster } from "./vector";
import { tuningStart, timedOptions } from "./uniformTiming";
import {
  budgetGroup,
  rejection,
  selection,
  selectRenderer,
  timedFrame,
  type DeferTrial,
} from "./selection";
import { explain } from "../workers/timing";
export type { DeferTrial } from "./selection";
import { opaqueRGBA } from "../utils/opaque";
import { paletteTrial, type PaletteTrial } from "../utils/pictureColors";
import { medianGrid } from "./medianCut";
import type {
  WebGPUReason,
  WorkerFilterRequest as Request,
  WorkerFilterResult as Result,
  WorkerChainEntry as Entry,
} from "../workers/types";
import { filterIndex } from "../filters/index";
import { computeChain, planChain } from "./chain";
import { deviceGeneration, fallbackAdapter, gpuDevice, gpuUnavailable } from "./device";
import { graphicsFrame } from "../gl/lifetime";
import { computeColor } from "../utils/webgpu";
import { deserializeOptions } from "../workers/options";

import { diffusionKernels } from "./diffusion";
import { wasmIsLoaded } from "../utils/index";
import { withStableMotion } from "./stableDither";
import { parallelFeedback } from "./parallelDiffusion";
import { legalDots } from "./visual";
import { drawReduced, reducedWork } from "./reduced";
import { byteTransform, checkTransitions, packed, type Run } from "./transitions";
import {
  compatible,
  compatibleAverages,
  compatibleOutput,
  outputTolerance,
  referencePrefix,
} from "./precision";
import { activeDegauss, sourcePalettes, supported, isVectorscope, temporal } from "./registry";
const available = (e: Entry) =>
  !e.area &&
  (e.resolution ?? 1) === 1 &&
  supported.has(e.filterName) &&
  (e.filterName !== "CRT Degauss" || Number.isSafeInteger(e.options?._crtBurstFrame));
const eligible = (e: Entry) => available(e) && !parallelFeedback(e);
// Canvas and compute samplers can disagree by a fraction of a source
// pixel at exact subpixel ties. Allow isolated differences in thumbnails,
// while still requiring the requested shape and a low average error.
function compatiblePreviews(ref: Result, result: Result, chain: Entry[] = []) {
  if (!ref.previews && !result.previews) return true;
  const previews = Object.entries(ref.previews ?? {});
  if (previews.length !== Object.keys(result.previews ?? {}).length) return false;
  for (const [id, expected] of previews) {
    const frame = result.previews?.[id];
    if (
      !frame ||
      expected.width !== frame.width ||
      expected.height !== frame.height ||
      frame.imageData.byteLength !== expected.imageData.byteLength
    )
      return false;
    const a = new Uint8Array(expected.imageData),
      b = new Uint8Array(frame.imageData);
    // Tiny previews sample individual dots whose positions can change.
    // Validate full-resolution ink and tone separately, preserving alpha.
    const entry = chain.find((e) => e.id === id);
    if (entry && parallelFeedback(entry)) {
      for (let i = 3; i < a.length; i += 4) if (a[i] !== b[i]) return false;
      continue;
    }
    let error = 0;
    for (let i = 0; i < a.length; i++) {
      const delta = Math.abs(a[i] - b[i]);
      if (delta > 32) return false;
      error += delta;
    }
    if (error > a.length) return false;
  }
  return true;
}
// Share timing decisions between repeated frames only. A different palette
// with the same length, or changing gamma before a threshold, can magnify
// a one-byte rounding difference into a different ink entirely.
function costKey(req: Request, tolerance: number) {
  try {
    const start = tuningStart(req, tolerance);
    const key = JSON.stringify([
      deviceGeneration,
      graphicsFrame(),
      req.width,
      req.height,
      req.stepOutputs !== false,
      !!req.isAnimating,
      !!req.hasVideoInput,
      !!req.shareFinalOutput,
      req.linearize,
      req.wasmAcceleration,
      req.chain.some((e) => e.filterName === "Riemersma" || diffusionKernels.has(e.filterName)) &&
        wasmIsLoaded(),
      req.webglAcceleration,
      req.autoFuse !== false,
      tolerance,
      req.chain.map((e, i) => [
        e.filterName,
        e.previewSize,
        timedOptions(e, i >= start),
        e.mix,
        e.branch,
        e.resolution ?? 1,
      ]),
    ]);
    // Limit option data as well as entry count. Unusually large custom
    // inputs still work through the normal renderer.
    return key.length <= 65536 ? key : "";
  } catch {
    return "";
  }
}
function needsBytes(e: Entry, req: Request) {
  if (e.filterName === "Median Cut") return !medianGrid(req.width, req.height, e.options ?? {});
  if (e.filterName === "Pixel Art Upscale" || isVectorscope(e.filterName)) return true;
  return (
    e.filterName === "Mavica FD7" ||
    e.filterName === "Amiga HAM6" ||
    e.filterName === "Voronoi" ||
    e.filterName === "Delaunay" ||
    e.filterName === "ASCII" ||
    e.filterName === "Picture in Picture" ||
    e.filterName === "Chroma key" ||
    temporal(e.filterName, e.options) ||
    sourcePalettes.has(e.filterName)
  );
}
// Bitmap upload and presentation can dominate a software adapter's frame.
// The editor may time the two transfers after a full hardware render.
function offerBitmap(req: Request, result: Result) {
  if (
    req.hasVideoInput &&
    req.isAnimating &&
    req.stepOutputs === false &&
    !fallbackAdapter &&
    !req.chain.some((e) => needsBytes(e, req))
  )
    result.bitmapEligible = true;
  return result;
}

// A flat opening frame cannot expose rounding errors amplified by a
// later filter. Look for variation in a small sample at the actual size.
// Use an odd stride so a one-pixel pattern is not mistaken for a flat fill.
function hasDetail(bytes: ArrayBuffer) {
  const pixels = new Uint32Array(bytes);
  const stride = Math.ceil(pixels.length / 256) | 1;
  for (let i = stride; i < pixels.length; i += stride) if (pixels[i] !== pixels[0]) return true;
  return false;
}

async function measured(
  req: Request,
  offset: number,
  run: Run,
  tolerance: number,
  defer?: DeferTrial,
  key = costKey(req, tolerance),
  work?: NonNullable<ReturnType<typeof reducedWork>>,
) {
  const precision = tolerance ? outputTolerance(req.chain) : 0;
  const first = req.chain[0];
  // No search to time before this entry has seen a source frame.
  if (
    first.filterName === "Motion Vectors" &&
    req.prevInputs[first.id]?.byteLength !== req.imageData.byteLength
  )
    return explain(await run(req, offset), "sampling");
  const vector = vectorPlayback(req);
  let drawRequest = req;
  let remember: (() => void) | undefined;
  let verifyIntermediate: (() => boolean) | undefined;
  let raster: VectorRaster | undefined,
    shared = 0;
  return selectRenderer({
    key,
    run: (trial) => {
      if (trial && first.filterName === "Motion Vectors") drawRequest = captureMotion(req);
      // An earlier transform, even with a single rounded byte, can change
      // the palette. Only share analysis of the original opaque source.
      if (
        trial &&
        offset === 0 &&
        !req.convertGrayscale &&
        ((first.filterName === "Median Cut" && needsBytes(first, req)) ||
          first.filterName === "Octree Quantize" ||
          (first.filterName === "K-means" &&
            req.chain.length === 1 &&
            req.isAnimating &&
            req.hasVideoInput)) &&
        !first.mix &&
        !first.branch &&
        !first.area &&
        (first.resolution ?? 1) === 1
      ) {
        const sample: PaletteTrial = { ms: 0 };
        const entry = { ...first, options: { ...first.options, [paletteTrial]: sample } };
        drawRequest = { ...req, chain: [entry, ...req.chain.slice(1)] };
        return run(drawRequest, offset, false, true).then((ref) => {
          shared = sample.ms;
          return ref;
        });
      }
      if (trial && !req.convertGrayscale && ringEffects.has(first.filterName)) {
        return run(req, offset, false, true).then((ref) => {
          remember = cacheFrameSource(
            first.filterName,
            req.width,
            req.height,
            req.frameIndex,
            first.place ?? offset,
            req.imageData,
            first.id,
          );
          return ref;
        });
      }
      if (trial && first.filterName === "Flip-Dot Display") {
        const start = performance.now();
        drawRequest = captureDots(req);
        shared = performance.now() - start;
      }
      if (!vector || !trial) return run(req, offset, false, trial);
      const start = performance.now();
      const source = captureVector(req, (data) => {
        raster = data;
        shared = performance.now() - start;
      });
      return run(source, offset, false, trial);
    },
    sharedMs: () => shared,
    draw: async (trial, attempt) => {
      if (trial)
        attempt.validate = (check) => {
          verifyIntermediate = check;
        };
      if (work) return drawReduced(req, work, trial, attempt);
      // Even a small motion search can occupy SwiftShader for seconds.
      // Decline this trial before compilation so it cannot time out and
      // retire the device for otherwise inexpensive filters.
      if (trial && req.chain.some((e) => e.filterName === "Stable Dither")) {
        const generation = deviceGeneration;
        if (!(await gpuDevice()) || fallbackAdapter || generation !== deviceGeneration) {
          attempt.reason = fallbackAdapter ? "software" : "device";
          return null;
        }
      }
      return computeChain(drawRequest, trial, raster, attempt);
    },
    confirmed: (result) => (work ? result : offerBitmap(req, result)),
    sample: (calibrated) => {
      // A solid title can trip a diffusion texture guard. Neither an opening
      // slate nor a later cut to one should disable the rest of the video.
      const needDetail = (!calibrated && req.chain.length > 1) || req.chain.some(parallelFeedback);
      if (needDetail && !hasDetail(req.imageData)) return "detail";
      return opaqueRGBA(req.imageData) || "transparent";
    },
    transition: () => checkTransitions(work ? { ...req, ...work } : req, run, tolerance),
    defer,
    valid: (candidate, ref) => {
      if (work && parallelFeedback(first)) {
        return (
          candidate.width === req.width &&
          candidate.height === req.height &&
          !!verifyIntermediate?.() &&
          legalDots(first, new Uint32Array(candidate.imageData), new Uint32Array(req.imageData)) &&
          compatiblePreviews(ref, candidate, req.chain)
        );
      }
      // A mixed segment feeding another renderer needs byte-exact results.
      const matches = !(
        candidate.width !== ref.width ||
        candidate.height !== ref.height ||
        !(tolerance
          ? compatibleOutput(
              req.chain,
              ref.width,
              ref.height,
              candidate.imageData,
              ref.imageData,
              !!defer,
              req,
            )
          : compatible(candidate.imageData, ref.imageData, 0)) ||
        !compatibleAverages(candidate.emaMaps, ref.emaMaps) ||
        (verifyIntermediate && !verifyIntermediate()) ||
        Object.entries(ref.prevInputs).some(
          ([id, input]) =>
            !candidate.prevInputs[id] ||
            !compatible(input, candidate.prevInputs[id], Math.min(1, precision)),
        ) ||
        !compatiblePreviews(ref, candidate, req.chain) ||
        Object.entries(ref.prevOutputs).some(
          ([id, f]) =>
            !candidate.prevOutputs[id] ||
            candidate.prevOutputs[id].width !== f.width ||
            candidate.prevOutputs[id].height !== f.height ||
            !(tolerance
              ? compatibleOutput(
                  req.chain.slice(0, req.chain.findIndex((e) => e.id === id) + 1),
                  f.width,
                  f.height,
                  candidate.prevOutputs[id].imageData,
                  f.imageData,
                  !!defer,
                  req,
                )
              : compatible(candidate.prevOutputs[id].imageData, f.imageData, 0)),
        )
      );
      if (matches) remember?.();
      return matches;
    },
  });
}

// The page only probes bitmap transfers after a full GPU frame. Recheck
// the current request here as settings may have changed since that frame.
export async function present(req: Request) {
  const key = req.chain.every((e) => packed(e, req.linearize)) ? packedKey(req) : costKey(req, 1);
  const result = await timedFrame(key, () => computeChain(req));
  if (result && req.chain.length > 1) budgetGroup(key, result);
  if (result && selection(key) === true) explain(result, "faster");
  return result && offerBitmap(req, result);
}
function packedKey(req: Request) {
  const key = costKey(req, 0);
  // Mixed segments with the same filters use the general compute pipeline.
  return key && "packed" + key;
}
export function canPresent(req: Request, deferred = false) {
  if (
    gpuUnavailable ||
    req.stepOutputs !== false ||
    !req.hasVideoInput ||
    !req.isAnimating ||
    !req.chain.length ||
    activeDegauss(req) ||
    !req.chain.every((e) => available(e) && !needsBytes(e, req))
  )
    return false;
  if (req.chain.every((e) => packed(e, req.linearize)))
    return !deferred || !req.webglAcceleration || selection(packedKey(req)) === true;
  return req.webglAcceleration && selection(costKey(req, 1)) === true;
}

type Span = { from: number; end: number; inputSize?: Pick<Request, "width" | "height"> };
const unsplittable = (chain: Entry[]) =>
  chain.some((e, i) => e.area || e.branch || e.mix || (i > 0 && temporal(e.filterName, e.options)));
const colorStep = (e: Entry) =>
  filterIndex[e.filterName]?.colorOperation?.(deserializeOptions(e.options));

export function mixedSpans(
  chain: Entry[],
  linearize: boolean,
  fits: (steps: Entry[]) => boolean = () => true,
) {
  const prefix = referencePrefix(chain);
  // The last Stable Dither can replay its own input and motion state. Keep
  // a precision-sensitive opening on its original renderer and time only
  // the dither. Its place, preview and input history survive the split.
  if (
    prefix > 0 &&
    prefix === chain.length - 1 &&
    chain[prefix].filterName === "Stable Dither" &&
    chain.every(
      (e, i) =>
        !e.area && !e.branch && !e.mix && (i === prefix || !temporal(e.filterName, e.options)),
    ) &&
    eligible(chain[prefix]) &&
    fits(chain.slice(prefix))
  )
    return [{ from: prefix, end: chain.length }];
  if (unsplittable(chain)) return [];
  const spans: Span[] = [];
  for (let i = prefix; i < chain.length;) {
    if (!eligible(chain[i])) {
      i++;
      continue;
    }
    const start = i++;
    while (i < chain.length && eligible(chain[i])) i++;
    // A supported filter can have unsupported settings, need the original
    // pixels, or exceed the storage limit when preceded by other filters.
    // Try the longest suffix first. Never cut through a fused color group.
    for (let from = start; from < i; from++) {
      if (i - from < 2 && !(prefix > 0 && from === prefix && i === chain.length)) break;
      if (from && colorStep(chain[from - 1]) && colorStep(chain[from])) continue;
      const steps = chain.slice(from, i);
      if (steps.some((e) => temporal(e.filterName, e.options))) continue;
      // Tiny rounding changes can propagate arbitrarily far in diffusion or
      // feedback. Only exact byte transforms can precede another renderer.
      if (i < chain.length && !steps.every((e) => byteTransform(e, linearize))) continue;
      if (fits(steps)) {
        spans.push({ from, end: i });
        break;
      }
    }
  }
  return spans;
}

// Cache only boundaries and dimensions, never pixels or operation descriptors.
// The actual draw still validates the plan for the current frame.
let previousPlan: { key: string; spans: Span[] | null } | undefined;
function planSpans(req: Request, key: string): Span[] | null {
  const { chain } = req;
  const full =
    chain.every(req.hasVideoInput && req.isAnimating ? available : eligible) &&
    !referencePrefix(chain);
  if (!key || (full && (chain.length < 3 || unsplittable(chain)))) return full ? null : [];
  if (previousPlan?.key === key) return previousPlan.spans;
  try {
    const spans =
      full && planChain(req)
        ? null
        : mixedSpans(
            chain,
            req.linearize,
            (steps) => steps.length < chain.length && !!planChain({ ...req, chain: steps }),
          );
    previousPlan = { key, spans };
    return spans;
  } catch {
    return [];
  }
}

async function drawPacked(req: Request): Promise<Result | null> {
  const { chain, width, height, stepOutputs = true, imageData } = req;
  if (!stepOutputs && chain.some((e) => e.previewSize)) return computeChain(req);
  const start = performance.now();
  const ops = chain.map((e) =>
    filterIndex[e.filterName]?.colorOperation?.(deserializeOptions(e.options)),
  );
  const out = await computeColor(imageData, ops, stepOutputs);
  if (!out) return null;
  return {
    width,
    height,
    imageData: out[out.length - 1],
    prevInputs: {},
    emaMaps: {},
    prevOutputs: stepOutputs
      ? Object.fromEntries(
          chain.map((e, i) => [
            e.id,
            {
              width,
              height,
              imageData: !req.shareFinalOutput && i === chain.length - 1 ? out[i].slice(0) : out[i],
            },
          ]),
        )
      : {},
    stepTimes: chain.map((e, i) => ({
      id: e.id,
      name: e.displayName,
      filterName: e.filterName,
      ms: i ? 0 : performance.now() - start,
      backend: i ? "Fused" : "WebGPU",
    })),
  };
}

export async function render(
  req: Request,
  run: Run,
  progress?: (i: number) => void,
  defer?: DeferTrial,
): Promise<Result> {
  const { chain, width, height, stepOutputs = true, imageData } = req;
  if (gpuUnavailable) return explain(await run(req, 0), gpuUnavailable);
  if (
    req.webglAcceleration &&
    req.isAnimating &&
    chain.some((e) => e.filterName === "Stable Dither")
  )
    run = withStableMotion(run);
  if (!chain.length || width * height * 4 !== imageData.byteLength || activeDegauss(req))
    return explain(await run(req, 0), "settings");
  if (!chain.some(available)) {
    if (chain.length !== 1 || (chain[0].resolution ?? 1) === 1)
      return explain(await run(req, 0), "settings");
    const key = costKey(req, 1);
    const reason = rejection(key);
    if (!key || reason) return explain(await run(req, 0), reason ?? "settings");
    const work = reducedWork(req);
    if (!work) return explain(await run(req, 0), "settings");
    progress?.(0);
    return measured(req, 0, run, 1, defer, key, work);
  }
  // The original byte path has exact parity and a single packed shader.
  if (
    chain.every((e) => eligible(e) && packed(e, req.linearize)) &&
    imageData.byteLength * (stepOutputs ? chain.length : 1) <= 64 * 1024 * 1024
  ) {
    if (!opaqueRGBA(imageData)) return explain(await run(req, 0), "transparent");
    if (defer && req.webglAcceleration && !stepOutputs)
      return selectRenderer({
        key: packedKey(req),
        run: () => run(req, 0),
        draw: () => drawPacked(req),
        confirmed: (result) => offerBitmap(req, result),
        // Packed transforms are byte-exact even on flat frames.
        sample: () => true,
        transition: async () => true,
        valid: (candidate, ref) =>
          compatible(candidate.imageData, ref.imageData, 0) && compatiblePreviews(ref, candidate),
        defer,
      });
    const result = await timedFrame("", () => drawPacked(req));
    if (!result) return explain(await run(req, 0), gpuUnavailable ?? "failed");
    budgetGroup("", result);
    return offerBitmap(req, result);
  }
  if (width * height < 16384) return explain(await run(req, 0), "small");
  if (!req.webglAcceleration) return explain(await run(req, 0), "webgl-off");
  // Split only at existing canvas boundaries. A one-step island rarely
  // repays upload and readback. Stateful stages are never replayed as a baseline.
  const key = costKey(req, 1);
  const plan = planSpans(req, key);
  if (!plan) {
    progress?.(0);
    return measured(req, 0, run, 1, defer, key);
  }
  let skipped: WebGPUReason[] | undefined;
  const spans = plan.filter(({ from, end, inputSize }) => {
    // After a losing calibration, avoid a needless CPU readback boundary.
    const key = costKey(
      { ...req, ...inputSize, chain: chain.slice(from, end) },
      end === chain.length ? 1 : 0,
    );
    const reason = rejection(key);
    if (reason) (skipped ??= new Array(chain.length)).fill(reason, from, end);
    return !!key && !reason;
  });
  // Several rejected groups can be folded into a single canvas run. Keep
  // their individual explanations without introducing readback boundaries.
  function explainPart(result: Result, offset: number) {
    result.stepTimes.forEach((step, index) => {
      // A missing filter or a failed draw has no timing. The remaining
      // entries still need the explanation for their own place in the chain.
      let pos = offset + index;
      if (step.id !== undefined && step.id !== chain[pos]?.id)
        pos = chain.findIndex((e) => e.id === step.id);
      const entry = chain[pos];
      const playback = entry && (!req.hasVideoInput || !req.isAnimating) && parallelFeedback(entry);
      step.webgpuReason = skipped?.[pos] ?? (playback ? "playback" : "settings");
    });
    return result;
  }
  if (!spans.length) return explainPart(await run(req, 0), 0);
  if (!opaqueRGBA(imageData)) return explain(await run(req, 0), "transparent");
  let cursor = 0;
  const result: Result = {
    width,
    height,
    imageData,
    stepTimes: [],
    prevOutputs: {},
    prevInputs: {},
    emaMaps: {},
  };
  async function part(end: number, gpu: boolean) {
    if (end === cursor) return;
    const segment = {
      ...req,
      width: result.width,
      height: result.height,
      imageData: result.imageData,
      chain: chain.slice(cursor, end).map((e, j) => ({ ...e, place: e.place ?? cursor + j })),
    };
    const next = gpu
      ? await measured(segment, cursor, run, end === chain.length ? 1 : 0, defer)
      : explainPart(await run(segment, cursor), cursor);
    result.width = next.width;
    result.height = next.height;
    result.imageData = next.imageData;
    result.stepTimes.push(...next.stepTimes);
    Object.assign(result.prevInputs, next.prevInputs);
    Object.assign(result.prevOutputs, next.prevOutputs);
    Object.assign(result.emaMaps, next.emaMaps);
    if (next.previews) Object.assign((result.previews ??= Object.create(null)), next.previews);
    cursor = end;
  }
  for (const span of spans) {
    await part(span.from, false);
    // A reference prefix such as Pixel Art Upscale can resize the picture.
    // Look up this span with its actual measured size on subsequent frames.
    span.inputSize = { width: result.width, height: result.height };
    await part(span.end, true);
  }
  await part(chain.length, false);
  return result;
}
