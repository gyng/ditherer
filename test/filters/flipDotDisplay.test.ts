import { describe, expect, it, vi } from "vitest";

vi.mock("utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("utils")>();
  return {
    ...actual,
    cloneCanvas: (original: any) => original,
  };
});

import flipDotDisplay from "filters/flipDotDisplay";
import { computeChain } from "../../packages/ditherer-filters/src/gpu/chain";
import * as device from "../../packages/ditherer-filters/src/gpu/device";
import { captureDots } from "../../packages/ditherer-filters/src/gpu/flipDots";

const makeSolidCanvas = (w: number, h: number, rgba: [number, number, number, number]) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgba[0];
    data[i + 1] = rgba[1];
    data[i + 2] = rgba[2];
    data[i + 3] = rgba[3];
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

const runAndCapture = (input, options): Uint8ClampedArray | null => {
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
    flipDotDisplay.func(input, options);
  } finally {
    (globalThis as any).ImageData = OriginalImageData;
  }

  return captured;
};

const countLitCenters = (
  data: Uint8ClampedArray,
  w: number,
  h: number,
  cellSize: number,
): number => {
  const cols = Math.ceil(w / cellSize);
  const rows = Math.ceil(h / cellSize);
  let lit = 0;
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      const x = Math.min(w - 1, Math.floor(cx * cellSize + cellSize * 0.5));
      const y = Math.min(h - 1, Math.floor(cy * cellSize + cellSize * 0.5));
      const i = (y * w + x) * 4;
      if (data[i] > 100) lit++;
    }
  }
  return lit;
};

const centerRed = (data: Uint8ClampedArray, w: number, h: number): number => {
  const x = Math.floor(w * 0.5);
  const y = Math.floor(h * 0.5);
  return data[(y * w + x) * 4];
};

describe("Flip-Dot Display", () => {
  it("starts replacement panels with their own flip schedule", () => {
    const white = makeSolidCanvas(4, 4, [255, 255, 255, 255]);
    const lit = (id: string, frame: number) =>
      countLitCenters(
        runAndCapture(white, {
          ...flipDotDisplay.defaults,
          _chainIndex: 18,
          _chainEntryId: id,
          _frameIndex: frame,
          cellSize: 2,
          gap: 0,
          jitter: 0,
          specular: 0,
          maxFlipRate: 0.25,
          responseFrames: 1,
        })!,
        4,
        4,
        2,
      );
    expect(lit("first", 1)).toBe(1);
    expect(lit("first", 2)).toBe(2);
    expect(lit("second", 3)).toBe(1);
  });
  it("advances only the successfully presented grid across a trial and a GPU fallback", async () => {
    const input = makeSolidCanvas(8, 8, [255, 255, 255, 255]);
    const options = {
      ...flipDotDisplay.defaults,
      cellSize: 8,
      responseFrames: 5,
      jitter: 0,
      stuckDotRate: 0,
      maxFlipRate: 1,
    };
    const cpu = (place: number, frame: number) =>
      runAndCapture(input, {
        ...options,
        _chainIndex: place,
        _chainEntryId: "a",
        _frameIndex: frame,
      });
    const name = "Flip-Dot Display";
    const req = {
      width: 8,
      height: 8,
      frameIndex: 0,
      chain: [{ place: 9, id: "a", filterName: name, displayName: name, options }],
      imageData: new Uint8Array(8 * 8 * 4).fill(255).buffer,
      stepOutputs: false,
      isAnimating: true,
      hasVideoInput: true,
      linearize: false,
      wasmAcceleration: false,
      webglAcceleration: true,
      convertGrayscale: false,
      prevOutputs: {},
      prevInputs: {},
      emaMaps: {},
      degaussFrame: -1,
    };
    const draw = vi.spyOn(device, "execute").mockResolvedValue({
      frames: [req.imageData],
      previews: new Map(),
      output: undefined,
    });
    try {
      const stale = captureDots(req);
      expect(cpu(9, 0)).toEqual(cpu(10, 0));
      expect(await computeChain({ ...req, frameIndex: 1 })).toBeTruthy();
      cpu(10, 1);
      // A slow trial from the first frame finishes after the next one.
      expect(await computeChain(stale, true)).toBeTruthy();
      draw.mockResolvedValueOnce(null);
      expect(await computeChain({ ...req, frameIndex: 2 })).toBeNull();
      expect(cpu(9, 2)).toEqual(cpu(10, 2));
    } finally {
      draw.mockRestore();
    }
  });

  it("respects maxFlipRate as a per-frame cap", () => {
    const input = makeSolidCanvas(4, 4, [0, 0, 0, 255]);
    const options = {
      ...flipDotDisplay.defaults,
      invert: true,
      cellSize: 2,
      gap: 0,
      jitter: 0,
      specular: 0,
      stuckDotRate: 0,
      maxFlipRate: 0.25,
      responseFrames: 1,
      _frameIndex: 0,
    };

    const frame0 = runAndCapture(input, options);
    expect(frame0).not.toBeNull();
    expect(countLitCenters(frame0!, 4, 4, 2)).toBe(1);

    const frame1 = runAndCapture(input, { ...options, _frameIndex: 1 });
    expect(frame1).not.toBeNull();
    expect(countLitCenters(frame1!, 4, 4, 2)).toBe(2);
  });

  it("uses hysteresis to avoid toggling inside the deadband", () => {
    const dark = makeSolidCanvas(2, 2, [0, 0, 0, 255]);
    const nearThreshold = makeSolidCanvas(2, 2, [135, 135, 135, 255]);

    const base = {
      ...flipDotDisplay.defaults,
      invert: true,
      cellSize: 2,
      gap: 0,
      jitter: 0,
      specular: 0,
      stuckDotRate: 0,
      maxFlipRate: 1,
      responseFrames: 1,
      threshold: 128,
      hysteresis: 12,
    };

    const frame0 = runAndCapture(dark, { ...base, _frameIndex: 0 });
    expect(frame0).not.toBeNull();
    expect(countLitCenters(frame0!, 2, 2, 2)).toBe(1);

    const frame1 = runAndCapture(nearThreshold, { ...base, _frameIndex: 1 });
    expect(frame1).not.toBeNull();
    expect(countLitCenters(frame1!, 2, 2, 2)).toBe(1);
  });

  it("simulates mechanical response delay across multiple frames", () => {
    const dark = makeSolidCanvas(2, 2, [0, 0, 0, 255]);
    const options = {
      ...flipDotDisplay.defaults,
      invert: true,
      cellSize: 2,
      gap: 0,
      jitter: 0,
      specular: 0,
      stuckDotRate: 0,
      threshold: 128,
      hysteresis: 0,
      maxFlipRate: 1,
      responseFrames: 3,
    };

    const frame0 = runAndCapture(dark, { ...options, _frameIndex: 0 });
    const frame1 = runAndCapture(dark, { ...options, _frameIndex: 1 });
    const frame2 = runAndCapture(dark, { ...options, _frameIndex: 2 });

    expect(frame0).not.toBeNull();
    expect(frame1).not.toBeNull();
    expect(frame2).not.toBeNull();
    const r0 = centerRed(frame0!, 2, 2);
    const r1 = centerRed(frame1!, 2, 2);
    const r2 = centerRed(frame2!, 2, 2);
    expect(r0).toBeLessThan(r1);
    expect(r1).toBeLessThanOrEqual(r2);
  });

  it("lights the dots of the bright parts, and a still at once", () => {
    const options = {
      ...flipDotDisplay.defaults,
      cellSize: 2,
      gap: 0,
      _frameIndex: 0,
      _isAnimating: false,
    };
    const bright = runAndCapture(makeSolidCanvas(8, 8, [255, 255, 255, 255]), options);
    expect(countLitCenters(bright!, 8, 8, 2)).toBe(16);
    const dark = runAndCapture(makeSolidCanvas(8, 8, [0, 0, 0, 255]), options);
    expect(countLitCenters(dark!, 8, 8, 2)).toBe(0);
  });
});
