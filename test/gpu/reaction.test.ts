// @vitest-environment node
import { expect, it } from "vitest";
import {
  sameField,
  simulationFrames,
} from "../../packages/ditherer-filters/src/utils/simulationFrames";
import { reactionFrame } from "../../packages/ditherer-filters/src/filters/reactionState";

it("replays both Gray-Scott species without advancing the reseed counter", () => {
  const frame = (n: number, trial = false, width = 2) =>
    reactionFrame(
      { _chainIndex: 0, _frameIndex: n, _isAnimating: true },
      width,
      1,
      2,
      () => null,
      trial,
    );
  const a = Float32Array.of(1, 0, 1, 0).buffer;
  const b = Float32Array.of(1, 0.05, 0.65, 0.2).buffer;
  const c = Float32Array.of(1, 0.06, 0.62, 0.18).buffer;
  frame(0).commit(a);
  expect(frame(1).previous).toBe(a);
  frame(1).commit(b);
  const replay = frame(1, true);
  expect(replay.previous).toBe(a);
  expect(replay.expected).toBe(b);
  replay.commit(c);
  frame(0, true, 5).commit(a);
  expect(frame(2).previous).toBe(b);
  frame(2).commit(c);
  expect(frame(3).previous).toBeUndefined();
  expect(frame(3, false, 3).previous).toBeUndefined();
  expect(frame(0).previous).toBeUndefined();
  frame(3).commit(a);
  expect(frame(3, true).previous).toBeUndefined();
  expect(frame(4).previous).toBe(a);
});

it("rejects even one divergent bit in either concentration plane", () => {
  const a = Float32Array.of(0.04, 0.06, 0.62, 0.18).buffer;
  expect(sameField(a, a.slice(0))).toBe(true);
  expect(sameField(a, a.slice(0, 8))).toBe(false);
  for (let i = 0; i < 4; i++) {
    const b = a.slice(0);
    new Uint32Array(b)[i] ^= 1;
    expect(sameField(a, b)).toBe(false);
  }
});

it("does not carry a simulated field into a replacement step or its trials", () => {
  const advance = simulationFrames<object>(() => {});
  const frame = (id: string, n: number, trial = false) =>
    advance(
      { _chainIndex: 8, _chainEntryId: id, _frameIndex: n, _isAnimating: true },
      1,
      1,
      0,
      () => null,
      trial,
    );
  const original = new ArrayBuffer(8);
  frame("first", 1).commit(original);
  expect(frame("second", 1, true).expected).toBeUndefined();
  expect(frame("second", 2).previous).toBeUndefined();
  expect(frame("first", 2).previous).toBe(original);
});

it("keeps the last still signature when moving frames resize a GL field", () => {
  const opts = (_frameIndex: number, _isAnimating: boolean) => ({
    _chainIndex: 42,
    _frameIndex,
    _isAnimating,
  });
  const first = Uint8ClampedArray.of(1, 1, 1, 255);
  const next = new Uint8ClampedArray(8).fill(255);
  const advance = simulationFrames<object>(() => {});
  advance(opts(1, false), 1, 1, 0, () => first).commit({});
  advance(
    opts(2, true),
    2,
    1,
    0,
    () => null,
    false,
    () => false,
  ).commit(new ArrayBuffer(16));
  expect(advance(opts(3, false), 2, 1, 0, () => next).previous).toBeUndefined();
});
