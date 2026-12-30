// @vitest-environment node
import { expect, it, vi } from "vitest";
import quantize from "filters/quantize";
import user from "palettes/user";

vi.mock("utils", async (load) => ({
  ...(await load<typeof import("utils")>()),
  cloneCanvas: (input: HTMLCanvasElement) => input,
}));

function linearMatch(algorithm: string, colors: number[][], pixels: number[][]) {
  let output: Uint8ClampedArray | undefined;
  const canvas = {
    width: pixels.length,
    height: 1,
    getContext: () => ({
      getImageData: () => ({ data: new Uint8ClampedArray(pixels.flat()) }),
      putImageData: (image: ImageData) => {
        output = image.data;
      },
    }),
  } as unknown as HTMLCanvasElement;
  quantize.func(canvas, {
    palette: { ...user, options: { colors, colorDistanceAlgorithm: algorithm } },
    _linearize: true,
  } as Parameters<typeof quantize.func>[1]);
  return Array.from(output ?? []);
}

const distant = Array.from({ length: 255 }, (_, i) => [255, i >> 4, i % 16, 255]);

it.each(["RGB", "RGB_APPROX"])(
  "keeps the first equal-distance %s ink and the source alpha",
  (algorithm) => {
    // Blue bytes 0 and 2 are equidistant from 1 in the straight part of
    // the sRGB transfer function. Both candidates have the same green.
    const source = [
      [100, 4, 1, 17],
      [100, 4, 1, 249],
    ];
    for (const first of [0, 2]) {
      const colors = [...distant, [100, 3, first, 255], [100, 3, 2 - first, 255]];
      expect(linearMatch(algorithm, colors, source)).toEqual([
        100,
        3,
        first,
        17,
        100,
        3,
        first,
        249,
      ]);
    }
  },
);

it("keeps palette order when the closest inks straddle the source green", () => {
  const a = [151, 149, 150, 255],
    b = [149, 151, 150, 255];
  for (const pair of [
    [a, b],
    [b, a],
  ])
    expect(linearMatch("RGB", [...pair, ...distant], [[150, 150, 150, 255]])).toEqual(pair[0]);
});

it.each(["RGB", "RGB_APPROX"])(
  "agrees with exhaustive linear %s distance above 256 swatches",
  (algorithm) => {
    let seed = 782;
    const byte = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 24;
    const colors = Array.from({ length: 513 }, () => [byte(), byte(), byte(), 255]);
    const pixels = Array.from({ length: 256 }, (_, g) => [byte(), g, byte(), byte()]);
    const light = (v: number) => (v < 11 ? v / 12.92 : 255 * ((v / 255 + 0.055) / 1.055) ** 2.4);
    const places = colors.map((c) => c.map(light));
    const expected = pixels.flatMap((pixel) => {
      const [r, g, b] = pixel.map(light);
      const distances = places.map(([x, y, z]) => {
        const red = (r + x) / 2;
        return algorithm === "RGB"
          ? (r - x) ** 2 + (g - y) ** 2 + (b - z) ** 2
          : (2 + red / 256) * (r - x) ** 2 +
              4 * (g - y) ** 2 +
              (2 + (255 - red) / 256) * (b - z) ** 2;
      });
      const ink = colors[distances.indexOf(Math.min(...distances))];
      return [...ink.slice(0, 3), pixel[3]];
    });
    expect(linearMatch(algorithm, colors, pixels)).toEqual(expected);
  },
);
