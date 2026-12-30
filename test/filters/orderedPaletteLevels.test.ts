import { beforeEach, describe, expect, it, vi } from "vitest";

const { renderOrderedGL } = vi.hoisted(() => ({
  renderOrderedGL: vi.fn<typeof import("filters/orderedGL").renderOrderedGL>((input) => input),
}));

vi.mock("filters/orderedGL", async () => {
  const actual = await vi.importActual<typeof import("filters/orderedGL")>("filters/orderedGL");
  return { ...actual, renderOrderedGL };
});

import ordered, {
  BAYER_2X2,
  BAYER_4X4,
  BAYER_8X8,
  BLOCK_HORIZONTAL_4X4,
  BLOCK_VERTICAL_4X4,
  HATCH_2X2,
} from "filters/ordered";
import nearest from "palettes/nearest";

describe("Ordered nearest-palette levels", () => {
  beforeEach(() => renderOrderedGL.mockClear());

  it("passes palette levels separately from threshold-map levels", () => {
    const input = document.createElement("canvas");
    input.width = 2;
    input.height = 2;

    ordered.func(input, {
      ...ordered.defaults,
      thresholdMap: BAYER_4X4,
      palette: { ...nearest, options: { levels: 32 } },
    });

    expect(renderOrderedGL).toHaveBeenCalledOnce();
    expect(renderOrderedGL.mock.calls[0][3]).toMatchObject({ paletteLevels: 32, colors: null });
  });
});

describe("Ordered temporal phases", () => {
  it.each([
    [HATCH_2X2, 2],
    [BAYER_2X2, 4],
    [BAYER_4X4, 8],
    [BAYER_8X8, 8],
    [BLOCK_HORIZONTAL_4X4, 4],
    [BLOCK_VERTICAL_4X4, 4],
  ] as const)(
    "%s samples every brightness band at a fixed pixel over %i phases",
    (thresholdMap, phases) => {
      const input = document.createElement("canvas");
      const render = (_frameIndex: number) => {
        ordered.func(input, {
          ...ordered.defaults,
          thresholdMap,
          thresholdMapScaleX: 3,
          thresholdMapScaleY: 2,
          temporalPhases: phases,
          _frameIndex,
        });
        return renderOrderedGL.mock.calls.at(-1)![3];
      };
      const cycle = Array.from({ length: phases }, (_, i) => render(i));
      expect(render(phases)).toEqual(cycle[0]);
      const n = cycle[0].thresholdMap.length;
      for (let x = 0; x < 3 * n; x++) {
        for (let y = 0; y < 2 * n; y++) {
          const bands = cycle.map(({ thresholdMap: tile, tempOffsetX, tempOffsetY }) =>
            Math.floor(
              tile[Math.floor((y + tempOffsetY) / 2) % n][Math.floor((x + tempOffsetX) / 3) % n] *
                phases,
            ),
          );
          expect(new Set(bands).size).toBe(phases);
        }
      }
    },
  );
});
