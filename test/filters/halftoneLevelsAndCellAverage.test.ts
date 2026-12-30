// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

// cloneCanvas(input) normally deep-copies; return the input so the single mock
// canvas serves as both the read source and the draw target (its 2d context is
// cached, so inputCtx === outputCtx and every draw call is captured in place).
vi.mock("utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("utils")>();
  return { ...actual, cloneCanvas: (input: HTMLCanvasElement) => input };
});

import halftone, { defaults as halftoneDefaults } from "filters/halftone";

type Pixel = readonly [number, number, number, number];
type Arc = { r: number };

const makeCanvas = (width: number, height: number, pixels: Pixel[]) => {
  const source = new Uint8ClampedArray(width * height * 4);
  pixels.forEach((p, i) => source.set(p, i * 4));
  const arcs: Arc[] = [];
  const ctx = {
    globalCompositeOperation: "source-over",
    getImageData: () => ({ data: new Uint8ClampedArray(source), width, height }),
    fillRect: () => {},
    beginPath: () => {},
    arc: (_cx: number, _cy: number, r: number) => {
      arcs.push({ r });
    },
    fill: () => {},
  };
  const canvas = {
    width,
    height,
    getContext: (type: string) => (type === "2d" ? ctx : null),
  } as unknown as HTMLCanvasElement;
  return { canvas, arcs };
};

// All channels have the same input in these fixtures. Their radii should
// agree regardless of drawing order or the CSS spelling of each color.
const dotRadius = (arcs: Arc[]): number => {
  expect(arcs).toHaveLength(3);
  expect(arcs.every((a) => a.r === arcs[0].r)).toBe(true);
  return arcs[0].r;
};

afterEach(() => vi.restoreAllMocks());

describe("Halftone dot levels", () => {
  // A flat mid-grey cell. The exposed `levels` slider must quantise the dot
  // tone: at levels=2 the mean (100) rounds down to 0 (no dot); at levels=32 it
  // rounds to a large radius. If `options.levels` were still ignored, both runs
  // would use the palette's fixed level count and produce identical radii.
  const flatGrey = (): Pixel[] => Array.from({ length: 16 }, () => [100, 100, 100, 255] as Pixel);

  const run = (levels: number) => {
    const { canvas, arcs } = makeCanvas(4, 4, flatGrey());
    halftone.func(canvas, {
      ...halftoneDefaults,
      size: 4,
      sizeMultiplier: 2,
      offset: 0,
      levels,
      _webglAcceleration: false,
    } as never);
    return dotRadius(arcs);
  };

  it("changes the dot radius when levels changes (nearest palette)", () => {
    // The default palette is `nearest`, whose getColor honours `levels`.
    const coarse = run(2); // 100 -> 0
    const fine = run(32); // 100 -> ~99
    expect(coarse).not.toBeCloseTo(fine, 3);
    expect(coarse).toBeCloseTo(0, 5);
    expect(fine).toBeGreaterThan(1);
  });

  it("rounds a half-level upward after averaging the whole cell", () => {
    const { canvas, arcs } = makeCanvas(
      6,
      6,
      Array.from(
        { length: 36 },
        (_, i) => [255 * (i % 2), 255 * (i % 2), 255 * (i % 2), 255] as const,
      ),
    );
    halftone.func(canvas, {
      ...halftoneDefaults,
      size: 6,
      levels: 2,
      _webglAcceleration: false,
    } as never);
    expect(dotRadius(arcs)).toBe(3);
  });

  it("keeps the encoded linear-light mean precise until choosing a dot size", () => {
    // The encoded mean of 63 and 64 is ~63.5, below the 63.75 boundary
    // for a 3-level dot. Rounding to 64 first would draw a half-size dot.
    const { canvas, arcs } = makeCanvas(2, 1, [
      [63, 63, 63, 255],
      [64, 64, 64, 255],
    ]);
    halftone.func(canvas, {
      ...halftoneDefaults,
      size: 2,
      levels: 3,
      _linearize: true,
      _webglAcceleration: false,
    } as never);
    expect(dotRadius(arcs)).toBe(0);
  });

  // A custom palette's getColor ignores a `levels` count, so the CPU quantiser
  // can't respond to the slider. To stay in lock-step with the GL backend
  // (which is forced to 256/passthrough for non-nearest palettes), the CPU must
  // ALSO pass through: changing levels must leave the dot radius unchanged.
  it("leaves the dot radius unchanged when levels changes (custom palette)", () => {
    const customPalette = { name: "custom", getColor: () => [255, 255, 255, 255], options: {} };
    const runCustom = (levels: number) => {
      const { canvas, arcs } = makeCanvas(4, 4, flatGrey());
      halftone.func(canvas, {
        ...halftoneDefaults,
        palette: customPalette,
        size: 4,
        sizeMultiplier: 2,
        offset: 0,
        levels,
        _webglAcceleration: false,
      } as never);
      return dotRadius(arcs);
    };
    expect(runCustom(2)).toBeCloseTo(runCustom(32), 6);
    expect(runCustom(2)).toBeCloseTo((100 / 255) * 4, 6);
  });
});

describe("Halftone cell averaging", () => {
  // 2x2 checkerboard forms a single grid cell whose block mean is 127.5. With
  // levels high enough to disable quantisation (nearest passes through at 256),
  // the red dot radius is meanR/255 * (size/2) * sizeMultiplier = 127.5/255*1*2
  // = 1.0. A centre point-sample would read pixel (1,1)=255 and yield 2.0, so
  // 1.0 proves the CPU derives the tone from the AVERAGE, not the centre.
  it("derives the dot tone from the cell mean, not the centre pixel", () => {
    const checker: Pixel[] = [
      [255, 255, 255, 255], // (0,0)
      [0, 0, 0, 255], // (1,0)
      [0, 0, 0, 255], // (0,1)
      [255, 255, 255, 255], // (1,1) — centre sample, distinct from the mean
    ];
    const { canvas, arcs } = makeCanvas(2, 2, checker);
    halftone.func(canvas, {
      ...halftoneDefaults,
      size: 2,
      sizeMultiplier: 2,
      offset: 0,
      levels: 256, // no quantisation -> radius reflects the raw mean
      _webglAcceleration: false,
    } as never);

    const r = dotRadius(arcs);
    expect(r).toBeCloseTo(1.0, 5); // == average (127.5)
    expect(r).toBeLessThan(1.5); // != centre point-sample (would be 2.0)
  });
});
