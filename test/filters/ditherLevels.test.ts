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

  it("uses the actual palette bytes at half steps", () => {
    for (const levels of [3, 7, 15, 51, 255]) {
      // The middle palette entry is 127.5 rounded upward, never 127.
      const channel = pickDitherLevel(127 / 255, 0.25, levels, linear) * 255;
      expect(channel).toBe(128);
    }
  });

  it("never adds noise to a channel already in the output palette", () => {
    for (let levels = 2; levels <= 256; levels++) {
      for (let rank = 0; rank < levels; rank++) {
        const ink = Math.round((rank * 255) / (levels - 1)) / 255;
        for (const t of [1 / 4096, 4095 / 4096]) {
          if (pickDitherLevel(ink, t, levels, linear) !== ink)
            throw Error(`Changed ${ink * 255} at ${levels} levels and threshold ${t}`);
        }
      }
    }
  });

  it("mixes the actual rounded inks on each side of the source", () => {
    // Seven levels give 43, 85, 128 and 170 around these samples.
    const light = (v: number) => (linear ? srgbToLinear(v / 255) : v);
    for (const [lo, sample, hi] of [
      [43, 64, 85],
      [85, 100, 128],
      [128, 136, 170],
    ]) {
      const share = (light(sample) - light(lo)) / (light(hi) - light(lo));
      expect(pickDitherLevel(sample / 255, share - 1e-5, 7, linear)).toBe(hi / 255);
      expect(pickDitherLevel(sample / 255, share + 1e-5, 7, linear)).toBe(lo / 255);
    }
  });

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
