import type { StepTime } from "reducers/filters";

/** A zero/invalid duration has no measured FPS (including cached frames). */
export const formatFrameRate = (durationMs: number): string => {
  const rate = 1000 / durationMs;
  return Number.isFinite(rate) && rate > 0 ? `${rate.toFixed(1)} fps` : "— fps";
};

const rendererNames = new Map([
  ["WebGPU", "WebGPU"],
  ["WebGL2", "GL"],
  ["WebGL", "GL"],
  ["Resident", "GL"],
  ["WASM", "WASM"],
  ["JS", "JS"],
  ["JavaScript", "JS"],
]);

/** The parenthesized reason may mention a backend that could not run. */
export function formatStepTime({ ms, backend }: StepTime, digits = 0) {
  if (backend === "Fused") return "Grouped";
  const name = backend?.split(" ", 1)[0];
  if (name === "GL-unavailable") return "GL unavailable";
  const time = !digits && ms < 1 ? "<1" : ms.toFixed(digits);
  const tag = name && rendererNames.get(name);
  return tag ? `${time} ms ${tag}` : `${time} ms`;
}
