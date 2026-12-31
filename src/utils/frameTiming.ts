import { t } from "@src/i18n";
import type { ChainEntry, StepTime } from "reducers/filters";

// WebGPU gives the first step a total and a count. WebGL follows its
// fused steps with the measured draw. Skip a whole group at once, since
// its last fused step can sit beside the first one of a different group.
export function timingGroupEnd(steps: readonly StepTime[], start: number) {
  const count = steps[start].groupSize;
  if (count && count > 1) return start + count;
  let last = start;
  while (steps[last]?.backend === "Fused") last++;
  return last + 1;
}

// A cached step keeps its last reading only if the whole draw was reused.
// A partial group has no independent measurement, even for its budget.
export function cachedStepTimes(
  prefix: readonly Pick<ChainEntry, "id" | "displayName">[],
  previous: readonly StepTime[],
) {
  const times: StepTime[] = prefix.map(({ id, displayName: name }) => ({
    id,
    name,
    ms: 0,
    cached: true,
  }));
  for (let i = 0; i < times.length && i < previous.length;) {
    const end = timingGroupEnd(previous, i);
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
  return Number.isFinite(rate) && rate > 0 ? t("{rate} fps", { rate: rate.toFixed(1) }) : "— fps";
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

const reasons: Record<NonNullable<StepTime["webgpuReason"]>, string> = {
  disabled: "WebGPU is off in Settings → Performance.",
  unavailable: "This browser does not expose WebGPU to the filter worker.",
  adapter: "The browser supports WebGPU but didn’t provide a graphics adapter.",
  device: "The browser couldn’t open the WebGPU device.",
  software: "The browser supplied a software adapter. This filter needs hardware WebGPU.",
  timeout: "WebGPU stopped responding. Reload the page to try again.",
  loading: "The WebGPU renderer is loading.",
  playback: "The parallel WebGPU scan runs during playback. Stills keep the original dot pattern.",
  settings: "WebGPU can’t run this combination of filters and settings.",
  "webgl-off": "WebGL acceleration is off. This WebGPU comparison needs it enabled.",
  small: "This frame is below the 16,384-pixel minimum for a WebGPU comparison.",
  transparent: "WebGPU needs an opaque input for this filter.",
  detail: "WebGPU needs a frame with more detail to compare results.",
  sampling: "WebGPU needs several frames with the same settings to compare speed.",
  checking: "Comparing WebGPU speed and image quality for these settings.",
  quality: "WebGPU didn’t pass the image quality check for these settings.",
  drift: "The parallel WebGPU scan risks shifting local colors with this palette.",
  speed: "WebGPU didn’t beat the current renderer by the required 5%.",
  failed: "WebGPU couldn’t complete this render.",
  faster: "WebGPU passed the image checks and was faster for these settings.",
};

// A worker can be denied a device even when the page has navigator.gpu.
// Reuse the actual render decision here without requesting a second adapter.
export function webGPUHint(enabled: boolean, steps: StepTime[] | null) {
  if (enabled && steps) {
    for (const { webgpuReason: reason } of steps)
      if (
        reason === "unavailable" ||
        reason === "adapter" ||
        reason === "device" ||
        reason === "timeout"
      )
        return t(reasons[reason]);
  }
  return typeof navigator !== "undefined" && navigator.gpu
    ? t(
        "Use WebGPU when faster. Diffusion dots can shift during playback and in live captures. Turn off for the original scan.",
      )
    : t("WebGPU is unavailable here. This preference applies when supported.");
}

function rendererDetail(step: StepTime, frame?: readonly StepTime[] | null) {
  const { backend, groupSize, webgpuReason } = step;
  if (groupSize)
    return t("{backend} time for {count} filters", {
      backend: backend ?? t("Combined"),
      count: groupSize,
    });
  if (frame && backend === "WebGL2") {
    for (let start = 0; start < frame.length;) {
      const end = timingGroupEnd(frame, start);
      if (frame[end - 1] === step && end > start + 1)
        return t("WebGL 2 time for {value} filters", { value: end - start });
      start = end;
    }
  }
  if (backend === "Fused") return t("Rendered with neighboring filters that share one time.");
  if (backend === "Resident") return t("WebGL keeps this result on the GPU for the next filter.");
  if (backend === "WebGPU" && !webgpuReason)
    return t("WebGPU runs this operation directly on the GPU.");
  // The diagnostic log includes internal flags and shader uniforms.
  if (backend?.startsWith("GL-unavailable"))
    return t("This filter needs WebGL 2, which is unavailable.");
  if (backend?.startsWith("WebGL2 ")) {
    const reduced = /K=(\d+)<-(\d+)/.exec(backend);
    return reduced
      ? t("WebGL 2 · Using {value} of {value2} colors", { value: reduced[1], value2: reduced[2] })
      : t("WebGL 2");
  }
  if (backend?.startsWith("WASM ")) return t("WebAssembly (WASM)");
  if (backend?.startsWith("JS "))
    return backend.includes("_wasmAcceleration off")
      ? t("JavaScript · WASM is off")
      : t("JavaScript");
  return backend;
}

/** The preview needs the elapsed time too. The row and frame profile already show it. */
export function stepTimingTip(
  step: StepTime,
  includeTime = false,
  frame?: readonly StepTime[] | null,
) {
  if (step.cached) return t("Reused a cached result. No separate time was measured.");
  const duration = includeTime && step.backend !== "Fused" ? elapsed(step.ms, 0) : "";
  const detail = rendererDetail(step, frame);
  const label = duration && detail ? `${duration} · ${detail}` : duration || detail;
  const reason = step.webgpuReason && t(reasons[step.webgpuReason]);
  if (label && reason) return `${label}\n${reason}`;
  return label || reason || t("No separate measurement for this step.");
}

const elapsed = (ms: number, digits: number) =>
  `${!digits && ms < 1 ? "<1" : ms.toFixed(digits)} ms`;

/** The parenthesized reason may mention a backend that could not run. */
export function formatStepTime({ ms, backend, cached }: StepTime, digits = 0) {
  if (cached) return t("Cached");
  if (backend === "Fused") return t("Grouped");
  const name = backend?.split(" ", 1)[0];
  if (name === "GL-unavailable") return t("GL unavailable");
  const time = elapsed(ms, digits);
  const tag = name && rendererNames.get(name);
  return tag ? `${time} ${tag}` : time;
}
