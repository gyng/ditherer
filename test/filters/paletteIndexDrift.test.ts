import { describe, expect, it, vi } from "vitest";

vi.mock("utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("utils")>();
  return {
    ...actual,
    cloneCanvas: (original: any) => original,
  };
});

import paletteIndexDrift, { optionTypes, prepareIndexDrift } from "filters/paletteIndexDrift";

const makeFakeInputCanvas = (w: number, h: number, fill: number[]) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = fill[0];
    data[i + 1] = fill[1];
    data[i + 2] = fill[2];
    data[i + 3] = fill[3];
  }
  return {
    width: w,
    height: h,
    getContext: (type: string) =>
      type === "2d"
        ? {
            getImageData: (_x: number, _y: number, cw: number, ch: number) => ({
              data: new Uint8ClampedArray(data),
              width: cw,
              height: ch,
            }),
            putImageData: () => {},
          }
        : null,
  };
};

const runAndCapture = (filterFn, input, options): Uint8ClampedArray | null => {
  let captured: Uint8ClampedArray | null = null;
  const OriginalImageData = (globalThis as any).ImageData;

  (globalThis as any).ImageData = new Proxy(OriginalImageData, {
    construct(target, args): object {
      const instance = Reflect.construct(target, args) as object;
      if (args[0] instanceof Uint8ClampedArray) captured = args[0];
      return instance;
    },
  });

  try {
    filterFn(input, options);
  } finally {
    (globalThis as any).ImageData = OriginalImageData;
  }

  return captured;
};

describe("Palette Index Drift palette control", () => {
  it("does not give a replacement filter the previous entry's swaps", () => {
    const source = Uint8ClampedArray.of(0, 0, 0, 255, 240, 240, 240, 255);
    const frame = (_frameIndex: number, _chainEntryId: string, driftRate: number) =>
      prepareIndexDrift(source, {
        ...paletteIndexDrift.defaults,
        _chainIndex: 31,
        _chainEntryId,
        _frameIndex,
        _isAnimating: true,
        driftRate,
      });
    const first = frame(0, "old", 1);
    expect(first.driftMap).toEqual([1, 0]);
    first.commit();
    expect(frame(1, "old", 0).driftMap).toEqual([1, 0]);
    expect(frame(1, "new", 0).driftMap).toEqual([0, 1]);
  });

  it.each([
    [0, 0, 0],
    [255, 0, 0],
    [0, 1, 0],
    [79, 83, 180],
  ])("locks luminance even when scaling (%i,%i,%i) alone would clip", (r, g, b) => {
    const input = makeFakeInputCanvas(1, 1, [220, 220, 220, 107]);
    const out = runAndCapture(paletteIndexDrift.func, input, {
      ...paletteIndexDrift.defaults,
      palette: { name: "ink", options: {}, getColor: () => [r, g, b, 255] },
      driftRate: 0,
      ditherBeforeIndex: false,
      lockLuma: true,
      _frameIndex: 0,
    });
    const [red, green, blue, alpha] = out!;
    expect(Math.abs(0.2126 * red + 0.7152 * green + 0.0722 * blue - 220)).toBeLessThanOrEqual(0.5);
    expect(alpha).toBe(107);
    if (r === 255) expect(red).toBeGreaterThan(green);
  });

  it("exposes a palette option", () => {
    expect(optionTypes.palette).toBeDefined();
  });

  it("repeats a paused pose and drops later color swaps when seeking back", () => {
    const pixels = Uint8ClampedArray.from([0, 0, 0, 255, 120, 120, 120, 255, 251, 251, 251, 255]);
    const input = {
      width: 3,
      height: 1,
      getContext: () => ({
        getImageData: () => ({ data: pixels.slice() }),
        putImageData: () => {},
      }),
    };
    const frame = (_frameIndex: number, _chainIndex = 28) =>
      runAndCapture(paletteIndexDrift.func, input, {
        ...paletteIndexDrift.defaults,
        driftRate: 1,
        ditherBeforeIndex: false,
        lockLuma: false,
        _chainIndex,
        _frameIndex,
        _isAnimating: true,
      });
    const first = frame(1);
    expect(first).not.toEqual(pixels);
    expect(frame(1)).toEqual(first);
    frame(2);
    frame(3);
    expect(frame(1)).toEqual(frame(1, 29));
  });

  it("uses the provided palette for indexed colors", () => {
    const input = makeFakeInputCanvas(1, 1, [200, 10, 10, 255]);
    const forceGreenPalette = {
      name: "force-green",
      options: {},
      getColor: () => [0, 255, 0, 255],
    };

    const data = runAndCapture(paletteIndexDrift.func, input, {
      ...paletteIndexDrift.defaults,
      paletteSize: 8,
      driftRate: 0,
      ditherBeforeIndex: false,
      lockLuma: false,
      palette: forceGreenPalette,
      _frameIndex: 0,
    });

    expect(data).not.toBeNull();
    expect(Array.from(data!)).toEqual([0, 255, 0, 255]);
  });
});
