// @vitest-environment node
import { describe, expect, it } from "vitest";
import { formatFrameRate, formatStepTime } from "../../src/utils/frameTiming";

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
