import type { WorkerChainEntry } from "../workers/types";
import { filterList } from "../filters/index";
import { plots } from "./spectrumPlots";
import { proceduralEffects } from "./fixedEffects";
import { parallelFeedback } from "./parallelDiffusion";
import { checkDiffusion, type DiffusionSource } from "./diffusionQuality";
import { sameClusters, similarDots, similarTexture, adjacentInk } from "./visual";
import { branchStart } from "../utils/branch";
import { hardDecisions, matchesPalette, resampling, temporal } from "./registry";

export const dithers = new Set(
  filterList.filter((e) => e.category === "Dithering").map((e) => e.filter.name),
);

// A half-step tie in a grade, cloud or lit surface can flip a palette choice
// even when the calibration frame matches exactly.
export function referencePrefix(chain: readonly WorkerChainEntry[]) {
  let sensitive = false;
  for (let i = chain.length - 1; i >= 0; i--) {
    const name = chain[i].filterName;
    if (
      sensitive &&
      (name === "Anime Color Grade" ||
        name === "Color balance" ||
        name === "Anime Sky" ||
        name === "Relight")
    )
      return i + 1;
    if (hardDecisions.has(name) || matchesPalette(chain[i])) sensitive = true;
  }
  return 0;
}

// Calibration never permits a different ink. A single rounded sample in
// a smooth effect is much less visible than propagating it through a mask,
// feedback, or a discrete threshold on a later frame.
export function outputTolerance(chain: readonly WorkerChainEntry[]) {
  const end = chain[chain.length - 1];
  if (!end) return 0;
  if (
    end.filterName === "Falling Sand" ||
    end.filterName === "Pixelsort" ||
    end.filterName === "Glitch" ||
    dithers.has(end.filterName) ||
    matchesPalette(end)
  )
    return 0;
  if (end.filterName === "Screen Print") return 2;
  // Interpolation at a sharp wake can differ by two levels. Only the
  // displaced picture gets this tolerance. Never relax its stored state.
  if (end.filterName === "Wake Turbulence") return 2;
  if (hardDecisions.has(end.filterName)) return 1;
  // Upscaling the reduced vector glow can move a few edge samples by
  // two levels. Never continue this tolerance into history or a palette.
  if (
    chain[0].filterName === "Vector Display" &&
    chain.length <= 2 &&
    (chain.length === 1 || ["Bloom", "rgbStripe", "Vignette"].includes(end.filterName)) &&
    !chain.some(matchesPalette)
  )
    return 3;
  // Compare history at its own stage. A subsequent continuous grade
  // can amplify a one-byte mix tie, but must never change a stored frame.
  if (temporal(end.filterName, end.options)) return 1;
  if (chain.some((e) => temporal(e.filterName, e.options))) return 2;
  return 3;
}

export function compatible(
  a: ArrayBuffer,
  b: ArrayBuffer,
  tolerance: number,
  pixelsPerOutlier = 1000,
) {
  if (a.byteLength !== b.byteLength || a.byteLength % 4 !== 0) return false;
  const x = new Uint32Array(a),
    y = new Uint32Array(b);
  let outliers = 0,
    total = 0;
  for (let i = 0; i < x.length; i++) {
    const left = x[i],
      right = y[i];
    if (left === right) continue;
    if (!tolerance || left >>> 24 !== right >>> 24) return false;
    let worst = 0;
    for (let shift = 0; shift < 24; shift += 8) {
      const delta = Math.abs(((left >>> shift) & 255) - ((right >>> shift) & 255));
      if (delta > tolerance) return false;
      worst = Math.max(worst, delta);
      total += delta;
    }
    if (worst > 1 && ++outliers * pixelsPerOutlier > x.length) return false;
  }
  // Allow a few larger rounding differences only if mean RGB error
  // stays below a quarter of one byte level. Preserve the one-level rule
  // on its own for filters which already meet it.
  return !outliers || total * 4 <= x.length * 3;
}

export function compatibleAverages(
  candidate: Record<string, ArrayBuffer>,
  reference: Record<string, ArrayBuffer>,
) {
  const keys = Object.keys(reference);
  if (keys.length !== Object.keys(candidate).length) return false;
  for (const id of keys) {
    const value = candidate[id];
    if (!value || value.byteLength !== reference[id].byteLength || value.byteLength % 16 !== 0)
      return false;
    const a = new Float32Array(value),
      b = new Float32Array(reference[id]);
    // A one-level input difference contributes one tenth to the moving mean.
    for (let i = 0; i < a.length; i++)
      if (!(Math.abs(a[i] - b[i]) <= ((i & 3) === 3 ? 0 : 0.101))) return false;
  }
  return true;
}

// This ink is drawn from the untouched source, so a rounding difference
// in the background cannot move its contours. The transition probe still
// checks the unblended lines on their own before allowing a switch.
export function independentInk(chain: readonly WorkerChainEntry[]) {
  if (chain.length !== 2) return false;
  const [paper, ink] = chain;
  return (
    !paper.branch &&
    !paper.mix &&
    !matchesPalette(paper) &&
    proceduralEffects.has(paper.filterName) &&
    ink.filterName === "Line Art" &&
    ink.options?.mode !== "FDOG" &&
    !ink.mix &&
    ink.branch?.blend === "multiply" &&
    !ink.branch.mix &&
    (ink.branch.from === "source" || branchStart(chain, 1) === 0)
  );
}

// Both passes sample the same texture coordinates as their GL shaders.
// An isolated one-byte tie in the ripple can shift a caustic highlight.
// Keep the tighter peak limit on the final picture, including after a blur.
export function sharedRefraction(chain: readonly WorkerChainEntry[]) {
  const warps = chain.filter((e) => resampling.has(e.filterName));
  return (
    warps.length === 2 &&
    warps[0].filterName === "Ripple" &&
    warps[1].filterName === "Caustics" &&
    !chain.some(
      (e) =>
        e.mix ||
        e.branch ||
        matchesPalette(e) ||
        hardDecisions.has(e.filterName) ||
        temporal(e.filterName, e.options),
    )
  );
}

// A reduced, composited or transformed picture needs the chain checks.
// Only a standalone, full-size scan has the original pixels here.
export function directDiffusion(chain: readonly WorkerChainEntry[]) {
  const [e] = chain;
  return (
    chain.length === 1 &&
    !e.area &&
    !e.branch &&
    !e.mix &&
    (e.resolution ?? 1) === 1 &&
    parallelFeedback(e)
  );
}

export function compatibleOutput(
  chain: readonly WorkerChainEntry[],
  width: number,
  height: number,
  a: ArrayBuffer,
  b: ArrayBuffer,
  playbackCheck = false,
  source?: DiffusionSource,
) {
  if (a.byteLength !== b.byteLength || a.byteLength !== 4 * width * height || !a.byteLength)
    return false;
  const end = chain[chain.length - 1];
  if (source && directDiffusion(chain)) return checkDiffusion(end, width, height, a, source);
  if (chain.some(parallelFeedback)) {
    return similarDots(parallelFeedback(end) ? end : undefined, width, height, a, b, playbackCheck);
  }
  if (end?.filterName === "Line Art" && end.options?.mode === "FDOG") {
    return adjacentInk(a, b, width);
  }
  if (end?.filterName === "K-means" && !matchesPalette(end) && !end.branch && !end.mix) {
    return compatible(a, b, 0) || sameClusters(a, b);
  }
  const tolerance = outputTolerance(chain);
  // The pane layout comes from the input, never the shaded pixels. A
  // texture sample can cross the lead threshold at a joint. Allow one
  // such pixel per 100,000 only on the standalone result.
  if (
    tolerance > 0 &&
    chain.length === 1 &&
    end.filterName === "Stained Glass" &&
    !end.mix &&
    !end.branch &&
    !end.area
  )
    return compatible(a, b, 48, 100_000);
  if (compatible(a, b, tolerance)) return true;
  if (independentInk(chain)) return similarTexture(a, b, 16);
  if (tolerance > 0 && sharedRefraction(chain)) return similarTexture(a, b, 48);
  // A CMYK dot has 16 coverage samples. A Newspaper dot starts at
  // 30% ink on paper up to 220 levels lighter. Limit such boundary
  // changes to one in 10,000 pixels and never carry them into a palette.
  const background =
    end.filterName === "Picture in Picture" && end.branch?.from === "source" && !end.branch.blend
      ? chain[chain.length - 2]
      : end;
  if (tolerance > 0 && background && !matchesPalette(background)) {
    if (background.filterName === "CMYK Halftone") return similarTexture(a, b, 16, 0.0001);
    if (background.filterName === "Newspaper") return similarTexture(a, b, 66, 0.0001);
  }
  // An isolated coefficient tie affects a block of up to 64 pixels. A held
  // JPEG block is copied without accumulation. Require both low error energy
  // and a peak bound, with alpha exact. Never pass that tolerance downstream.
  if (tolerance > 0 && end?.filterName === "JPEG Artifact") return similarTexture(a, b, 12);
  // Flash adds a specular highlight before the camera's own JPEG pass.
  // Rare ties on those clipped blocks can reach a 15-level peak.
  if (tolerance > 0 && chain.length === 1 && end?.filterName === "Mavica FD7")
    return similarTexture(a, b, end.options?.flash === true ? 16 : 12);
  // On a degauss pulse a warped channel can snap to the adjacent texel.
  // Permit isolated edge samples on the final picture only. Keep alpha
  // exact and cap both the error energy and the affected area (0.05%).
  if (
    tolerance > 0 &&
    chain.length === 1 &&
    end?.filterName === "CRT Degauss" &&
    Number.isSafeInteger(end.options?._crtBurstFrame)
  )
    return similarTexture(a, b, 255, 0.0005);
  return (
    tolerance > 0 &&
    chain.some(
      (e) =>
        proceduralEffects.has(e.filterName) ||
        Object.prototype.hasOwnProperty.call(plots, e.filterName) ||
        e.filterName === "Caustics" ||
        e.filterName === "Radial Blur",
    ) &&
    !chain.some((e) => temporal(e.filterName, e.options) || hardDecisions.has(e.filterName)) &&
    similarTexture(a, b)
  );
}
