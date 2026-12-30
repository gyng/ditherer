// @vitest-environment node
import { expect, it, vi } from "vitest";
import { preparePanes } from "filters/stainedGlass";
import type { FilterCanvas } from "filters/types";

const pixelData = vi.hoisted(() => vi.fn<() => Uint8ClampedArray>());
vi.mock("utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("utils")>()),
  takePooledCanvas: () => ({
    getContext: () => ({
      clearRect() {},
      drawImage() {},
      getImageData: () => ({ data: pixelData() }),
    }),
  }),
  releasePooledCanvas() {},
}));

it("keeps the moving pane layout for its owner only, including across a discarded trial", () => {
  const canvas = { width: 80, height: 64 } as FilterCanvas;
  // At pane size 12 the layout is planned on a 60 by 48 image.
  const blue = new Uint8ClampedArray(60 * 48 * 4);
  const disk = blue.slice();
  for (let i = 0; i < 60 * 48; i++) {
    blue.set([30, 60, 220, 255], i * 4);
    disk.set(
      Math.hypot((i % 60) - 30, Math.floor(i / 60) - 24) < 12
        ? [220, 30, 30, 255]
        : [30, 60, 220, 255],
      i * 4,
    );
  }
  const prepare = (_chainEntryId: string, _frameIndex: number) =>
    preparePanes(canvas, {
      cellSize: 12,
      _chainEntryId,
      _frameIndex,
      _isAnimating: true,
      _hasVideoInput: true,
    });
  pixelData.mockReturnValue(blue);
  prepare("first", 1).commit();
  pixelData.mockReturnValue(disk);
  const held = prepare("first", 2);
  const fresh = prepare("second", 0);
  expect(held.table.data).not.toEqual(fresh.table.data);
  expect(prepare("second", 2).table.data).toEqual(fresh.table.data);
  expect(prepare("first", 2).table.data).toEqual(held.table.data);
});
