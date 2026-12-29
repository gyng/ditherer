// @vitest-environment node
import { expect, it } from "vitest";
import { matchReference } from "utils/reference";
it("matches channel distributions independently and ignores transparent gaps", () => {
  const source = Uint8ClampedArray.of(40, 40, 40, 255, 0, 0, 0, 0);
  const reference = Uint8ClampedArray.of(170, 60, 30, 255);
  const curves = JSON.parse(matchReference(source, reference));
  expect(curves.map((c: number[]) => c[5])).toEqual([170, 60, 30]);
  expect(() => matchReference(new Uint8ClampedArray(4), reference)).toThrow();
});
