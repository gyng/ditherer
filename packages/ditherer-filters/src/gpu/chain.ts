import { validPosterizeLevels } from "../utils/webgpu";
import { opaqueRGBA } from "../utils/opaque";
import { execute, type Pass, type Stage } from "./device";
import { previewDimensions } from "../workers/preview";
import { temporalPass } from "./temporal";
import { effects, temporal } from "./registry";
import { attachComposites } from "./composite";
import { spatial } from "./spatial";
import { palettePass, clahe } from "./tones";
import { colorPass } from "./color";
import { filterIndex } from "../filters/index";
import { paletteIsIdentity } from "../palettes/backend";
import { deserializeOptions } from "../workers/options";
import type { WorkerFilterRequest, WorkerFilterResult } from "../workers/types";
import type { ColorOperation } from "../filters/types";

/** Compile only the operation descriptors. Planning never touches a GPU. */
export function planChain(req: WorkerFilterRequest) {
  const { chain, width, height, frameIndex, stepOutputs = true } = req;
  const n = width * height;
  if (
    !n ||
    n * 4 * (stepOutputs ? chain.length : 1) > 64 * 1024 * 1024 ||
    !chain.length ||
    chain.length > 16 ||
    req.displayP3 ||
    req.convertGrayscale
  )
    return null;
  const branched = chain.some((e) => e.branch);
  const composite = branched || chain.some((e) => e.mix);
  if ((branched && req.sourceData) || (composite && chain.some((e) => temporal(e.filterName))))
    return null;
  const stages: Stage[] = [];
  let ops: ColorOperation[] = [],
    precise = false;
  const flush = (last: number) => {
    const first = last - ops.length + 1;
    // Compute only requested prefixes. Never feed a rounded preview back
    // into the next operation of a high-precision group.
    const priorStages = stages.length;
    for (let index = first; index <= last; index++) {
      if (index !== last && !stepOutputs && !chain[index].previewSize) continue;
      stages.push({
        index,
        prefix: stages.length > priorStages,
        passes: [colorPass(ops.slice(0, index - first + 1), precise)],
      });
    }
    ops = [];
    precise = false;
  };
  for (const [index, e] of chain.entries()) {
    if (e.area || (e.resolution ?? 1) !== 1) return null;
    const name = e.filterName,
      filter = filterIndex[name];
    if (!filter) return null;
    const options = deserializeOptions(e.options);
    const operation = filter.colorOperation?.(options);
    if (operation) {
      if (operation.kind === "posterize" && !validPosterizeLevels(operation.levels)) return null;
      if (
        Object.values(operation).some(
          (v) => typeof v === "number" && !Number.isFinite(Math.fround(v)),
        )
      )
        return null;
      if (branched || e.mix) flush(index - 1);
      if (operation.kind === "adjust" && operation.highPrecision && !precise) {
        flush(index - 1);
        precise = true;
      }
      ops.push(operation);
      if (branched || e.mix) flush(index);
      continue;
    }
    flush(index - 1);
    const o = { ...filter.defaults, ...options };
    let passes: Pass[] | null = null;
    if (name === "Quantize" || name === "Ordered") {
      const pass = palettePass(name, o, frameIndex);
      if (pass) passes = [pass];
    } else if (
      name !== "Halftone" &&
      name !== "Pixelate" &&
      name !== "Binarize" &&
      name !== "Scanline" &&
      name !== "Thermal Printer" &&
      !paletteIsIdentity(o.palette as Parameters<typeof paletteIsIdentity>[0])
    )
      return null;
    else if (effects.has(name)) passes = effects.get(name)!(o, width, height, frameIndex);
    else if (name === "CLAHE") passes = clahe(o, width, height);
    else if (temporal(name)) {
      const stage = temporalPass(req, index, o);
      if (!stage || stage.passes.some((p) => !p.args.every(Number.isFinite))) return null;
      stages.push(stage);
      continue;
    } else passes = spatial(name, o, width, height, frameIndex);
    if (!passes || passes.some((p) => !p.args.every(Number.isFinite))) return null;
    stages.push({ index, passes });
  }
  flush(chain.length - 1);
  if (composite && !attachComposites(chain, stages)) return null;
  if (!stepOutputs)
    for (const stage of stages) {
      const size = previewDimensions(width, height, chain[stage.index].previewSize);
      if (size) stage.preview = size;
    }
  return { stages };
}

export async function computeChain(req: WorkerFilterRequest): Promise<WorkerFilterResult | null> {
  const start = performance.now();
  const { imageData, width, height, linearize, stepOutputs = true, chain } = req;
  if (!req.inputBitmap && imageData.byteLength !== width * height * 4) return null;
  if (!req.inputBitmap && !opaqueRGBA(imageData)) return null;
  const plan = planChain(req);
  if (!plan) return null;
  const { stages } = plan;
  const rendered = await execute(
    stages,
    imageData,
    width,
    height,
    linearize,
    stepOutputs,
    req.inputBitmap,
  );
  if (!rendered) return null;
  const out = rendered.frames;
  const last = out[out.length - 1] ?? new ArrayBuffer(0);
  const result: WorkerFilterResult = {
    ...(rendered.output ? { bitmap: rendered.output } : {}),
    imageData: last,
    width,
    height,
    prevInputs: {},
    prevOutputs: {},
    emaMaps: {},
    stepTimes: chain.map((e, i) => ({
      id: e.id,
      name: e.displayName,
      filterName: e.filterName,
      ms: i ? 0 : performance.now() - start,
      backend: i ? "Fused" : "WebGPU",
    })),
  };
  for (const { index: i, history } of stages) {
    const e = chain[i];
    if (history?.needsInput)
      result.prevInputs[e.id] = i === 0 ? imageData.slice(0) : out[i - 1].slice(0);
    if (stepOutputs || history)
      result.prevOutputs[e.id] = {
        width,
        height,
        imageData: !req.shareFinalOutput && i === chain.length - 1 ? last.slice(0) : out[i],
      };
  }
  for (const { index, preview } of stages)
    if (preview) {
      (result.previews ??= Object.create(null))[chain[index].id] = {
        ...preview,
        imageData: rendered.previews.get(index)!,
      };
    }
  return result;
}
