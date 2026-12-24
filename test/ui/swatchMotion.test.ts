// @vitest-environment node
import { expect, it } from "vitest";
import { cameFrom } from "@src/ui/controls/useSwatchMotion";

const color = (value: number) => [value, value, value, 255] as [number, number, number, number];
const palette = [1, 2, 2, 3].map(color);

it("finds where the colors that are left came from", () => {
  expect(cameFrom(palette, [2, 2, 3].map(color))).toEqual([1, 2, 3]);
  expect(cameFrom(palette, [1, 2, 2].map(color))).toEqual([0, 1, 2]);
  expect(cameFrom(palette, [1, 3].map(color))).toEqual([0, 3]);
});

it("does not take a different palette for a removal", () => {
  expect(cameFrom(palette, [1, 5, 3].map(color))).toBeNull();
  expect(cameFrom(palette, palette)).toBeNull();
});
