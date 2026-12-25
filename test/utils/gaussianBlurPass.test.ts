// @vitest-environment node
import { describe, expect, it } from "vitest";
import { gaussianPairs } from "../../packages/ditherer-filters/src/utils/gaussianBlurPass";

describe("gaussianPairs", () => {
  it.each([
    [0.5, 2],
    [4, 12],
    [60, 180],
  ])("weighs the texels of sigma %d as reading each of them would", (sigma, radius) => {
    const { center, pairs } = gaussianPairs(sigma, radius);
    const total = center + 2 * pairs.reduce((sum, [, weight]) => sum + weight, 0);
    expect(total).toBeCloseTo(1, 6);

    pairs.forEach(([offset, weight], i) => {
      const near = 2 * i + 1;
      const far = offset - near;
      const expected = (k: number) =>
        k <= radius ? center * Math.exp(-(k * k) / (2 * sigma * sigma)) : 0;
      expect(weight * (1 - far)).toBeCloseTo(expected(near), 6);
      expect(weight * far).toBeCloseTo(expected(near + 1), 6);
    });
  });
});
