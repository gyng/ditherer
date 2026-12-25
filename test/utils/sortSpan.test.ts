// @vitest-environment node
import { describe, expect, it } from "vitest";
import { sortSpan } from "../../packages/ditherer-filters/src/utils/sortSpan";

const random = (seed: number) => () => {
  seed = (Math.imul(seed, 1103515245) + 12345) | 0;
  return (seed >>> 8) / 0x1000000;
};

describe("sortSpan", () => {
  const next = random(5);
  // Long and short spans take different ways through it, and so do keys that crowd together.
  const spread: Record<string, () => number> = {
    even: () => next() * 200 - 100,
    whole: () => Math.floor(next() * 12),
    crowded: () => (next() < 0.01 ? 1e9 : next() * 1e-3),
    same: () => 7,
  };

  it.each([2, 31, 33, 200, 700, 5000])("sorts %i items like a stable sort", (size) => {
    for (const [name, value] of Object.entries(spread)) {
      const keys = [value, spread.whole].map((from) => Float64Array.from({ length: size }, from));
      const expected = Array.from(keys[0], (_, i) => i).sort(
        (a, b) => keys[0][a] - keys[0][b] || keys[1][a] - keys[1][b],
      );
      const order = Uint32Array.from(keys[0], (_, i) => i);
      sortSpan(order, 0, size, keys);
      expect(Array.from(order), name).toEqual(expected);
    }
  });

  it("leaves items outside of the span alone", () => {
    const order = Uint32Array.from([4, 3, 2, 1, 0]);
    sortSpan(order, 1, 4, [Float64Array.from([0, 1, 2, 3, 4])]);
    expect(Array.from(order)).toEqual([4, 1, 2, 3, 0]);
  });
});
