// @vitest-environment node
import { expect, it } from "vitest";
import { mapP3Pixels } from "utils/gamut";

it("compresses out-of-gamut P3 primaries, preserving lightness and alpha", () => {
  const input = Float32Array.of(1, 0, 0, 1, 0, 1, 0, 0.5, 0, 0, 1, 1);
  const output = Uint8ClampedArray.of(255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 255);
  expect(mapP3Pixels(input, output, 1)).toBe(3);
  const linear = (v: number) => (v <= 10 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  for (let i = 0; i < 3; i++) {
    const [r, g, b, a] = output.slice(i * 4, i * 4 + 4);
    const light = 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
    expect(light).toBeCloseTo([0.22897, 0.69174, 0.07929][i], 2);
    expect(a).toBe(i === 1 ? 128 : 255);
  }
});
it("keeps existing in-gamut pixels and fully transparent gaps byte for byte", () => {
  const output = Uint8ClampedArray.of(128, 128, 128, 255, 0, 0, 0, 0, 255, 255, 255, 255);
  const before = output.slice();
  expect(
    mapP3Pixels(
      Uint8ClampedArray.of(128, 128, 128, 255, 255, 0, 0, 0, 255, 255, 255, 255),
      output,
      255,
    ),
  ).toBe(0);
  expect(output).toEqual(before);
});
it("maps P3 red along its OKLCH hue while retaining opacity", () => {
  const out = Uint8ClampedArray.of(255, 0, 0, 130);
  expect(mapP3Pixels([1, 0, 0, 1], out, 1, true)).toBe(1);
  expect(out[0]).toBe(255);
  expect(out[1]).toBeGreaterThan(out[2]);
  expect(out[2]).toBeGreaterThan(0);
  expect(out[3]).toBe(130);
});
