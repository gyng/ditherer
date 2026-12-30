// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  cachedStepTimes,
  formatFrameRate,
  formatStepTime,
  stepTimingTip,
  webGPUHint,
} from "../../src/utils/frameTiming";

describe("frame-rate telemetry", () => {
  it("shows a measured rate for a positive frame duration", () => {
    expect(formatFrameRate(20)).toBe("50.0 fps");
  });
  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.MIN_VALUE])(
    "does not invent an infinite rate for untimed or invalid durations (%s)",
    (duration) => {
      expect(formatFrameRate(duration)).toBe("— fps");
    },
  );
});

it.each([
  ["Resident", "<1 ms GL"],
  ["JavaScript (sequential scanlines)", "<1 ms JS"],
  ["GL-unavailable (WebGL2 required)", "GL unavailable"],
])("identifies the renderer for a %s step", (backend, label) => {
  expect(formatStepTime({ name: "Filter", ms: 0.4, backend })).toBe(label);
});

it("explains a missing adapter without exposing shader parameters or implying a speed loss", () => {
  const step = {
    name: "Invert",
    ms: 2,
    backend: "WebGL2 (r=1 g=1 b=1 a=0)",
    webgpuReason: "adapter" as const,
  };
  const tip = stepTimingTip(step);
  expect(tip).toMatch(/WebGL.*\n.*adapter/);
  expect(tip).not.toMatch(/r=1|faster/);
  expect(webGPUHint(true, [step])).toMatch(/adapter/);
  expect(webGPUHint(false, [step])).not.toMatch(/adapter/);
  expect(webGPUHint(true, [{ ...step, webgpuReason: "playback" }])).not.toMatch(/adapter/);
});

it("shows one duration on a preview and keeps the explanation of a shared draw", () => {
  const step = {
    name: "Ordered",
    ms: 4,
    backend: "WebGPU",
    groupSize: 2,
    webgpuReason: "faster" as const,
  };
  expect(stepTimingTip(step, true)).toMatch(/4 ms.*WebGPU.*2 filters\n.*faster/);
  expect(stepTimingTip({ ...step, backend: "Fused", groupSize: undefined }, true)).not.toMatch(
    /ms/,
  );
});

it("keeps the palette limit and missing WebGL warning readable", () => {
  const timing = { name: "Ordered", ms: 2 };
  const tip = stepTimingTip({
    ...timing,
    backend: "WebGL2 (size=8 K=64<-200 (median-cut to shader cap))",
  });
  expect(tip).toMatch(/64 of 200 colors/);
  expect(tip).not.toContain("size=8");
  expect(
    stepTimingTip({ ...timing, backend: "GL-unavailable (WebGL2 required but unavailable)" }),
  ).toMatch(/needs WebGL 2/i);
});

describe("timings for a cached prefix", () => {
  const steps = [
    { id: "a", name: "Flip", backend: "WebGL2", ms: 4 },
    { id: "b", name: "Invert", backend: "WebGPU", ms: 12, groupSize: 2, budgetMs: 0 },
    { id: "c", name: "Invert", backend: "Fused", ms: 0, budgetMs: 12 },
    { id: "d", name: "Grayscale", backend: "Fused", ms: 0 },
    { id: "e", name: "Posterize", backend: "WebGL2", ms: 3 },
  ];
  const prefix = steps.map(({ id, name }) => ({ id, displayName: name }));

  it("distinguishes WebGL's trailing group time from the adjacent WebGPU group", () => {
    const tip = stepTimingTip(steps[4], true, steps);
    expect(tip).toMatch(/3 ms.*WebGL.*2 filters/);
    expect(stepTimingTip(steps[3], true, steps)).not.toContain("ms");
    expect(stepTimingTip(steps[4], false, [...steps.slice(0, 3), steps[4]])).not.toContain(
      "filters",
    );
  });

  it("does not present a split cached step as a draw faster than one millisecond", () => {
    const cached = cachedStepTimes(prefix.slice(0, 4), steps)[3];
    expect(formatStepTime(cached)).toBe("Cached");
    expect(formatStepTime(cached, 1)).toBe("Cached");
    expect(stepTimingTip(cached, true)).toMatch(/cached/i);
    expect(formatStepTime({ ...steps[0], ms: 0 })).toBe("<1 ms GL");
  });

  it("keeps complete groups and individual times, even beside a split WebGL group", () => {
    expect(cachedStepTimes(prefix, steps)).toEqual(steps);
    expect(cachedStepTimes(prefix.slice(0, 4), steps)).toEqual([
      ...steps.slice(0, 3),
      { id: "d", name: "Grayscale", ms: 0, cached: true },
    ]);
  });

  it("does not give a replacement with the same name the old group's time", () => {
    const changed = prefix.slice(0, 3);
    changed[2] = { id: "replacement", displayName: "Invert" };
    expect(cachedStepTimes(changed, steps)).toEqual([
      steps[0],
      { id: "b", name: "Invert", ms: 0, cached: true },
      { id: "replacement", name: "Invert", ms: 0, cached: true },
    ]);
  });
});
