// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  maskAt,
  maskPixels,
  validMix,
  type FilterMask,
} from "../../packages/ditherer-filters/src/utils/mix";

describe("validMix", () => {
  it("keeps only what changes something and can be read", () => {
    expect(validMix({ strength: 1 })).toBeNull();
    expect(validMix({ strength: 0 })).toEqual({ strength: 0 });
    expect(validMix({ strength: 7, mask: { by: "edges" } })).toBeNull();
    expect(validMix("half")).toBeNull();
    expect(
      validMix({ strength: "?", mask: { by: "color", at: -1, soft: 9, color: [300, "x"] } }),
    ).toEqual({ strength: 1, mask: { by: "color", at: 0, soft: 1, color: [255, 0, 0] } });
  });
});

describe("maskAt", () => {
  const dark: FilterMask = { by: "dark", at: 0.5, soft: 0.2 };
  it("fades out past its end", () => {
    const at = (level: number) => maskAt(dark, level * 255, level * 255, level * 255);
    expect([at(0), at(0.5), at(1)]).toEqual([1, 1, 0]);
    expect(at(0.6)).toBeCloseTo(0.5);
  });

  it("finds one color, or all but it", () => {
    const red: FilterMask = { by: "color", at: 0.1, soft: 0, color: [255, 0, 0] };
    expect([maskAt(red, 250, 5, 5), maskAt(red, 0, 0, 255)]).toEqual([1, 0]);
    expect(maskAt({ ...red, invert: true }, 250, 5, 5)).toBe(0);
  });
});

it("mixes only the masked part, without the color of what is transparent", () => {
  const before = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 0]);
  const after = new Uint8ClampedArray([200, 100, 0, 255, 200, 100, 0, 255, 200, 100, 0, 255]);
  maskPixels(before, after, 0.5, { by: "dark", at: 0.3, soft: 0 });
  expect([...after]).toEqual([100, 50, 0, 255, 255, 255, 255, 255, 200, 100, 0, 128]);
});

it("mixes in linear light before rounding and keeps transparent pixels from tinting the result", () => {
  const before = Uint8ClampedArray.of(0, 0, 0, 255, 255, 0, 0, 0, 0, 0, 0, 255);
  const after = Uint8ClampedArray.of(255, 255, 255, 255, 0, 255, 0, 255, 255, 255, 255, 128);
  maskPixels(before, after, 0.5, undefined, true);
  expect([...after]).toEqual([188, 188, 188, 255, 0, 255, 0, 128, 156, 156, 156, 192]);
});
it("keeps linear light at a fully visible keyframe without changing older mixes", () => {
  expect(validMix({ strength: 1, linearLight: true })).toEqual({ strength: 1, linearLight: true });
  expect(validMix({ strength: 1, linearLight: "yes" })).toBeNull();
});
