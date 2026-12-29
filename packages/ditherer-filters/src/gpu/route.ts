import { opaqueRGBA } from "../utils/opaque";
import type {
  WorkerFilterRequest as Request,
  WorkerFilterResult as Result,
  WorkerChainEntry as Entry,
} from "../workers/types";
import { filterIndex } from "../filters/index";
import { computeChain } from "./chain";
import { deviceGeneration, fallbackAdapter } from "./device";
import { graphicsFrame } from "../gl/lifetime";
import { computeColor, validPosterizeLevels } from "../utils/webgpu";
import { deserializeOptions } from "../workers/options";

import { hardDecisions, resampling, supported, temporal } from "./registry";
const eligible = (e: Entry) => !e.area && (e.resolution ?? 1) === 1 && supported.has(e.filterName);
type Run = (part: Request, offset: number, silent?: boolean) => Promise<Result>;
export type DeferTrial = (trial: () => Promise<void>) => void;
type Cost = {
  reference: number[];
  trial: { elapsed: number; overlap: number }[];
  drawing: number;
  confirm?: number[];
  use?: boolean;
};
// Calibrate repeated workloads only. Discard the cold sample from each backend.
// Device-specific by construction. Never persist a choice across driver changes.
const costs = new Map<string, Cost>();
const median = (a: number[]) => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)];
function compatible(a: ArrayBuffer, b: ArrayBuffer, tolerance: number) {
  if (a.byteLength !== b.byteLength || a.byteLength % 4 !== 0) return false;
  // Most pixels are identical. Check all four channels in one comparison
  // and inspect individual levels only where the two renderers differ.
  const x = new Uint32Array(a),
    y = new Uint32Array(b);
  for (let i = 0; i < x.length; i++) {
    const left = x[i],
      right = y[i];
    if (left === right) continue;
    if (!tolerance) return false;
    for (let shift = 0; shift < 32; shift += 8) {
      if (Math.abs(((left >>> shift) & 255) - ((right >>> shift) & 255)) > tolerance) return false;
    }
  }
  return true;
}
// Canvas and compute samplers can disagree by a fraction of a source
// pixel at exact subpixel ties. Allow isolated differences in thumbnails,
// while still requiring the requested shape and a low average error.
function compatiblePreviews(ref: Result, result: Result) {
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
    const key = JSON.stringify([
      deviceGeneration,
      graphicsFrame(),
      req.width,
      req.height,
      req.stepOutputs !== false,
      !!req.shareFinalOutput,
      req.linearize,
      req.wasmAcceleration,
      req.webglAcceleration,
      req.autoFuse !== false,
      tolerance,
      req.chain.map((e) => [e.filterName, e.previewSize, e.options, e.mix, e.branch]),
    ]);
    // Limit option data as well as entry count. Unusually large custom
    // inputs still work through the normal renderer.
    return key.length <= 65536 ? key : "";
  } catch {
    return "";
  }
}
// Byte transforms may safely feed another renderer or a hard decision.
function byteTransform(e: Entry, linearize: boolean) {
  return (e.filterName === "Flip" && !e.mix && !e.branch) || packed(e, linearize);
}
// A repeated opening slate can hide rounding errors that a later threshold
// or color transform amplifies. Check gradients and sharp edges once before
// switching any stateless workload, including a single filter.
async function checkTransitions(req: Request, run: Run, tolerance: number) {
  let boundary = req.chain.length - 1;
  while (boundary > 0 && !hardDecisions.has(req.chain[boundary].filterName)) boundary--;
  // Software sampling can change a linear-light average by one level only
  // at the full video size. The next threshold could pick a different ink.
  if (
    fallbackAdapter &&
    !req.chain.slice(0, boundary).every((e) => byteTransform(e, req.linearize))
  )
    return false;
  if (req.chain.some((e) => temporal(e.filterName))) return true;
  const width = Math.min(req.width, 256);
  const height = Math.min(req.height, 192);
  const bytes = new Uint8Array(width * height * 4);
  let seed = 42719;
  for (let i = 0; i < bytes.length; i++) {
    if (i % 4 === 3) bytes[i] = 255;
    else if (i < bytes.length / 3) bytes[i] = (i >> 2) & 255;
    else if (i < (2 * bytes.length) / 3) bytes[i] = (Math.imul(i + 3, 2654435761) >>> 12) & 255;
    else {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      bytes[i] = seed >>> 24;
    }
  }
  // These colors land near half levels in linear-light grayscale, where
  // different orders of floating-point operations can change the byte.
  if (req.linearize && boundary > 0)
    bytes.set([47, 220, 2, 255, 174, 246, 3, 255, 84, 58, 162, 255, 237, 212, 224, 255]);
  const probe = {
    ...req,
    width,
    height,
    imageData: bytes.buffer,
    stepOutputs: boundary > 0,
    chain: req.chain.map(({ previewSize: _size, ...e }) => e),
    prevOutputs: {},
    prevInputs: {},
    emaMaps: {},
  };
  const result = await computeChain(probe);
  if (!result) return false;
  const ref = await run(probe, 0, true);
  for (let i = 0; i < boundary; i++) {
    const { id } = req.chain[i];
    const a = result.prevOutputs[id];
    const b = ref.prevOutputs[id];
    if (!a || !b || !compatible(a.imageData, b.imageData, 0)) return false;
  }
  const stacked = req.chain.filter((e) => resampling.has(e.filterName)).length > 1;
  return compatible(result.imageData, ref.imageData, stacked ? 0 : tolerance);
}
// Bitmap upload and presentation can dominate a software adapter's frame.
// The editor may time the two transfers after a full hardware render.
function offerBitmap(req: Request, result: Result) {
  if (
    req.hasVideoInput &&
    req.isAnimating &&
    req.stepOutputs === false &&
    !fallbackAdapter &&
    !req.chain.some((e) => temporal(e.filterName))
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
) {
  const key = costKey(req, tolerance);
  if (!key) return run(req, offset);
  let cost = costs.get(key);
  if (!cost) {
    if (costs.size >= 128) costs.delete(costs.keys().next().value!);
    cost = { reference: [], trial: [], drawing: 0 };
    costs.set(key, cost);
  }
  if (cost.use === false) return run(req, offset);
  if (cost.use === true || cost.confirm) {
    const start = performance.now();
    const result = await computeChain(req).catch(() => null);
    if (!result) return run(req, offset);
    if (!cost.confirm) return offerBitmap(req, result);
    // The background timer included another draw. Use actual playback
    // after parity has passed, without drawing any frame twice.
    const elapsed = performance.now() - start;
    const baseline = median(cost.reference.slice(1));
    cost.confirm.push(elapsed);
    if (elapsed > 2 * baseline || cost.confirm.length >= 3) {
      cost.use = cost.confirm.length >= 3 && median(cost.confirm) < 0.95 * baseline;
      delete cost.confirm;
    }
    return result;
  }
  // Alpha is a property of a frame, not a workload. A transparent title
  // card must not permanently disqualify the following opaque video.
  if ((req.chain.length > 1 && !hasDetail(req.imageData)) || !opaqueRGBA(req.imageData))
    return run(req, offset);
  const start = performance.now();
  const ref = await run(req, offset);
  const duration = performance.now() - start;
  cost.drawing += duration;
  if (cost.reference.length < 6) cost.reference.push(duration);
  // Collect baseline samples on distinct frames. Rare stills never pay for compilation.
  if (cost.reference.length < 3) return ref;
  const check = async () => {
    const drawing = cost.drawing;
    const before = performance.now();
    const candidate = await computeChain(req).catch(() => null);
    const elapsed = performance.now() - before;
    // The first draw identifies the adapter. On software, even a one-level
    // mismatch in a chain can grow after a cut to a different scene.
    const precision = fallbackAdapter && req.chain.length > 1 ? 0 : tolerance;
    if (
      !candidate ||
      candidate.width !== ref.width ||
      candidate.height !== ref.height ||
      !compatible(candidate.imageData, ref.imageData, precision) ||
      Object.entries(ref.prevInputs).some(
        ([id, input]) =>
          !candidate.prevInputs[id] || !compatible(input, candidate.prevInputs[id], precision),
      ) ||
      !compatiblePreviews(ref, candidate) ||
      Object.entries(ref.prevOutputs).some(
        ([id, f]) =>
          !candidate.prevOutputs[id] ||
          candidate.prevOutputs[id].width !== f.width ||
          candidate.prevOutputs[id].height !== f.height ||
          !compatible(f.imageData, candidate.prevOutputs[id].imageData, precision),
      )
    ) {
      cost.use = false;
      return;
    }
    // Busy workers can skip samples. Count completed trials separately
    // from the frames shown, discarding the first GPU timing even then.
    cost.trial.push({ elapsed, overlap: cost.drawing - drawing });
    if (cost.trial.length < 4) return;
    const warm = cost.trial.slice(1);
    const baseline = median(cost.reference.slice(1));
    const limit = 0.95 * baseline;
    // A draw on this worker can delay the GPU completion callback. Allow
    // up to one frame of overlap to justify a live check, never to win it.
    const possible = median(
      warm.map(({ elapsed, overlap }) => elapsed - Math.min(overlap, baseline)),
    );
    if (possible >= limit || !(await checkTransitions(req, run, precision).catch(() => false))) {
      cost.use = false;
    } else if (median(warm.map((t) => t.elapsed)) < limit) cost.use = true;
    else cost.confirm = [];
  };
  if (defer) defer(check);
  else await check();
  return ref;
}

// The page only probes bitmap transfers after a full GPU frame. Recheck
// the current request here as settings may have changed since that frame.
export async function present(req: Request) {
  const result = await computeChain(req);
  return result && offerBitmap(req, result);
}
export function canPresent(req: Request) {
  return (
    req.stepOutputs === false &&
    req.hasVideoInput &&
    req.isAnimating &&
    req.chain.length > 0 &&
    req.chain.every((e) => eligible(e) && !temporal(e.filterName)) &&
    (req.chain.every((e) => packed(e, req.linearize)) ||
      (req.webglAcceleration && costs.get(costKey(req, 1))?.use === true))
  );
}

function packed(e: Entry, linearize: boolean) {
  if (e.branch || e.mix) return false;
  if (e.filterName === "Invert") return !e.options?.invertA;
  if (e.filterName === "Grayscale") return !linearize;
  if (e.filterName !== "Posterize") return false;
  const op = filterIndex.Posterize.colorOperation?.(deserializeOptions(e.options));
  return op?.kind === "posterize" && validPosterizeLevels(op.levels);
}

export function mixedSpans(chain: Entry[], linearize: boolean) {
  if (chain.some((e, i) => e.area || e.branch || e.mix || (i > 0 && temporal(e.filterName))))
    return [];
  const spans: { from: number; end: number }[] = [];
  for (let i = 0; i < chain.length;) {
    if (!eligible(chain[i])) {
      i++;
      continue;
    }
    const from = i++;
    while (i < chain.length && eligible(chain[i])) i++;
    // Tiny rounding changes can propagate arbitrarily far in diffusion or
    // feedback. Only exact byte transforms can precede another renderer.
    const exact = chain.slice(from, i).every((e) => byteTransform(e, linearize));
    if (
      (i === chain.length || exact) &&
      i - from >= 2 &&
      !chain.slice(from, i).some((e) => temporal(e.filterName))
    )
      spans.push({ from, end: i });
  }
  return spans;
}

export async function render(
  req: Request,
  run: Run,
  progress?: (i: number) => void,
  defer?: DeferTrial,
): Promise<Result> {
  const { chain, width, height, stepOutputs = true, imageData } = req;
  if (!chain.length || !chain.some(eligible) || width * height * 4 !== imageData.byteLength)
    return run(req, 0);
  // The original byte path has exact parity and a single packed shader.
  if (
    chain.every((e) => eligible(e) && packed(e, req.linearize)) &&
    imageData.byteLength * (stepOutputs ? chain.length : 1) <= 64 * 1024 * 1024
  ) {
    if (!opaqueRGBA(imageData)) return run(req, 0);
    if (!stepOutputs && chain.some((e) => e.previewSize)) {
      const result = await computeChain(req).catch(() => null);
      return result ? offerBitmap(req, result) : run(req, 0);
    }
    const start = performance.now();
    const ops = chain.map((e) =>
      filterIndex[e.filterName]?.colorOperation?.(deserializeOptions(e.options)),
    );
    const out = await computeColor(imageData, ops, stepOutputs).catch(() => null);
    if (!out) return run(req, 0);
    return offerBitmap(req, {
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
                imageData:
                  !req.shareFinalOutput && i === chain.length - 1 ? out[i].slice(0) : out[i],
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
    });
  }
  if (width * height < 16384 || !req.webglAcceleration) return run(req, 0);
  // Split only at existing canvas boundaries. A one-step island rarely
  // repays upload and readback. Stateful stages are never replayed as a baseline.
  if (chain.every(eligible)) {
    progress?.(0);
    return measured(req, 0, run, 1, defer);
  }
  const spans = mixedSpans(chain, req.linearize).filter(({ from, end }) => {
    // After a losing calibration, avoid a needless CPU readback boundary.
    const key = costKey({ ...req, chain: chain.slice(from, end) }, end === chain.length ? 1 : 0);
    return !!key && costs.get(key)?.use !== false;
  });
  if (!spans.length || !opaqueRGBA(imageData)) return run(req, 0);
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
      : await run(segment, cursor);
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
    await part(span.end, true);
  }
  await part(chain.length, false);
  return result;
}
