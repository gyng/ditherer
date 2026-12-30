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

it("names a GPU group together and marks the step that can lower its cost", () => {
  const cpu = trackSlowStep(null, steps(70, 1, 1, 2));
  const gpu = trackSlowStep(cpu, [
    { name: "Invert", backend: "WebGPU", groupSize: 2, ms: 38, budgetMs: 0 },
    { name: "Bloom", backend: "Fused", ms: 0, budgetMs: 38 },
    { name: "Curves", backend: "Fused", ms: 0 },
    { name: "Sepia", backend: "WebGL2", ms: 2 },
  ]);
  expect(gpu.culprit).toBe(1);
  const tip = describeSlowSteps(gpu);
  expect(tip).toContain("Invert + Bloom\t38 ms");
  expect(tip).not.toContain("Curves");
});

it("does not blame a filter on a fully cached frame", () => {
  expect(trackSlowStep(null, steps(0, 0, 0)).culprit).toBeNull();
});

it("names a slow WebGL group without taking the end of the previous WebGPU group", () => {
  const track = trackSlowStep(null, [
    { name: "Ordered", backend: "WebGPU", groupSize: 2, ms: 1 },
    { name: "Bloom", backend: "Fused", ms: 0 },
    { name: "Invert", backend: "Fused", ms: 0 },
    { name: "Grayscale", backend: "WebGL2", ms: 29 },
  ]);
  expect(track.culprit).toBe(3);
  expect(describeSlowSteps(track)).toContain("- Invert + Grayscale\t29 ms");
});
