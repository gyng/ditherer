import { describe, expect, it, vi } from "vitest";

vi.mock("utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("utils")>();
  return {
    ...actual,
    cloneCanvas: (original: any) => original,
  };
});

import { floydSteinberg } from "filters/errorDiffusing";

const binaryPalette = {
  name: "Binary",
  options: {},
  getColor: (pixel: number[]) => {
    const value = pixel[0] >= 128 ? 255 : 0;
    return [value, value, value, 255];
  },
};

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

describe("Error diffusing temporal bleed", () => {
  it("does not bias a pixel when the previous frame had no residual error", () => {
    const input = makeFakeInputCanvas(1, 1, [140, 140, 140, 255]);
    const previous = new Uint8ClampedArray([255, 255, 255, 255]);

    const data = runAndCapture(floydSteinberg.func, input, {
      ...floydSteinberg.defaults,
      palette: binaryPalette,
      temporalBleed: 1,
      _prevInput: previous,
      _prevOutput: previous,
      _linearize: false,
    });

    expect(data).not.toBeNull();
    expect(Array.from(data!)).toEqual([255, 255, 255, 255]);
  });

  it("leaves the pixels it is given as they are, as they are the next frame's past", () => {
    const input = makeFakeInputCanvas(4, 3, [0, 0, 0, 255]);
    const pixels = new Uint8ClampedArray(4 * 3 * 4).fill(140);
    const seen = runAndCapture(floydSteinberg.func, input, {
      ...floydSteinberg.defaults,
      palette: binaryPalette,
      _inputPixels: pixels,
    });

    expect(seen!.some((value, at) => at % 4 !== 3 && value === 255)).toBe(true);
    expect(pixels.every((value) => value === 140)).toBe(true);
  });
});

const inks = {
  name: "User",
  options: {
    colors: [
      [0, 0, 0, 255],
      [255, 255, 255, 255],
    ],
  },
};
it("diffuses OKLab residuals in the selected scan order and preserves coverage", () => {
  for (const scanOrder of ["HORIZONTAL", "VERTICAL", "HILBERT"]) {
    const result = runAndCapture(
      floydSteinberg.func,
      makeFakeInputCanvas(2, 2, [110, 110, 110, 173]),
      { palette: inks, perceptual: true, scanOrder },
    );
    expect(result?.[0]).toBe(255);
    expect(result?.filter((_, i) => i % 4 === 0)).toContain(0);
    expect(result?.[3]).toBe(173);
  }
});
it("holds a still ink only until motion or a palette change", () => {
  const run = (input: number, old: number, frame = 0) =>
    runAndCapture(floydSteinberg.func, makeFakeInputCanvas(1, 1, [input, input, input, 255]), {
      palette: inks,
      perceptual: true,
      temporalMode: "HOLD",
      _frameIndex: frame,
      _prevInput: Uint8ClampedArray.of(110, 110, 110, 255),
      _prevOutput: Uint8ClampedArray.of(old, old, old, 255),
    })?.[0];
  expect(run(111, 0)).toBe(0);
  expect(run(180, 0)).toBe(255);
  expect(run(111, 33)).toBe(255);
  // A gradual fade can stay below the motion threshold indefinitely.
  expect(Array.from({ length: 24 }, (_, frame) => run(111, 0, frame))).toContain(255);
});
