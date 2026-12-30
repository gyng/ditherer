// @vitest-environment node
import { expect, it } from "vitest";
import {
  defaults,
  cellTurn,
  cellSettings,
} from "../../packages/ditherer-filters/src/filters/cellularAutomata";
import { brighterTies } from "../../packages/ditherer-filters/src/gpu/cellular";

it("preserves the reference result when a cell lands exactly at the luminance cutoff", () => {
  for (const threshold of [1, 71, 128, 204, 254]) {
    const brighter = new Set(brighterTies(threshold));
    for (let r = 0; r < 256; r++) {
      for (let g = 0; g < 256; g++) {
        const b = (threshold * 10000 - 2126 * r - 7152 * g) / 722;
        if (!Number.isInteger(b) || b < 0 || b > 255) continue;
        expect(brighter.has(r + 256 * g + 65536 * b)).toBe(
          0.2126 * r + 0.7152 * g + 0.0722 * b > threshold,
        );
      }
    }
  }
});
it("seeds new entries from their own picture when they occupy a previously used slot", () => {
  const cells = cellSettings(defaults);
  const step = (id: string, n: number, trial = false) =>
    cellTurn(
      { _chainIndex: 17, _chainEntryId: id, _frameIndex: n, _isAnimating: true },
      cells,
      8,
      8,
      () => null,
      trial,
    );
  const grid = Uint8Array.of(1, 0, 0, 1);
  step("first", 1).commit(grid);
  step("first", 2).commit(Uint8Array.of(0, 1, 1, 0));
  expect(step("second", 2, true).previous).toBeUndefined();
  expect(step("second", 3).inject).toBe(true);
  expect(step("first", 2, true).previous).toBe(grid);
});

it("compares a generation from the same input and ignores abandoned trials", () => {
  const cells = cellSettings({ ...defaults, freshInjectionEvery: 3 });
  const next = (index: number, trial = false, w = 12, config = cells) =>
    cellTurn(
      { _chainIndex: 14, _frameIndex: index, _isAnimating: true },
      config,
      w,
      12,
      () => null,
      trial,
    );
  const a = Uint8Array.of(1, 0, 0, 1, 0, 0, 1, 0, 0),
    b = Uint32Array.of(0, 1, 0, 0, 1, 0, 0, 1, 0);
  expect(next(0).inject).toBe(true);
  next(0).commit(a);
  expect(next(1).previous).toEqual(a);
  next(1).commit(b);
  const trial = next(1, true);
  expect(trial.previous).toEqual(a);
  trial.commit(a);
  next(0, true, 24).commit(a);
  expect(next(2).previous).toEqual(b);
  expect(next(2).inject).toBe(false);
  expect(next(3).inject).toBe(true);
  expect(next(1).previous).toBeUndefined();
  expect(next(2, false, 24).previous).toBeUndefined();
  expect(next(2, false, 12, { ...cells, threshold: 150 }).previous).toBeUndefined();
});
