import { filterIndex } from "../filters/index";
import { validPosterizeLevels } from "../utils/webgpu";
import { deserializeOptions } from "../workers/options";
import type {
  WorkerFilterRequest as Request,
  WorkerFilterResult as Result,
  WorkerChainEntry as Entry,
} from "../workers/types";
import { computeChain } from "./chain";
import { fallbackAdapter } from "./device";
import { parallelFeedback } from "./parallelDiffusion";
import { checkDiffusion } from "./diffusionQuality";
import {
  compatible,
  compatibleOutput,
  directDiffusion,
  dithers,
  independentInk,
  sharedRefraction,
} from "./precision";
import { hardDecisions, matchesPalette, resampling, temporal } from "./registry";
import { partialDephase } from "./spectrum";

export type Run = (
  part: Request,
  offset: number,
  silent?: boolean,
  trial?: boolean,
) => Promise<Result>;

export function packed(e: Entry, linearize: boolean) {
  if (e.branch || e.mix) return false;
  if (e.filterName === "Invert") return !e.options?.invertA;
  if (e.filterName === "Grayscale") return !linearize;
  if (e.filterName !== "Posterize") return false;
  const op = filterIndex.Posterize.colorOperation?.(deserializeOptions(e.options));
  return op?.kind === "posterize" && validPosterizeLevels(op.levels);
}

// Byte transforms may safely feed another renderer or a hard decision.
export function byteTransform(e: Entry, linearize: boolean) {
  return (
    (e.filterName === "Flip" && !e.mix && !e.branch && !matchesPalette(e)) || packed(e, linearize)
  );
}

// GL implementations may round half turns differently. Check the
// direction on an odd-sized repeating pattern before a partial rotation,
// even if the real frames used for calibration contain no such signal.
async function matchesPhase(req: Request, run: Run) {
  const width = 193,
    height = 129;
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++, i += 4) {
      pixels[i] = (x & 1) * 255;
      pixels[i + 1] = (y & 1) * 255;
      pixels[i + 2] = ((x ^ y) & 1) * 255;
      pixels[i + 3] = 255;
    }
  const name = "FFT Dephase";
  const test = {
    ...req,
    width,
    height,
    imageData: pixels.buffer,
    stepOutputs: false,
    chain: [
      {
        id: "phase",
        filterName: name,
        displayName: name,
        options: { ...filterIndex[name].defaults, amount: 0.35 },
      },
    ],
    prevOutputs: {},
    prevInputs: {},
    emaMaps: {},
  };
  const result = await computeChain(test);
  return !!result && compatible(result.imageData, (await run(test, 0, true)).imageData, 1);
}

// A repeated opening slate can hide rounding errors that a later threshold
// or color transform amplifies. Check gradients and sharp edges once before
// switching any stateless workload, including a single filter.
export async function checkTransitions(req: Request, run: Run, tolerance: number) {
  let boundary = req.chain.length - 1;
  while (
    boundary > 0 &&
    !hardDecisions.has(req.chain[boundary].filterName) &&
    !matchesPalette(req.chain[boundary])
  )
    boundary--;
  // An exact ink decision can feed a later continuous effect. Check the
  // inks themselves as well as the inputs to the last hard decision.
  if (
    boundary < req.chain.length - 1 &&
    (dithers.has(req.chain[boundary].filterName) || matchesPalette(req.chain[boundary]))
  )
    boundary++;
  // Software sampling can change a linear-light average by one level only
  // at the full video size. The next threshold could pick a different ink.
  if (
    fallbackAdapter &&
    !req.chain.slice(0, boundary).every((e) => byteTransform(e, req.linearize))
  )
    return false;
  if (
    req.chain.some((e) => partialDephase(e.filterName, e.options)) &&
    !(await matchesPhase(req, run))
  )
    return false;
  if (req.chain.some((e) => temporal(e.filterName, e.options))) return true;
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
  // The source already specifies the scan. A second full render of this
  // synthetic transition cannot tell us whether the algorithm is correct.
  if (tolerance && directDiffusion(probe.chain))
    return (
      result.width === width &&
      result.height === height &&
      checkDiffusion(probe.chain[0], width, height, result.imageData, probe)
    );
  const ref = await run(probe, 0, true);
  if (result.width !== ref.width || result.height !== ref.height) return false;
  const ink = tolerance && independentInk(req.chain);
  if (ink) {
    const { id, filterName, displayName, options, place = 1 } = probe.chain[1];
    const layer = {
      ...probe,
      chain: [{ id, filterName, displayName, options, place }],
      stepOutputs: false,
    };
    const raw = await computeChain(layer);
    if (!raw || !compatible(raw.imageData, (await run(layer, 1, true)).imageData, 0)) return false;
  }
  for (let i = 0; i < boundary; i++) {
    const { id } = req.chain[i];
    const a = result.prevOutputs[id];
    const b = ref.prevOutputs[id];
    if (!a || !b) return false;
    if (ink || (parallelFeedback(req.chain[i]) && tolerance)) {
      if (
        !compatibleOutput(
          req.chain.slice(0, i + 1),
          width,
          height,
          a.imageData,
          b.imageData,
          false,
          probe,
        )
      )
        return false;
    } else if (!compatible(a.imageData, b.imageData, 0)) return false;
  }
  const stacked = req.chain.filter((e) => resampling.has(e.filterName)).length > 1;
  return (stacked && !sharedRefraction(req.chain)) || !tolerance
    ? compatible(result.imageData, ref.imageData, 0)
    : compatibleOutput(
        req.chain,
        ref.width,
        ref.height,
        result.imageData,
        ref.imageData,
        false,
        probe,
      );
}
