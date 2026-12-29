// @vitest-environment node
import { expect, it, vi } from "vitest";
import { beatSlicer, fallingSand } from "filters/kinetic";
import type { FilterCanvas } from "filters/types";
vi.mock("utils", async (original) => ({
  ...(await original<typeof import("utils")>()),
  cloneCanvas: (canvas: FilterCanvas) => canvas,
}));
function pixels(...values: number[]) {
  let data = Uint8ClampedArray.from(values.flatMap((v) => [v, v, v, 255]));
  const ctx = {
    getImageData: () => ({ data: data.slice() }),
    putImageData: (frame: ImageData) => {
      data = frame.data;
    },
  };
  return {
    canvas: { width: 1, height: values.length, getContext: () => ctx } as unknown as FilterCanvas,
    read: () => [...data.filter((_, i) => i % 4 === 0)],
  };
}
it("a moving grain advances one cell per step without erasing other pixels", () => {
  const p = pixels(255, 0, 0);
  fallingSand.func(p.canvas, { steps: 1, threshold: 120 });
  expect(p.read()).toEqual([0, 255, 0]);
});
it("reverses the completed beat even when read slots have been overwritten or skipped", () => {
  const values = [10, 20, 30, 40, 50, 60, 70, 80].map((value, i) => {
    const p = pixels(value);
    beatSlicer.func(p.canvas, {
      _frameIndex: i,
      _prevInput: i ? new Uint8ClampedArray(4) : null,
      _beats: i / 4,
      pattern: "reverse",
    });
    return p.read()[0];
  });
  expect(values).toEqual([10, 20, 30, 40, 40, 30, 20, 10]);
});
