import { filterIndex } from "../filters/index";
import { paletteIsIdentity } from "../palettes/backend";
import type { WorkerChainEntry, WorkerFilterRequest } from "../workers/types";
import { temporal } from "./registry";

// Only scalar uniforms with constant work on both renderers. Radius on
// a blur, for example, changes its kernel size and must keep its own trial.
const uniforms = new Map<string, string[]>([
  ["Brightness/Contrast", ["brightness", "contrast", "exposure"]],
  ["Channel Mixer", ["rr", "rg", "rb", "gr", "gg", "gb", "br", "bg", "bb"]],
  ["Bloom", ["strength"]],
  ["Sharpen", ["strength"]],
  ["Sepia", ["intensity"]],
  ["Vignette", ["strength", "radius", "softness"]],
]);
// A moving value can precede only smooth, non-amplifying color changes.
// A later threshold, arbitrary curve or resampler must see the exact same
// upstream settings that were checked during calibration.
const smooth = new Set(["Sepia", "Vignette", "Invert", "Grayscale"]);
export function tuningStart(req: WorkerFilterRequest, tolerance: number) {
  const { chain } = req;
  if (
    !tolerance ||
    !req.hasVideoInput ||
    !req.isAnimating ||
    req.stepOutputs !== false ||
    chain.some(
      (e) =>
        e.mix ||
        e.branch ||
        e.area ||
        temporal(e.filterName, e.options) ||
        !paletteIsIdentity(e.options?.palette as Parameters<typeof paletteIsIdentity>[0]),
    )
  )
    return chain.length;
  let i = chain.length;
  while (i > 0 && smooth.has(chain[i - 1].filterName)) i--;
  if (i > 0 && uniforms.has(chain[i - 1].filterName)) i--;
  return i;
}

export function timedOptions(e: WorkerChainEntry, movingUniforms = true) {
  // The live clock selects a slot within a fixed-size beat. Retain the
  // slicing options and distinguish a show clock from fallback tempo.
  if (e.filterName === "Beat Slicer" && typeof e.options?._beats === "number") {
    const fixed = { ...e.options };
    delete fixed._beats;
    return [fixed, ["_beats"]];
  }
  if (!movingUniforms) return e.options;
  const keys = uniforms.get(e.filterName);
  if (!keys || !e.options) return e.options;
  const definitions = filterIndex[e.filterName]?.optionTypes;
  const fixed = { ...e.options };
  const moving = [];
  for (const key of keys) {
    const field = definitions?.[key];
    const value = fixed[key];
    if (
      field &&
      "range" in field &&
      typeof value === "number" &&
      value >= field.range[0] &&
      value <= field.range[1]
    ) {
      moving.push(key);
      delete fixed[key];
    }
  }
  return moving.length ? [fixed, moving] : e.options;
}
