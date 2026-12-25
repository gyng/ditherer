// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  pickDitherColor,
  pickDitherLevel,
} from "../../packages/ditherer-filters/src/filters/ditherLevelsContracts";
import {
  linearToSrgb,
  srgbToLinear,
} from "../../packages/ditherer-filters/src/filters/opticalConvolutionContracts";

const STEPS = 512;
const thresholds = Array.from({ length: STEPS }, (_, i) => (i + 0.5) / STEPS);

// The gray (0 to 255) that a dithered area looks like, in the light it is mixed in.
const seen = (pick: (threshold: number) => number, linear: boolean): number => {
  const light = (value: number) => (linear ? srgbToLinear(value) : value);
  const mean = thresholds.reduce((sum, t) => sum + light(pick(t)), 0) / STEPS;
  return (linear ? linearToSrgb(mean) : mean) * 255;
};

describe.each([true, false])("dithering keeps the tone (linear light: %s)", (linear) => {
  const grays = [16, 64, 128, 200, 235];

  it.each([2, 3, 4, 8])("with %i levels", (levels) => {
    for (const gray of grays)
      expect(
        Math.abs(seen((t) => pickDitherLevel(gray / 255, t, levels, linear), linear) - gray),
      ).toBeLessThan(2);
  });

  it("with colors that are spaced unevenly", () => {
    const colors = [0, 40, 180, 255].map((v) => [v, v, v]);
    for (const gray of grays) {
      const value = gray / 255;
      const pick = (t: number) =>
        pickDitherColor([value, value, value], t, colors, linear)[0] / 255;
      expect(Math.abs(seen(pick, linear) - gray)).toBeLessThan(2);
    }
  });
});
