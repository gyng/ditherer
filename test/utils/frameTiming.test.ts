// @vitest-environment node
import { describe, expect, it } from "vitest";
import { cachedStepTimes, formatFrameRate, formatStepTime } from "../../src/utils/frameTiming";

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

describe("timings for a cached prefix", () => {
  const steps = [
    { id: "a", name: "Flip", backend: "WebGL2", ms: 4 },
    { id: "b", name: "Invert", backend: "WebGPU", ms: 12, groupSize: 2, budgetMs: 0 },
    { id: "c", name: "Invert", backend: "Fused", ms: 0, budgetMs: 12 },
    { id: "d", name: "Grayscale", backend: "Fused", ms: 0 },
    { id: "e", name: "Posterize", backend: "WebGL2", ms: 3 },
  ];
  const prefix = steps.map(({ id, name }) => ({ id, displayName: name }));

  it("keeps complete groups and individual times, even beside a split WebGL group", () => {
    expect(cachedStepTimes(prefix, steps)).toEqual(steps);
    expect(cachedStepTimes(prefix.slice(0, 4), steps)).toEqual([
      ...steps.slice(0, 3),
      { id: "d", name: "Grayscale", ms: 0 },
    ]);
  });

  it("does not give a replacement with the same name the old group's time", () => {
    const changed = prefix.slice(0, 3);
    changed[2] = { id: "replacement", displayName: "Invert" };
    expect(cachedStepTimes(changed, steps)).toEqual([
      steps[0],
      { id: "b", name: "Invert", ms: 0 },
      { id: "replacement", name: "Invert", ms: 0 },
    ]);
  });
});
