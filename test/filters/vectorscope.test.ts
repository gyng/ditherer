// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  bearing,
  readScope,
  scopePoint,
  SCOPE_TARGETS,
} from "../../packages/ditherer-filters/src/utils/vectorscope";

const pixels = (...colors: number[][]) => new Uint8ClampedArray(colors.flat());

describe("vectorscope", () => {
  it("puts greys in the centre and red near the top", () => {
    for (const level of [0, 90, 255]) {
      const { x, y } = scopePoint(level, level, level);
      expect(Math.hypot(x, y)).toBeCloseTo(0, 6);
    }
    const red = scopePoint(255, 0, 0);
    expect(red.y).toBeLessThan(-0.8);
    expect(Math.abs(red.x)).toBeLessThan(0.3);
  });

  it("keeps every full-strength target inside the scope, in broadcast order", () => {
    const targets = SCOPE_TARGETS.map(({ rgb }) => scopePoint(rgb[0], rgb[1], rgb[2]));
    for (const { x, y } of targets) expect(Math.hypot(x, y)).toBeLessThanOrEqual(1);
    const bearings = targets.map(({ x, y }) => (bearing(x, y) + 30) % 360);
    expect(bearings).toEqual(bearings.toSorted((a, b) => a - b));
  });

  it("reads the average colour, and skips see-through pixels", () => {
    const { hue, saturation, luminance } = readScope(pixels([200, 20, 20, 255], [0, 0, 255, 0]));
    const red = scopePoint(200, 20, 20);
    expect(hue).toBeCloseTo(bearing(red.x, red.y), 5);
    expect(saturation).toBeCloseTo(Math.hypot(red.x, red.y), 5);
    expect(luminance).toBeGreaterThan(0.2);
  });

  it("has no hue for a neutral or empty image", () => {
    expect(readScope(pixels([128, 128, 128, 255])).hue).toBeNull();
    expect(readScope(pixels([9, 9, 9, 0]))).toEqual({
      hue: null,
      saturation: 0,
      luminance: 0,
      clipped: 0,
    });
  });
});
