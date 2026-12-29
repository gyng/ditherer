// @vitest-environment node
import { expect, it } from "vitest";
import { clean, reduceColors, optimize } from "filters/pixelCraft";
const red = 0xff0000,
  blue = 255,
  white = 0xffffff;
it("removes singletons without joining rows or crossing transparent space", () => {
  const a = Int32Array.of(red, red, blue, blue, red, -1);
  clean(a, 3, 2);
  expect([...a]).toEqual([red, red, red, red, red, -1]);
});
it("keeps each partial tile inside its own palette", () => {
  const a = Int32Array.of(red, blue, white, red, red, -1);
  reduceColors(a, 3, 2, 1, 0);
  expect([...a]).toEqual([red, red, white, red, red, -1]);
});
it("respects placement budget and locked ink", () => {
  const a = Int32Array.of(red, blue, blue, white, -1);
  optimize(a, 5, { budget: 25, locked: "ff0000" });
  expect([...a]).toEqual([red, white, white, white, -1]);
});
it("does not replace a locked color during cleanup", () => {
  const a = Int32Array.of(red, blue, blue);
  optimize(a, 3, { minimum: 2, locked: "#ff0000" });
  expect(a[0]).toBe(red);
});
it("can favor a cheaper custom ink absent from the input", () => {
  const a = Int32Array.of(red, red);
  optimize(a, 2, { mode: "custom", inks: "ff0000 f80000", costs: "ff0000=5", savings: 50 });
  expect([...a]).toEqual([0xf80000, 0xf80000]);
});
it("only original locked placements are exempt from the budget", () => {
  const a = Int32Array.of(red, red - 65536, white, white);
  optimize(a, 4, { locked: "ff0000", colors: 2, budget: 25 });
  expect([...a]).toEqual([red, white, white, white]);
});
it("does not borrow nearby colors across tile boundaries with cohesion enabled", () => {
  const a = Int32Array.of(red, red, red - 65536, red - 65536);
  reduceColors(a, 4, 2, 1, 100);
  expect([...a]).toEqual([red, red, red - 65536, red - 65536]);
});
it("can clean islands without quantizing the rest of the image", () => {
  const a = Int32Array.of(red, red, blue, red, red, white, white);
  optimize(a, 7, { mode: "cleanup", colors: 2, budget: 0 });
  expect([...a]).toEqual([red, red, red, red, red, white, white]);
});
it("holds nearby animation colors but follows scene cuts and fixed targets", () => {
  const o = {
    mode: "image",
    stability: 10,
    _prevOutput: Uint8ClampedArray.of(254, 2, 1, 255, 0, 0, 0, 0),
  };
  const a = Int32Array.of(red, blue);
  optimize(a, 2, o);
  expect([...a]).toEqual([0xfe0201, blue]);
  optimize(a, 2, { ...o, mode: "custom", inks: "ff0000 0000ff" });
  expect([...a]).toEqual([red, blue]);
});
it("matches middle grey to white by perceptual lightness", () => {
  const a = Int32Array.of(0x707070);
  optimize(a, 1, { mode: "custom", inks: "000000 ffffff", perceptual: true });
  expect(a[0]).toBe(white);
});
