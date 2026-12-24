import { describe, expect, it } from "vitest";
import scanline from "filters/scanline";

const makeFakeCanvas = (width: number, height: number, data: Uint8ClampedArray) => ({
  width,
  height,
  getContext: (type: string) =>
    type === "2d"
      ? {
          getImageData: () => ({
            data: new Uint8ClampedArray(data),
            width,
            height,
          }),
        }
      : null,
});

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

describe("Scanline", () => {
  it("rgb sub-lines isolate channels by row group", () => {
    const width = 1;
    const height = 3;
    const input = makeFakeCanvas(
      width,
      height,
      new Uint8ClampedArray([100, 150, 200, 255, 100, 150, 200, 255, 100, 150, 200, 255]),
    );
    const data = runAndCapture(scanline.func, input, {
      ...scanline.defaults,
      mode: "RGB_SUBLINES",
      lineHeight: 1,
      brightness: 1,
      palette: {
        name: "Identity",
        options: {},
        getColor: (pixel: number[]) => pixel,
      },
    });

    expect(Array.from(data!.slice(0, 4))).toEqual([100, 0, 0, 255]);
    expect(Array.from(data!.slice(4, 8))).toEqual([0, 150, 0, 255]);
    expect(Array.from(data!.slice(8, 12))).toEqual([0, 0, 200, 255]);
  });
});
