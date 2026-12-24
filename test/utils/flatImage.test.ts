// @vitest-environment node
import { describe, expect, it } from "vitest";
import { isFlat } from "utils/flatImage";

const pixels = (colour: (index: number) => number[]) =>
  Array.from({ length: 64 }, (_, index) => colour(index)).flat();

describe("isFlat", () => {
  it("finds black, white, transparent and nearly even pictures blank", () => {
    expect(isFlat(pixels(() => [0, 0, 0, 255]))).toBe(true);
    expect(isFlat(pixels(() => [255, 255, 255, 255]))).toBe(true);
    expect(isFlat(pixels((i) => [i * 4, 0, 0, 0]))).toBe(true);
    expect(isFlat(pixels((i) => [120 + (i % 4), 120, 120, 255]))).toBe(true);
  });

  it("keeps a picture that varies in one colour only", () => {
    expect(isFlat(pixels((i) => [100, 100, i * 4, 255]))).toBe(false);
  });
});
