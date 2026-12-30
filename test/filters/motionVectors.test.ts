import { describe, expect, it, vi } from "vitest";
import { getFilterHistory } from "filters/index";
import motionVectorsFilter, {
  captureMotionVectors,
  clearMotionVectorsState,
  paintMotionVectors,
} from "filters/motionVectors";
import {
  MOTION_SOURCE,
  averageBlockError,
  clearMotionVectorStateCache,
  estimateMotionVector,
  prepareMotionAnalysisBuffers,
} from "../../packages/ditherer-filters/src/utils/motionVectors";

const makeBuffer = (width: number, height: number, fill = [0, 0, 0, 255]) => {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = fill[0];
    buf[i + 1] = fill[1];
    buf[i + 2] = fill[2];
    buf[i + 3] = fill[3];
  }
  return buf;
};

const drawBlock = (
  buf: Uint8ClampedArray,
  width: number,
  x0: number,
  y0: number,
  size: number,
  color: [number, number, number, number],
) => {
  for (let y = y0; y < y0 + size; y += 1) {
    for (let x = x0; x < x0 + size; x += 1) {
      const i = (y * width + x) * 4;
      buf[i] = color[0];
      buf[i + 1] = color[1];
      buf[i + 2] = color[2];
      buf[i + 3] = color[3];
    }
  }
};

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

describe("motion vector helpers", () => {
  it("tracks a translated bright block within the search radius", () => {
    const width = 12;
    const height = 12;
    const previous = makeBuffer(width, height);
    const current = makeBuffer(width, height);

    drawBlock(previous, width, 2, 4, 3, [255, 255, 255, 255]);
    drawBlock(current, width, 4, 4, 3, [255, 255, 255, 255]);

    const vector = estimateMotionVector(
      current,
      previous,
      width,
      height,
      4,
      4,
      4,
      4,
      40,
      MOTION_SOURCE.RGB,
    );

    expect(vector.dx).toBe(-2);
    expect(vector.dy).toBe(0);
    expect(vector.magnitude).toBeGreaterThan(1.5);
  });

  it("changes the error metric across source modes", () => {
    const width = 4;
    const height = 4;
    const previous = makeBuffer(width, height, [0, 10, 0, 255]);
    const current = makeBuffer(width, height, [200, 10, 0, 255]);

    const redError = averageBlockError(
      current,
      previous,
      width,
      height,
      0,
      0,
      4,
      0,
      0,
      MOTION_SOURCE.RED,
    );
    const greenError = averageBlockError(
      current,
      previous,
      width,
      height,
      0,
      0,
      4,
      0,
      0,
      MOTION_SOURCE.GREEN,
    );
    const lumaError = averageBlockError(
      current,
      previous,
      width,
      height,
      0,
      0,
      4,
      0,
      0,
      MOTION_SOURCE.LUMA,
    );

    expect(redError).toBeGreaterThan(greenError);
    expect(lumaError).toBeGreaterThan(greenError);
    expect(lumaError).toBeLessThan(redError);
  });

  it("treats hue as circular in HSV/HSL analysis buffers", () => {
    const width = 2;
    const height = 1;
    const previous = new Uint8ClampedArray([255, 0, 0, 255, 255, 0, 0, 255]);
    const current = new Uint8ClampedArray([255, 0, 20, 255, 255, 0, 20, 255]);

    const hueBuffers = prepareMotionAnalysisBuffers(
      current,
      previous,
      width,
      height,
      MOTION_SOURCE.HUE,
    );
    const hueError = averageBlockError(
      current,
      previous,
      width,
      height,
      0,
      0,
      1,
      0,
      0,
      MOTION_SOURCE.HUE,
      hueBuffers.currentScalar,
      hueBuffers.previousScalar,
      hueBuffers.circularRange,
    );

    expect(hueError).toBeLessThan(15);
  });

  it("clears cached vector state when asked", () => {
    const cache = new Map<string, Float32Array>();
    cache.set("12x12:12:6:RGB", new Float32Array([1, 2, 3, 4]));

    clearMotionVectorStateCache(cache);

    expect(cache.size).toBe(0);
  });
});

describe("Motion Vectors filter", () => {
  it("only retains previous output for trails when the display is known", () => {
    const trails = { prevInput: true, prevOutput: true };
    expect(getFilterHistory(motionVectorsFilter)).toEqual(trails);
    expect(getFilterHistory(motionVectorsFilter, {})).toEqual({ prevInput: true });
    for (const display of ["TRAILS", "RGB_SPLIT_TRAILS"])
      expect(getFilterHistory(motionVectorsFilter, { display })).toEqual(trails);
    for (const display of ["OVERLAY", "RGB_SPLIT_OVERLAY", "HEAT", "HSV_SPLIT_ARROWS"])
      expect(getFilterHistory(motionVectorsFilter, { display })).toEqual({ prevInput: true });
  });

  it("paints packed luma blocks like a CPU search and only advances smoothing on commit", () => {
    // The right block is only 5×10. Every matched pixel is two levels brighter.
    const width = 17;
    const height = 10;
    const previous = makeBuffer(width, height);
    const current = makeBuffer(width, height, [2, 2, 2, 255]);
    for (const [x, shift] of [
      [2, 2],
      [14, -1],
    ]) {
      drawBlock(previous, width, x, 4, 2, [253, 253, 253, 255]);
      drawBlock(current, width, x + shift, 4, 2, [255, 255, 255, 255]);
    }
    const options = {
      ...motionVectorsFilter.defaults,
      colorMode: "CONFIDENCE",
      _chainEntryId: "packed",
      _webglAcceleration: false,
    };
    const input = makeFakeCanvas(width, height, current);
    const capture = () => captureMotionVectors(options, width, height);
    const reference = (prev: Uint8ClampedArray) =>
      runAndCapture(motionVectorsFilter.func, input, { ...options, _prevInput: prev });
    clearMotionVectorsState();
    try {
      const moving = reference(previous);
      const snapshot = capture();
      const stopped = reference(current);
      const live = capture();
      expect(live).not.toEqual(snapshot);

      const trial = paintMotionVectors(current, width, height, options, {
        vectors: new Int32Array([-2, 0, 2_400_000, 0, 1, 0, 1_000_000, 0]),
        previous: undefined,
      });
      expect(trial.pixels).toEqual(moving);
      const replay = paintMotionVectors(current, width, height, options, {
        vectors: new Int32Array(8),
        previous: snapshot,
      });
      expect(replay.pixels).toEqual(stopped);
      expect(capture()).toEqual(live);
      trial.commit();
      expect(capture()).toEqual(snapshot);

      const reset = paintMotionVectors(current, width, height, options);
      expect(capture()).toEqual(snapshot);
      reset.commit();
      expect(capture()).toBeUndefined();
    } finally {
      clearMotionVectorsState();
    }
  });

  it("discards smoothing when the canvas draw fails", () => {
    const pixels = makeBuffer(12, 12);
    const options = { _chainEntryId: "failed", _prevInput: pixels, _webglAcceleration: false };
    const input = makeFakeCanvas(12, 12, pixels);
    vi.stubGlobal(
      "ImageData",
      class {
        constructor() {
          throw new Error("draw failed");
        }
      },
    );
    try {
      expect(() => motionVectorsFilter.func(input as any, options)).toThrow("draw failed");
      expect(captureMotionVectors(options, 12, 12)).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
      clearMotionVectorsState();
    }
  });

  it.each(["ARROWS", "RGB_SPLIT_ARROWS"])(
    "keeps %s smoothing with a moved step or a direct caller's slot",
    (display) => {
      const previous = makeBuffer(12, 12);
      const current = makeBuffer(12, 12);
      drawBlock(previous, 12, 2, 4, 3, [255, 255, 255, 255]);
      drawBlock(current, 12, 4, 4, 3, [255, 255, 255, 255]);
      const input = makeFakeCanvas(12, 12, current);
      const render = (id: string | undefined, index: number, prev: Uint8ClampedArray | null) =>
        runAndCapture(motionVectorsFilter.func, input, {
          ...motionVectorsFilter.defaults,
          display,
          glyphMode: "ARROW",
          temporalSmoothing: 0.8,
          _webglAcceleration: false,
          _chainEntryId: id,
          _chainIndex: index,
          _prevInput: prev,
        })!;

      clearMotionVectorsState();
      try {
        render("moving", 0, previous);
        const still = render("still", 1, current);
        expect(render("still", 0, current)).toEqual(still);
        expect(render("moving", 1, current)).not.toEqual(still);

        render("moving", 1, null);
        expect(render("moving", 1, current)).toEqual(still);

        render(undefined, 0, previous);
        render("0", 0, null);
        expect(render(undefined, 1, current)).toEqual(still);
        expect(render(undefined, 0, current)).not.toEqual(still);
      } finally {
        clearMotionVectorsState();
      }
    },
  );

  it("renders visible output for a translated block using the new filter", () => {
    const width = 12;
    const height = 12;
    const previous = makeBuffer(width, height);
    const current = makeBuffer(width, height);

    drawBlock(previous, width, 2, 4, 3, [255, 255, 255, 255]);
    drawBlock(current, width, 4, 4, 3, [255, 255, 255, 255]);

    const input = makeFakeCanvas(width, height, current);
    const captured = runAndCapture(motionVectorsFilter.func, input, {
      ...motionVectorsFilter.defaults,
      display: "ARROWS",
      glyphMode: "ARROW",
      sourceMode: MOTION_SOURCE.RGB,
      _prevInput: previous,
    });

    expect(captured).not.toBeNull();

    let nonBackgroundPixels = 0;
    for (let i = 0; i < captured!.length; i += 4) {
      const isBackground =
        captured![i] === 12 && captured![i + 1] === 12 && captured![i + 2] === 14;
      if (!isBackground) nonBackgroundPixels += 1;
    }

    expect(nonBackgroundPixels).toBeGreaterThan(0);
  });

  it("renders separate channel-colored arrows in RGB split mode", () => {
    const width = 16;
    const height = 16;
    const previous = makeBuffer(width, height);
    const current = makeBuffer(width, height);

    drawBlock(previous, width, 3, 5, 3, [255, 0, 0, 255]);
    drawBlock(current, width, 5, 5, 3, [255, 0, 0, 255]);
    drawBlock(previous, width, 11, 8, 3, [0, 0, 255, 255]);
    drawBlock(current, width, 9, 8, 3, [0, 0, 255, 255]);

    const input = makeFakeCanvas(width, height, current);
    const captured = runAndCapture(motionVectorsFilter.func, input, {
      ...motionVectorsFilter.defaults,
      display: "RGB_SPLIT_ARROWS",
      glyphMode: "LINE",
      _prevInput: previous,
    });

    expect(captured).not.toBeNull();

    let redDominant = 0;
    let blueDominant = 0;
    for (let i = 0; i < captured!.length; i += 4) {
      if (captured![i] > 180 && captured![i] > captured![i + 2]) redDominant += 1;
      if (captured![i + 2] > 180 && captured![i + 2] > captured![i]) blueDominant += 1;
    }

    expect(redDominant).toBeGreaterThan(0);
    expect(blueDominant).toBeGreaterThan(0);
  });

  it("renders visible output in HSV split mode", () => {
    const width = 16;
    const height = 16;
    const previous = makeBuffer(width, height);
    const current = makeBuffer(width, height);

    drawBlock(previous, width, 4, 5, 4, [255, 0, 0, 255]);
    drawBlock(current, width, 6, 5, 4, [255, 80, 0, 255]);

    const input = makeFakeCanvas(width, height, current);
    const captured = runAndCapture(motionVectorsFilter.func, input, {
      ...motionVectorsFilter.defaults,
      display: "HSV_SPLIT_ARROWS",
      glyphMode: "LINE",
      _prevInput: previous,
    });

    expect(captured).not.toBeNull();

    let brightPixels = 0;
    for (let i = 0; i < captured!.length; i += 4) {
      if (captured![i] + captured![i + 1] + captured![i + 2] > 120) brightPixels += 1;
    }

    expect(brightPixels).toBeGreaterThan(0);
  });
});
