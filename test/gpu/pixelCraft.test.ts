// @vitest-environment node
import { expect, it } from "vitest";
import { framePalette, optimize, reduceColors } from "filters/pixelCraft";
import { pixelCraft } from "../../packages/ditherer-filters/src/gpu/pixelCraft";

const cluster = "Cluster Quantize";
const optimizer = "Palette Optimizer";

it("retains first-appearance order at ties and commits the left and upper neighbors", () => {
  const a = Int32Array.of(0, 0xff0000, 0x7f0000, 0xff0000, 0x7f0000, 0);
  reduceColors(a, 3, 3, 2, 48);
  expect([...a]).toEqual([0, 0xff0000, 0xff0000, 0xff0000, 0xff0000, 0]);
});

it("lets locked inks exceed the requested palette size and still compete by cost", () => {
  const a = Int32Array.of(0x010000, 0, 0x010000, 0xff0000, 0xffffff);
  optimize(a, 5, { locked: "000000 ff0000", colors: 2, savings: 100, costs: "000000=8" });
  expect([...a]).toEqual([0xff0000, 0, 0xff0000, 0xff0000, 0xffffff]);
});

it("keeps rare early colors exact and merges later colors into the mean of their cell", () => {
  const keys = Array.from({ length: 4097 }, (_, i) => i);
  const pixels = Uint8Array.from(
    [
      ...keys,
      ...Array(50).fill(0x0fff),
      ...Array(35).fill(0x010101),
      ...Array(20).fill(0xfafefe),
      ...Array(18).fill(0x615b65),
      ...Array(17).fill(0x605960),
    ].flatMap((c) => [c >> 16, (c >> 8) & 255, c & 255, 255]),
  );
  expect(framePalette(pixels, 5, [])).toEqual([0x000fff, 0xfafefe, 0x615a63, 0x010101, 0x000082]);
});

it("counts a locked color that first appears after the exact histogram is full", () => {
  const colors = [...Array.from({ length: 4200 }, (_, i) => i * 3989), 0xfb1103, 0xfb1103];
  const pixels = Uint8Array.from(colors.flatMap((c) => [c >> 16, (c >> 8) & 255, c & 255, 255]));
  const palette = framePalette(pixels, 4, [0xffffff, 0xfb1103]);
  expect(palette).toHaveLength(4);
  expect(palette[0]).toBe(0xfb1103);
  const a = Int32Array.from(colors);
  optimize(a, 58, { locked: "fb1103", colors: 4 });
  expect(new Set(a)).toEqual(new Set(palette));
});

it.each([
  [cluster, { scope: "tiles" }],
  [cluster, { perceptual: true }],
  [optimizer, { mode: "cleanup" }],
  [optimizer, { minimum: 2 }],
  [optimizer, { budget: 94 }],
  [optimizer, { perceptual: true }],
  [optimizer, { stability: 1 }],
  [optimizer, { stability: 0.1 }],
  [optimizer, { savings: 1, costs: "ff0000=0.1" }],
  [optimizer, { mode: "economy", colors: 4 }],
] as const)(
  "keeps %s settings that need a different matching or cleanup pass on the reference path",
  (name, o) => {
    expect(pixelCraft(name, o, 160, 90)).toBeNull();
  },
);

it.each([cluster, optimizer])("supports %s by default and normalizes keyframed choices", (name) => {
  expect(pixelCraft(name, {}, 640, 360)).not.toBeNull();
  const image = Uint8Array.from({ length: 80 }, (_, i) => (i % 4 === 3 ? 255 : i * 3));
  const resolve = (colors: number) => {
    const pass = pixelCraft(name, { colors }, 5, 4)?.[0];
    return pass?.inputArgs?.(image.buffer, 5, 4, pass.args);
  };
  expect(resolve(4.6)).toEqual(resolve(5));
  expect(resolve(4.6)).not.toEqual(resolve(4));
});

it("bounds the diagonal sweep without excluding independent pixels at high resolution", () => {
  expect(pixelCraft(cluster, {}, 1920, 1080)).not.toBeNull();
  expect(pixelCraft(cluster, {}, 3840, 2160)).toBeNull();
  expect(pixelCraft(cluster, {}, 8192, 1)).toBeNull();
  expect(pixelCraft(cluster, { cohesion: 0 }, 3840, 2160)).not.toBeNull();
});

it("allows one Wplace match only when no later color reduction can change it", () => {
  expect(pixelCraft(optimizer, { mode: "free" }, 320, 180)).not.toBeNull();
  expect(pixelCraft(optimizer, { mode: "free", colors: 4 }, 320, 180)).toBeNull();
  expect(
    pixelCraft(optimizer, { mode: "economy", colors: 64, savings: 0 }, 320, 180),
  ).not.toBeNull();
  expect(pixelCraft(optimizer, { mode: "economy", colors: 64 }, 320, 180)).toBeNull();
});
