// @vitest-environment node
import { expect, it } from "vitest";
import { extractPalette, EXTRACT_ALGORITHMS, TOP } from "@src/ui/controls/paletteHelpers";
const canvas = (pixels: number[][]) =>
  ({
    width: pixels.length,
    height: 1,
    getContext: () => ({ getImageData: () => ({ data: new Uint8ClampedArray(pixels.flat()) }) }),
  }) as unknown as HTMLCanvasElement;
const ramp = Array.from({ length: 12 }, (_, i) => [i * 21, i * 21, i * 21, 255]);
const clear = [45, 60, 15, 0],
  red = [255, 0, 0, 255],
  blue = [0, 0, 255, 255];
it.each(EXTRACT_ALGORITHMS)(
  "respects the requested count and visible source colors in $name",
  ({ value }) => {
    for (const count of [1, 3, 5])
      expect(extractPalette(canvas(ramp), value, count)).toHaveLength(count);
    expect(extractPalette(canvas([clear]), value, 5)).toBeNull();
    expect(extractPalette(canvas([clear, red, red, blue]), value, 5)?.sort()).toEqual([blue, red]);
  },
);
it("ranks frequent visible colors first", () => {
  expect(extractPalette(canvas([clear, clear, clear, blue, red, red]), TOP, 1)).toEqual([red]);
});
it("keeps a rare accent over a near duplicate in Distinct colors", () => {
  const near = [254, 1, 0, 255];
  expect(extractPalette(canvas([red, red, red, near, near, blue]), "DISTINCT", 2)).toEqual([
    red,
    blue,
  ]);
});
it("reads a swatch sheet in image order, skipping repeats and transparent gaps", () => {
  const gold = [211, 164, 14, 255];
  expect(extractPalette(canvas([gold, clear, red, gold, red, blue, blue]), "ORDER", 2)).toEqual([
    gold,
    red,
  ]);
});
it("returns only original swatches even when a photo needs a bounded histogram", () => {
  const pixels = Array.from({ length: 65537 }, (_, i) => [i >> 16, (i >> 8) & 255, i & 255, 255]);
  const colors = extractPalette(canvas(pixels), "DISTINCT", 5)!;
  expect(colors).toHaveLength(5);
  for (const [r, g, b, a] of colors) expect(pixels[(r << 16) | (g << 8) | b]).toEqual([r, g, b, a]);
});
it("fills the middle of a gradient despite large flat endpoints", () => {
  const pixels = [...Array(200).fill(ramp[0]), ...ramp, ...Array(200).fill(ramp[11])];
  const colors = extractPalette(canvas(pixels), "GRADIENT", 3)!;
  expect(colors.some(([r]) => r > 75 && r < 160)).toBe(true);
  expect(colors).toContainEqual(ramp[0]);
  expect(colors).toContainEqual(ramp[11]);
});
