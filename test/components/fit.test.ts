// @vitest-environment node
import { describe, expect, it } from "vitest";
import { fitCanvas, zoomPercent } from "components/Shell/fit";

const space = { width: 1000, height: 700 };

describe("fitCanvas", () => {
  it("grows crisp canvases by whole device pixels only", () => {
    expect(fitCanvas({ width: 300, height: 200 }, space, 1, true)).toEqual({
      width: 900,
      height: 600,
    });
    // 6.67 device pixels fit per canvas pixel on a 2x screen, so 6 are used.
    expect(fitCanvas({ width: 300, height: 200 }, space, 2, true)).toEqual({
      width: 900,
      height: 600,
    });
  });

  it("fills the space exactly when smoothing", () => {
    expect(fitCanvas({ width: 300, height: 200 }, space, 1, false).width).toBeCloseTo(1000);
  });

  it("shrinks large canvases to fit", () => {
    const { width, height } = fitCanvas({ width: 4000, height: 1000 }, space, 1, true);
    expect([width, height]).toEqual([1000, 250]);
  });

  it("has no size without an image or space", () => {
    expect(fitCanvas({ width: 0, height: 0 }, space, 1, true)).toEqual({ width: 0, height: 0 });
  });
});

describe("zoomPercent", () => {
  it("rounds to a whole percent", () => {
    expect(zoomPercent(512, 512)).toBe("100%");
    expect(zoomPercent(341.4, 512)).toBe("67%");
    expect(zoomPercent(1536, 512)).toBe("300%");
  });

  it("never says that something visible is at 0%", () => {
    expect(zoomPercent(20, 8000)).toBe("<1%");
  });
});
