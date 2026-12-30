import type { ChainEntry, StepTime } from "reducers/filters";

// A cached step keeps its last reading only if the whole draw was reused.
// A partial group has no independent measurement, even for its budget.
export function cachedStepTimes(
  prefix: readonly Pick<ChainEntry, "id" | "displayName">[],
  previous: readonly StepTime[],
) {
  const times: StepTime[] = prefix.map(({ id, displayName: name }) => ({ id, name, ms: 0 }));
  for (let i = 0; i < times.length && i < previous.length;) {
    // WebGPU reports the group size on its first step. WebGL reports
    // the total on the step following a run of fused operations.
    let end = i + Math.max(1, previous[i].groupSize ?? 1);
    if (previous[i].backend === "Fused") {
      while (previous[end - 1]?.backend === "Fused") end++;
    }
    if (end > times.length || end > previous.length) break;
    const group = previous.slice(i, end);
    if (group.every(({ id, name }, j) => id === times[i + j].id && name === times[i + j].name))
      times.splice(i, group.length, ...group);
    i = end;
  }
  return times;
}

// Preserve non-finite failure signals even if a group has a budget estimate.
export function budgetTime({ ms, budgetMs }: Pick<StepTime, "ms" | "budgetMs">) {
  return Number.isFinite(ms) ? (budgetMs ?? ms) : ms;
}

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
