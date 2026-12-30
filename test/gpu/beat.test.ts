// @vitest-environment node
import { expect, it } from "vitest";
import { beatTurn } from "../../packages/ditherer-filters/src/filters/kinetic";
import { timedOptions } from "../../packages/ditherer-filters/src/gpu/uniformTiming";

it("keeps the completed beat when a renderer comparison or seek is discarded", () => {
  const turn = (frame: number, time: number, trial = false, width = 1) =>
    beatTurn(
      width,
      1,
      {
        _chainIndex: 25,
        _frameIndex: frame,
        _beats: time,
        pattern: "reverse",
      },
      frame > 0,
      trial,
    );
  const sample = (n: number) =>
    ({ width: 1, height: 1, data: Uint8ClampedArray.of(n, 0, 0, 255) }) as ImageData;
  turn(0, 0).commit(sample(10));
  turn(1, 0.5).commit(sample(20));
  turn(0, 0, true, 4).commit(sample(80));
  const frame = turn(2, 1);
  expect(frame.prior?.data[0]).toBe(20);
  frame.commit(sample(30));
  const comparison = turn(2, 1, true);
  expect(comparison.prior?.data[0]).toBe(20);
  comparison.commit(sample(90));
  expect(turn(3, 1.7).prior?.data[0]).toBe(10);
  expect(turn(3, 2).prior?.data[0]).toBe(30);
  expect(turn(3, 4).prior).toBeUndefined();
  expect(turn(3, 1.3, false, 2).prior).toBeUndefined();
});

it("keeps Live's changing beat clock out of renderer cost keys while respecting pattern changes", () => {
  const key = (beats: number, pattern = "reverse") =>
    timedOptions(
      {
        id: "test",
        displayName: "Beat Slicer",
        filterName: "Beat Slicer",
        options: { _beats: beats, pattern, divisions: 2 },
      },
      false,
    );
  expect(key(3.25)).toEqual(key(6.5));
  expect(key(3.25)).not.toEqual(key(3.25, "shuffle"));
});
