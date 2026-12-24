// @vitest-environment node
import { expect, it } from "vitest";
import { describeSlowSteps, trackSlowStep } from "components/Shell/useSlowStep";

const steps = (...times: number[]) => times.map((ms, index) => ({ name: `f${index}`, ms }));

it("blames the slowest step, and keeps to it when another is briefly slower", () => {
  let track = trackSlowStep(null, steps(5, 40, 35));
  expect(track.culprit).toBe(1);
  track = trackSlowStep(track, steps(5, 38, 60));
  expect(track.culprit).toBe(1);
  for (let i = 0; i < 60; i += 1) track = trackSlowStep(track, steps(5, 10, 60));
  expect(track.culprit).toBe(2);
});

it("blames nothing when the time is spread evenly", () => {
  expect(trackSlowStep(null, steps(12, 12, 12, 12)).culprit).toBeNull();
});

it("names the slowest first, and leaves out what hardly counts", () => {
  expect(describeSlowSteps(trackSlowStep(null, steps(30, 1, 62)))).toBe(
    "Video is not smooth. Slowest filters, per frame:\n- f2\t62 ms\n- f0\t30 ms",
  );
});
