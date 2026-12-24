// @vitest-environment node
import { expect, it } from "vitest";
import { ditherOf, isColored, PATTERNS, type Pattern } from "utils/ditherPattern";

const count = (pattern: Pattern, amount: number) => {
  let colored = 0;
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) if (isColored({ pattern, amount }, x, y)) colored++;
  return colored;
};

it.each(Object.keys(PATTERNS) as Pattern[])(
  "%s colors as many pixels as its shade says",
  (pattern) => {
    expect([0, 0.25, 0.5, 0.75, 1].map((amount) => count(pattern, amount))).toEqual([
      0, 16, 32, 48, 64,
    ]);
  },
);

it("is a checkerboard at half, for Bayer", () => {
  for (let x = 0; x < 8; x++)
    expect(isColored({ pattern: "bayer", amount: 0.5 }, x, 3)).toBe(x % 2 === 1);
});

it("takes nothing for a pattern that is none", () => {
  expect(ditherOf({ pattern: "toString", amount: 1 })).toBeNull();
  expect(ditherOf({ pattern: "dots", amount: Number.NaN })).toBeNull();
  expect(ditherOf({ pattern: "dots", amount: 7 })).toEqual({ pattern: "dots", amount: 1 });
});
