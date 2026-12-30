// @vitest-environment node
import { expect, it } from "vitest";
import {
  __testing,
  defaults,
  cellTurn,
  cellSettings,
} from "../../packages/ditherer-filters/src/filters/cellularAutomata";

it("seeds only cells strictly brighter than the luminance cutoff", () => {
  for (let threshold = 0; threshold <= 255; threshold++) {
    const row = new Uint8ClampedArray(
      [threshold - 1, threshold, threshold + 1].flatMap((v) => [v, v, v, 255]),
    );
    const grid = new Uint8Array(3);
    __testing.injectSourceState(row, 3, 1, threshold, grid);
    expect([...grid]).toEqual([0, 0, threshold < 255 ? 1 : 0]);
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
