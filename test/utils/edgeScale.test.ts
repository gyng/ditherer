// @vitest-environment node
import { expect, it } from "vitest";
import { edgeScale } from "utils/edgeScale";
it("keeps a fine dark line and ignores invisible RGB", () => {
  const a = Uint8ClampedArray.from({ length: 16 * 4 }, (_, i) =>
    i % 4 === 3 || Math.floor(i / 4) % 4 !== 1 ? 255 : 0,
  );
  expect(edgeScale(a, 4, 4, 1, 1)[0]).toBeLessThan(150);
  expect([...edgeScale(Uint8ClampedArray.of(0, 255, 0, 255, 255, 0, 0, 0), 2, 1, 1, 1)]).toEqual([
    0, 255, 0, 128,
  ]);
});
