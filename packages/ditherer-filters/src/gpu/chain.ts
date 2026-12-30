import { mavicaPlan, renderMavica } from "./mavica";
import { degaussPass } from "./crtDegauss";
import { motionPlan, renderMotion } from "./motionVectors";
import { scopePlan, renderScope } from "./traceScope";
import { bindVector, vectorStage, type VectorRaster } from "./vector";
import { validPosterizeLevels } from "../utils/webgpu";
import { delayLength, delayedSource, fitsDelay } from "../filters/delay";
import { opaqueRGBA } from "../utils/opaque";
import { sameTrack } from "../utils/branch";
import { wasmIsLoaded } from "../utils/index";
import {
  deviceGeneration,
  execute,
  fallbackAdapter,
  gpuDevice,
  type Pass,
  type Stage,
} from "./device";
import { previewDimensions } from "../workers/preview";
import { referencePrefix } from "./precision";
import { crtHistory } from "./displayEffectsCrt";
import { bindVideo } from "./video";
import { bindHam6 } from "./ham6";
import { updateAverage } from "../workers/average";
import { temporalPass } from "./temporal";
import {
  isVectorscope,
  matchesPalette,
  outputLevels,
  outputPalettes,
  activeDegauss,
  effects,
  sourcePalettes,
  temporal,
} from "./registry";
import { attachComposites, canvasLighterRoundsUp } from "./composite";
import { spatial } from "./spatial";
import { palettePass, clahe, equalize } from "./tones";
import { parallelDiffusion, parallelFeedback } from "./parallelDiffusion";
import { diffusion, diffusionKernels, independentLevels } from "./diffusion";
import { ditherEffects } from "./dither";
import { pixelCraft } from "./pixelCraft";
import { jpegArtifact } from "./jpeg";
import { adaptivePalette } from "./adaptivePalette";
import { bindClusters } from "./kmeans";
import { candidate } from "./candidate";
import { colorPass } from "./color";
import { postPalette } from "./palette";
import { filterIndex } from "../filters/index";
import { asciiStage, bindAscii } from "./ascii";
import { dotStage, bindDots } from "./flipDots";
import { bmpDamage } from "./bmp";
import { regionStage, bindRegions } from "./regions";
import { driftStage, bindIndexDrift } from "./indexDrift";
import { bindRain, rainStage } from "./matrixRain";
import { pixelsort } from "./pixelsort";
import { upscale } from "./upscale";
import { paletteIsIdentity } from "../palettes/backend";
import { deserializeOptions } from "../workers/options";
import type { WorkerFilterRequest, WorkerFilterResult } from "../workers/types";
import type { ColorOperation, FilterOptionValues } from "../filters/types";

// Only allow filters that preserve local tone after a change of dot placement.
// A second threshold could amplify it into a different shape or palette.
const afterDots = new Set([
  "Bloom",
  "Chromatic aberration",
  "Vignette",
  "Flip",
  "Gaussian Blur",
  "Invert",
  "Grayscale",
]);

const samplePrefix = new Set(["Flip", "Invert", "Levels", "Pixelate"]);

/** Compile only the operation descriptors. Planning never touches a GPU. */
export function planChain(req: WorkerFilterRequest, ceilLighter = false) {
  const { chain, width, height, frameIndex, stepOutputs = true } = req;
  const n = width * height;
  if (
    !n ||
    n * 4 * (stepOutputs ? chain.length : 1) > 64 * 1024 * 1024 ||
    !chain.length ||
    chain.length > 16 ||
    referencePrefix(chain) ||
    req.displayP3 ||
    req.convertGrayscale ||
    activeDegauss(req)
  )
    return null;
  const branched = chain.some((e) => e.branch);
  const composite = branched || chain.some((e) => e.mix);
  if (
    (branched && req.sourceData) ||
    (composite &&
      chain.some(
        (e) =>
          e.filterName !== "Delay" &&
          (branched || e.filterName !== "Matrix Rain") &&
          temporal(e.filterName, e.options),
      ))
  )
    return null;
  const stages: Stage[] = [];
  let scale = 1;
  let sampleStage = 0;
  let scope: ReturnType<typeof scopePlan> = null;
  let motion: ReturnType<typeof motionPlan> = null;
  let camera: ReturnType<typeof mavicaPlan> = null;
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
    const finish = outputPalettes.has(name) && matchesPalette(e);
    if (finish && !outputLevels.has(name) && options.palette?.name === "nearest") return null;
    const palette = finish ? postPalette(options.palette, 0) : undefined;
    if (finish && !palette) return null;
    // The post-pass reads the completed result before strength or branch
    // compositing. Its input must stay separate from adjacent colour groups.
    const base: FilterOptionValues = finish
      ? { ...options, palette: filter.defaults?.palette }
      : options;
    const operation = filter.colorOperation?.(base);
    if (operation) {
      if (operation.kind === "posterize" && !validPosterizeLevels(operation.levels)) return null;
      if (
        Object.values(operation).some(
          (v) => typeof v === "number" && !Number.isFinite(Math.fround(v)),
        )
      )
        return null;
      if (palette) {
        flush(index - 1);
        const pass = colorPass(
          [operation],
          operation.kind === "adjust" && !!operation.highPrecision,
        );
        stages.push({ index, passes: [pass, { ...palette, over: "input" }] });
        continue;
      }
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
    const o = { ...filter.defaults, ...base };
    if (filter.cacheTick)
      Object.assign(o, {
        _frameIndex: frameIndex,
        _mediaTime: req.mediaTime,
        _playbackTime: req.playbackTime,
        _chainIndex: e.place ?? index,
      });
    let passes: Pass[] | null = null;
    // Segmentation and HAM6 register selection need the original source.
    if ((name === "Stained Glass" || name === "Amiga HAM6") && (index !== 0 || req.inputBitmap))
      return null;
    // With no background the inset can only feed a branch join. Subsequent
    // filters expect the opaque picture produced by that join.
    if (
      name === "Picture in Picture" &&
      (req.inputBitmap ||
        (!o.behind && (!e.branch || sameTrack(e, chain[index + 1]) || e.mix || palette)))
    )
      return null;
    // The presentation surface and subsequent stages assume opaque input.
    if (name === "Chroma key" && (index !== chain.length - 1 || composite || req.inputBitmap))
      return null;
    if (name === "Quantize" || name === "Ordered") {
      const pass = palettePass(name, o, frameIndex);
      if (pass) passes = [pass];
    } else if (parallelFeedback(e)) {
      if (
        !req.hasVideoInput ||
        !req.isAnimating ||
        composite ||
        (name === "Riemersma" && !req.wasmAcceleration) ||
        chain.some((s) => temporal(s.filterName, s.options)) ||
        chain.slice(index + 1).some((s) => !afterDots.has(s.filterName) || matchesPalette(s))
      )
        return null;
      passes = parallelDiffusion(name, o, width, height);
    } else if (name === "Riemersma")
      passes = req.wasmAcceleration === false ? null : independentLevels(o);
    else if (diffusionKernels.has(name))
      passes = diffusion(name, o, width, height, req.linearize, req.wasmAcceleration !== false);
    else if (name === "N-Candidate") passes = candidate(o, req.linearize);
    else if (Object.prototype.hasOwnProperty.call(ditherEffects, name))
      passes = ditherEffects[name](o, width, height, frameIndex);
    else if (name === "Cluster Quantize" || name === "Palette Optimizer")
      passes = pixelCraft(name, o, width, height);
    else if (name === "Voronoi" || name === "Delaunay") {
      if (req.inputBitmap || Math.max(width, height) > 8192 || width * height > 4096 * 2160)
        return null;
      if (name === "Delaunay" && (index !== 0 || o.showEdges || width < 2 || height < 2))
        return null;
      if (name === "Voronoi" && !(Number(o.cells) >= 1 && Number(o.cells) <= 2000)) return null;
      const stage = regionStage(index);
      if (palette) stage.passes.push({ ...palette, over: "input" });
      stages.push(stage);
      continue;
    } else if (name === "Palette Index Drift") {
      if (index !== 0 || req.inputBitmap) return null;
      const stage = driftStage(Number(o.paletteSize));
      if (!stage) return null;
      stages.push(stage);
      continue;
    } else if (sourcePalettes.has(name)) passes = adaptivePalette(name, o);
    else if (
      name !== "Line Art" &&
      name !== "Halftone" &&
      name !== "Pixelate" &&
      name !== "Binarize" &&
      name !== "Scanline" &&
      name !== "Thermal Printer" &&
      name !== "Palette Mapper" &&
      name !== "Stripe (Horizontal)" &&
      name !== "Stripe (Vertical)" &&
      name !== "Stable Dither" &&
      name !== "Cellular Automata" &&
      // Teletext's own default includes an eight-level output palette.
      !(name === "Teletext" && palette) &&
      !paletteIsIdentity(o.palette as Parameters<typeof paletteIsIdentity>[0])
    )
      return null;
    else if (name === "rgbStripe" && temporal(name, o)) {
      const stage = crtHistory(req, index, o);
      if (!stage || stage.passes.some((pass) => !pass.args.every(Number.isFinite))) return null;
      if (palette) stage.passes.push({ ...palette, over: "input" });
      stages.push(stage);
      continue;
    } else if (name === "Matrix Rain") {
      const stage = rainStage(req, index, o);
      if (!stage) return null;
      if (palette) stage.passes.push({ ...palette, over: "input" });
      stages.push(stage);
      continue;
    } else if (name === "Flip-Dot Display") {
      const stage = !index && !req.inputBitmap && dotStage(o);
      if (!stage) return null;
      stages.push(stage);
      continue;
    } else if (name === "ASCII") {
      const stage = !req.inputBitmap && asciiStage(index, o, width, height);
      if (!stage || stage.passes.some((pass) => !pass.args.every(Number.isFinite))) return null;
      stages.push(stage);
      continue;
    } else if (name === "CRT Degauss") {
      // An idle manual pulse is free on the original path. Keep automatic
      // triggers and any later threshold on that same path as well.
      if (chain.length !== 1 || req.inputBitmap) return null;
      passes = degaussPass({ ...o, _chainIndex: e.place ?? index }, width, height, frameIndex);
    } else if (name === "Mavica FD7") {
      camera = mavicaPlan(req, o);
      if (!camera) return null;
      stages.push(camera.stage);
      continue;
    } else if (name === "Motion Vectors") {
      motion = motionPlan(req, o);
      if (!motion) return null;
      stages.push(motion.stage);
      continue;
    } else if (isVectorscope(name)) {
      if (chain.length !== 1 || composite || req.inputBitmap) return null;
      scope = scopePlan(req, o);
      if (!scope) return null;
      stages.push(scope.stage);
      continue;
    } else if (name === "Pixel Art Upscale") {
      // The remaining stages and the bitmap surface expect unchanged dimensions.
      if (chain.length !== 1 || composite || req.inputBitmap || n * 16 > 64 * 1024 * 1024)
        return null;
      scale = 2;
      passes = upscale(o, width, height);
    } else if (name === "Glitch") passes = bmpDamage(o, width, height);
    else if (name === "Pixelsort") passes = pixelsort(o, width, height);
    else if (effects.has(name)) passes = effects.get(name)!(o, width, height, frameIndex);
    else if (name === "Histogram equalization") passes = equalize(o, width, height);
    else if (name === "CLAHE") passes = clahe(o, width, height);
    else if (name === "JPEG Artifact") {
      if (req.inputBitmap) return null;
      const stage = jpegArtifact(req, index, options);
      if (!stage) return null;
      stages.push(stage);
      continue;
    } else if (name === "Delay") {
      const frames = delayLength(o.frames);
      if (!req.isAnimating || req.inputBitmap || !fitsDelay(width, height, frames)) return null;
      stages.push({
        index,
        delay: frames,
        passes: [{ body: "dst[i]=src[i];", args: [], prepare: true }],
      });
      continue;
    } else if (name === "Vector Display") {
      const stage = index === 0 ? vectorStage(req) : null;
      if (!stage) return null;
      stages.push(stage);
      continue;
    } else if (temporal(name, o)) {
      const stage = temporalPass(req, index, o);
      if (!stage || stage.passes.some((p) => !p.args.every(Number.isFinite))) return null;
      stages.push(stage);
      continue;
    } else passes = spatial(name, o, width, height, frameIndex);
    if (!passes || passes.some((p) => !p.args.every(Number.isFinite))) return null;
    if (passes.some((p) => p.inputArgs)) {
      if (req.inputBitmap) return null;
      // A seeded palette is very sensitive to small changes in its input.
      // Only split after simple transforms that pass exact prefix checks.
      if (index > 0) {
        if (
          composite ||
          chain.some((e) => temporal(e.filterName, e.options)) ||
          !chain.slice(0, index).every((e) => samplePrefix.has(e.filterName) && !matchesPalette(e))
        )
          return null;
        sampleStage = stages.length;
      }
    }
    if (palette) passes.push({ ...palette, over: "input" });
    stages.push({ index, passes });
  }
  flush(chain.length - 1);
  if (composite && !attachComposites(chain, stages, ceilLighter)) return null;
  // Only the original source is available without a mid-chain readback.
  if (stages.some((s) => s.delay && s.index !== 0 && s.from !== 0)) return null;
  if (!stepOutputs)
    for (const stage of stages) {
      const size = previewDimensions(width * scale, height * scale, chain[stage.index].previewSize);
      if (size) stage.preview = size;
    }
  return {
    stages,
    scope,
    motion,
    camera,
    sampleStage,
    width: width * scale,
    height: height * scale,
  };
}

export async function computeChain(
  req: WorkerFilterRequest,
  trial = false,
  vector?: VectorRaster,
  validate?: (check: () => boolean) => void,
): Promise<WorkerFilterResult | null> {
  const generation = deviceGeneration;
  const start = performance.now();
  const { imageData, width, height, linearize, stepOutputs = true, chain } = req;
  if (!req.inputBitmap && imageData.byteLength !== width * height * 4) return null;
  if (!req.inputBitmap && !opaqueRGBA(imageData)) return null;
  const plan = planChain(req, canvasLighterRoundsUp(chain));
  if (!plan) return null;
  // Preserve Riemersma's behavior while its reference module is unavailable.
  if (chain.some((e) => e.filterName === "Riemersma") && !wasmIsLoaded()) return null;
  // SwiftShader can change a turbulence hash, gray noise threshold or mirrored ink choice.
  // Large shared transforms can spend seconds compiling on software
  // adapters and take longer per frame than WebGL.
  if (
    chain.some(
      (e) =>
        e.filterName.startsWith("FFT ") ||
        e.filterName === "JPEG Artifact" ||
        e.filterName === "Wake Turbulence" ||
        e.filterName === "Reaction-Diffusion" ||
        e.filterName === "Stable Fluids" ||
        e.filterName === "Mavica FD7" ||
        e.filterName === "Motion Vectors" ||
        (e.filterName === "Mirror" &&
          (e.options?.mode ?? "KALEIDOSCOPE") === "KALEIDOSCOPE" &&
          matchesPalette(e)) ||
        (linearize && e.filterName === "Random" && e.options?.grayscale),
    )
  ) {
    await gpuDevice();
    if (fallbackAdapter || generation !== deviceGeneration) return null;
  }
  const { stages, sampleStage } = plan;
  // Read back the intermediate picture only when an adaptive palette needs
  // it. Time the two submissions and CPU sampling together as one draw.
  let sampled = imageData;
  const prefix = sampleStage
    ? await execute(stages.slice(0, sampleStage), imageData, width, height, linearize, stepOutputs)
    : null;
  if (sampleStage) {
    if (!prefix || generation !== deviceGeneration) return null;
    sampled = prefix.frames[stages[sampleStage - 1].index];
  }
  const sampler = stages[sampleStage];
  if (chain[sampler.index].filterName === "K-means" && !bindClusters(req, sampler, sampled))
    return null;
  for (const pass of sampler.passes) {
    if (!pass.inputArgs) continue;
    const args = pass.inputArgs(sampled, width, height, pass.args);
    if (!args || !args.every(Number.isFinite)) return null;
    pass.args = args;
  }
  const saves: ((input: ImageData) => void)[] = [];
  for (const stage of stages) {
    const name = chain[stage.index].filterName;
    if (name === "Amiga HAM6" && !bindHam6(req, stage)) return null;
    if ((name === "Voronoi" || name === "Delaunay") && !bindRegions(req, stage)) return null;
    if (chain[stage.index].filterName === "Palette Index Drift" && !bindIndexDrift(req, stage))
      return null;
    if (chain[stage.index].filterName === "Matrix Rain" && !bindRain(req, stage)) return null;
    if (
      chain[stage.index].filterName === "ASCII" &&
      !bindAscii(stage, chain[stage.index].options ?? {})
    )
      return null;
    if (chain[stage.index].filterName === "Flip-Dot Display") bindDots(req, stage);
    if (!stage.delay) continue;
    const e = chain[stage.index];
    const past = delayedSource(
      width,
      height,
      stage.delay,
      req.frameIndex,
      e.place ?? stage.index,
      e.id,
    );
    if (!past || (past.pixels && !opaqueRGBA(past.pixels))) return null;
    if (past.pixels) {
      stage.uploads = [past.pixels];
      stage.passes[0].body = "dst[i]=tmp[i];";
    }
    if (!trial) saves.push(past.commit);
  }
  const commitVideo = bindVideo(req, stages, trial);
  if (!commitVideo) return null;
  const pixels =
    chain[0].filterName === "Vector Display" ? bindVector(req, stages[0], vector) : sampled;
  if (!pixels) return null;
  let rendered;
  if (plan.motion) rendered = await renderMotion(req, plan.motion);
  else if (plan.scope) rendered = await renderScope(req, plan.scope);
  else if (plan.camera) rendered = await renderMavica(req, plan.camera);
  else
    rendered = await execute(
      sampleStage ? stages.slice(sampleStage) : stages,
      pixels,
      plan.width,
      plan.height,
      linearize,
      stepOutputs,
      req.inputBitmap,
    );
  if (!rendered) return null;
  // A timed-out frame may already have been replayed on the normal path.
  if (generation !== deviceGeneration) {
    rendered.output?.close();
    return null;
  }
  if (saves.length) {
    // The caller can transfer or reuse its buffer as soon as we return.
    const snapshot = new ImageData(new Uint8ClampedArray(imageData.slice(0)), width, height);
    for (const save of saves) save(snapshot);
  }
  const out = rendered.frames;
  if (prefix) {
    if (stepOutputs)
      prefix.frames.forEach((frame, i) => {
        out[i] = frame;
      });
    for (const [i, preview] of prefix.previews) rendered.previews.set(i, preview);
  }
  if (!commitVideo(out, validate)) {
    rendered.output?.close();
    return null;
  }
  if (!trial) plan.motion?.commit?.();
  const last = out[out.length - 1] ?? new ArrayBuffer(0);
  const result: WorkerFilterResult = {
    ...(rendered.output ? { bitmap: rendered.output } : {}),
    imageData: last,
    width: plan.width,
    height: plan.height,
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
  for (const { index: i, history, average } of stages) {
    const e = chain[i];
    if (history?.needsInput)
      result.prevInputs[e.id] = i === 0 ? imageData.slice(0) : out[i - 1].slice(0);
    if (average)
      result.emaMaps[e.id] = updateAverage(
        new Uint8ClampedArray(i === 0 ? imageData : out[i - 1]),
        req.emaMaps?.[e.id],
        trial,
      );
    if (stepOutputs || (history && !history.inputOnly))
      result.prevOutputs[e.id] = {
        width: plan.width,
        height: plan.height,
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
