// @vitest-environment node
import { expect, it } from "vitest";
import { vary, compareValues } from "utils/variations";
const knobs = [
  { key: "a", value: 5, range: [0, 10], step: 1 },
  { key: "b", value: 0, range: [-1, 1], step: 0.25 },
];
it("reproduces variations, respects locks and stays on the parameter grid", () => {
  const changes = vary(knobs, 8, 70, new Set(["a"]));
  expect(changes).toEqual(vary(knobs, 8, 70, new Set(["a"])));
  expect(changes.some((c) => c.b !== 0)).toBe(true);
  for (const c of changes) {
    expect(c.a).toBeUndefined();
    expect((c.b * 4) % 1 === 0).toBe(true);
    expect(Math.abs(c.b)).toBeLessThanOrEqual(1);
  }
});
it("compares distinct steps including both endpoints", () => {
  expect(compareValues({ ...knobs[0], range: [2, 4] })).toEqual([2, 3, 4]);
});
