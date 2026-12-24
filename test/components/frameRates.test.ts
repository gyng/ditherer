// @vitest-environment node
import { expect, it } from "vitest";
import { rateFromTimes } from "components/Shell/useFrameRates";

it("reads a video's own frame rate although some frames were skipped", () => {
  const every = Array.from({ length: 24 }, (_, index) => index / 25);
  const skipped = every.filter((_, index) => index % 5 !== 2);
  expect(rateFromTimes(every)).toBeCloseTo(25);
  expect(rateFromTimes(skipped)).toBeCloseTo(25);
  expect(rateFromTimes([0, 0.04])).toBeNull();
});
