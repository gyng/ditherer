import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("utils")>();
  return {
    ...actual,
    cloneCanvas: (original: any) => original,
  };
});

import {
  BAYER_2X2,
  THRESHOLD_POLARITY,
  WHITE_NOISE_64X64,
  getOrderedThresholdMapPreview,
} from "filters/ordered";
import riemersma from "filters/riemersma";
import { nearest, user } from "palettes";
import * as utils from "utils";
import { COLOR_DISTANCE_ALGORITHM } from "constants/controlTypes";
import { hilbertOrder } from "../../packages/ditherer-filters/src/utils/hilbertOrder";
import { filterList } from "@gyng/ditherer-filters";
import { initWasmFromBinary, wasmIsLoaded } from "@gyng/ditherer-filters";

const binaryPalette = {
  name: "Binary",
  options: {},
  getColor: (pixel: number[]) => {
    const value = pixel[0] >= 128 ? 255 : 0;
    return [value, value, value, 255];
  },
};

const makeGradientCanvas = (width: number, height: number) => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const v = Math.round(((x + y * width) / (width * height - 1)) * 255);
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }

  return {
    width,
    height,
    data,
    getContext: (type: string) =>
      type === "2d"
        ? {
            getImageData: (_x: number, _y: number, w: number, h: number) => ({
              data: new Uint8ClampedArray(data),
              width: w,
              height: h,
            }),
            putImageData: () => {},
          }
        : null,
  };
};

type TestCanvas = ReturnType<typeof makeGradientCanvas>;

const runAndCapture = (
  input: TestCanvas,
  options: Record<string, unknown>,
): Uint8ClampedArray | null => {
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
    riemersma.func(input as any, options);
  } finally {
    (globalThis as any).ImageData = OriginalImageData;
  }

  return captured;
};

describe("ditherpunk ordered maps", () => {
  it("exposes a deterministic white-noise threshold map", () => {
    const a = getOrderedThresholdMapPreview(WHITE_NOISE_64X64);
    const b = getOrderedThresholdMapPreview(WHITE_NOISE_64X64);

    expect(a.width).toBe(64);
    expect(a.height).toBe(64);
    expect(a.levels).toBe(4096);
    expect(a.thresholdMap[0].slice(0, 8)).toEqual(b.thresholdMap[0].slice(0, 8));

    const values = a.thresholdMap.flat();
    expect(new Set(values).size).toBe(4096);
    expect(Math.min(...values)).toBe(0);
    expect(Math.max(...values)).toBeCloseTo(4095 / 4096);
  });

  it("can invert threshold polarity for classic bright Bayer behavior", () => {
    const shadow = getOrderedThresholdMapPreview(BAYER_2X2, THRESHOLD_POLARITY.SHADOW);
    const classic = getOrderedThresholdMapPreview(BAYER_2X2, THRESHOLD_POLARITY.CLASSIC);

    expect(classic.thresholdMap[0][0]).toBe(1 - shadow.thresholdMap[0][0]);
    expect(classic.thresholdMap[1][1]).toBe(1 - shadow.thresholdMap[1][1]);
  });
});

// Index each coordinate independently, instead of walking quadrants as the
// WASM implementation does. Sorting only actual coordinates clips the curve.
const hilbertIndex = (x: number, y: number, side: number) => {
  let rank = 0;
  for (let bit = side / 2; bit >= 1; bit /= 2) {
    const rx = Number((x & bit) !== 0);
    const ry = Number((y & bit) !== 0);
    rank += bit * bit * ((3 * rx) ^ ry);
    if (!ry) {
      if (rx) [x, y] = [bit - 1 - x, bit - 1 - y];
      [x, y] = [y, x];
    }
  }
  return rank;
};

describe("Riemersma dither", () => {
  beforeAll(async () => {
    if (!wasmIsLoaded()) {
      const wasm = readFileSync(
        resolve(
          process.cwd(),
          "packages/ditherer-filters/src/wasm/rgba2laba/wasm/rgba2laba_bg.wasm",
        ),
      );
      await initWasmFromBinary(
        wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength),
      );
    }
  });

  it("is registered as a dithering filter", () => {
    expect(filterList.some((entry) => entry.displayName === "Riemersma")).toBe(true);
  });

  it.each([
    [1, 79],
    [63, 2],
    [33, 31],
    [7, 20],
    [19, 9],
  ])("clips the padded curve to %i × %i without skipping or reordering pixels", (width, height) => {
    const side = 2 ** Math.ceil(Math.log2(Math.max(width, height)));
    const rank = (i: number) => hilbertIndex(i % width, Math.floor(i / width), side);
    const expected = Array.from({ length: width * height }, (_, i) => i).sort(
      (a, b) => rank(a) - rank(b),
    );
    expect([...hilbertOrder(width, height)]).toEqual(expected);
  });

  it.each([false, true])(
    "carries signed errors along a clipped Hilbert curve (linear %s)",
    (_linearize) => {
      // The odd rectangle is long enough to roll the history storage over.
      const input = makeGradientCanvas(35, 31);
      const { width, height, data } = input;
      for (let i = 0; i < data.length; i++) data[i] = (i * 73 + (i >> 2) * 29 + 51) % 256;
      const order = Array.from({ length: width * height }, (_, i) => ({
        i,
        rank: hilbertIndex(i % width, Math.floor(i / width), 64),
      })).sort((a, b) => a.rank - b.rank);
      const work = (s: number) =>
        !_linearize ? s : s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      const expected = data.slice();
      // Four taps with the oldest weighted 1/8 as much as the newest have
      // normalized exponential weights [8, 4, 2, 1] / 15.
      for (let channel = 0; channel < 3; channel++) {
        const recent = [0, 0, 0, 0];
        for (const { i } of order) {
          const at = 4 * i + channel;
          const carry = (8 * recent[0] + 4 * recent[1] + 2 * recent[2] + recent[3]) / 15;
          const target = Math.min(1, Math.max(0, work(data[at] / 255) + carry * 0.75));
          const bit = Number(target >= work(0.5));
          expected[at] = bit * 255;
          recent.unshift(target - bit);
          recent.pop();
        }
      }
      const settings = {
        ...riemersma.defaults,
        memoryLength: 4,
        falloffRatio: 0.125,
        errorStrength: 0.75,
        _linearize,
      };
      expect(runAndCapture(input, settings)).toEqual(expected);
      expect(runAndCapture(input, { ...settings, _wasmAcceleration: false })).toEqual(expected);
    },
  );

  it("quantizes along its Hilbert error-memory path", () => {
    const output = runAndCapture(makeGradientCanvas(4, 4), {
      ...riemersma.defaults,
      palette: binaryPalette,
      memoryLength: 8,
      falloffRatio: 0.125,
      errorStrength: 1,
      _linearize: false,
    });

    expect(output).not.toBeNull();
    const rgb = Array.from(output!).filter((_v, i) => i % 4 !== 3);
    expect(new Set(rgb)).toEqual(new Set([0, 255]));
  });

  it("dithers before WASM has loaded and keeps the same source alpha", () => {
    const input = makeGradientCanvas(3, 1);
    input.data.set([90, 145, 239, 21, 90, 145, 239, 88, 90, 145, 239, 154]);
    // The clipped curve visits x = 0, 1, 2. A one-entry memory gives
    // the second pixel the first pixel's entire signed error.
    const ready = vi.spyOn(utils, "wasmIsLoaded").mockReturnValue(false);
    try {
      expect(runAndCapture(input, { ...riemersma.defaults, memoryLength: 1 })).toEqual(
        Uint8ClampedArray.of(0, 255, 255, 21, 255, 0, 255, 88, 0, 255, 255, 154),
      );
    } finally {
      ready.mockRestore();
    }
  });

  it.each([false, true])(
    "breaks an RGB tie toward the first ink and passes on the signed error (WASM %s)",
    (_wasmAcceleration) => {
      const input = makeGradientCanvas(3, 1);
      input.data.set([110, 0, 0, 5, 95, 0, 0, 29, 95, 0, 0, 60]);
      const colors = [
        [60, 0, 0, 255],
        [160, 0, 0, 0],
      ];
      const palette = { ...user, options: { colors, colorDistanceAlgorithm: "RGB" } };
      // Targets in scan order: 110 (tie), 95 + 50, 95 - 15.
      const output = runAndCapture(input, {
        ...riemersma.defaults,
        palette,
        memoryLength: 1,
        _wasmAcceleration,
      });
      expect(output).toEqual(Uint8ClampedArray.of(60, 0, 0, 5, 160, 0, 0, 29, 60, 0, 0, 60));
    },
  );

  it.each([false, true])(
    "uses custom JS-only matchers and preserves alpha (linear %s)",
    (_linearize) => {
      const input = makeGradientCanvas(2, 1);
      input.data.set([165, 127, 29, 10, 12, 48, 80, 113]);
      const colors = [
        [15, 18, 47, 0],
        [230, 204, 11, 255],
      ];
      const palette = {
        name: "Red split",
        options: { colors, colorDistanceAlgorithm: "RED_SPLIT" },
        getColor: (pixel: number[]) => colors[Number(pixel[0] >= 150)],
      };
      const expected = Uint8ClampedArray.of(230, 204, 11, 10, 15, 18, 47, 113);
      const settings = { ...riemersma.defaults, _linearize, palette, errorStrength: 0 };
      expect(runAndCapture(input, settings)).toEqual(expected);
      expect(runAndCapture(input, { ...settings, palette: { ...palette, options: {} } })).toEqual(
        expected,
      );
    },
  );

  it.each([false, true])(
    "agrees with bundled WASM on levels and user palettes (linear %s)",
    (_linearize) => {
      const input = makeGradientCanvas(17, 11);
      for (let i = 0; i < input.data.length; i++) input.data[i] = (i * 41 + (i >> 3) * 29) % 256;
      const colors = [
        [7, 4, 10, 1],
        [255, 244, 230, 0],
        [200, 97, 40, 100],
        [26, 133, 92, 255],
      ];
      const palettes = [
        ...[1, 2, 7, 19, 256].map((levels) => ({ ...nearest, options: { levels } })),
        ...COLOR_DISTANCE_ALGORITHM.options.map(({ value: colorDistanceAlgorithm }) => ({
          ...user,
          options: { colors, colorDistanceAlgorithm },
        })),
        { ...user, options: { colors: [] } },
      ];
      for (const palette of palettes) {
        const settings = {
          ...riemersma.defaults,
          palette,
          _linearize,
          memoryLength: 13,
          falloffRatio: 0.17,
          errorStrength: 1.25,
        };
        const wasm = runAndCapture(input, settings);
        expect(utils.getFilterWasmStatuses().get("Riemersma")?.didWasm).toBe(true);
        const js = runAndCapture(input, { ...settings, _wasmAcceleration: false });
        expect(utils.getFilterWasmStatuses().get("Riemersma")?.didWasm).toBe(false);
        expect(js, JSON.stringify(palette.options)).toEqual(wasm);
      }
    },
  );
});
