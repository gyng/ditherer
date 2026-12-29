// @vitest-environment node
import { expect, it } from "vitest";
import { loopBlend, reverseFrames } from "components/SaveAs/export/loop";
it("fades only the tail and reaches the opening frame at the cut", () => {
  expect(loopBlend(0, 40, 1000, 20)).toBe(0);
  expect(loopBlend(850, 50, 1000, 20)).toBeCloseTo(0.5);
  expect(loopBlend(970, 40, 1000, 20)).toBe(1);
});
it("returns through interior frames with their own timing", () => {
  const frames = [10, 30, 20, 10].map((durationUs, i) => ({ durationUs, canvas: i }));
  expect([...reverseFrames(frames, 70)]).toEqual([
    { canvas: 2, durationUs: 20, timestampUs: 70 },
    { canvas: 1, durationUs: 30, timestampUs: 90 },
  ]);
});
