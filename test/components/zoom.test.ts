// @vitest-environment node
import { describe, expect, it } from "vitest";
import { clampZoom, glideZoom, zoomAt } from "components/Shell/useZoom";

const size = { width: 400, height: 200 };

describe("zoom", () => {
  it("keeps what is under the pointer in place", () => {
    const from = { factor: 2, x: 10, y: -20 };
    const point = { x: 90, y: 40 };
    const to = zoomAt(from, 5, point);
    expect((point.x - to.x) / to.factor).toBeCloseTo((point.x - from.x) / from.factor);
    expect((point.y - to.y) / to.factor).toBeCloseTo((point.y - from.y) / from.factor);
  });

  it("glides to exactly the size asked for, around the same point", () => {
    const from = { factor: 1.5, x: 10, y: -20 };
    const point = { x: 90, y: 40 };
    let zoom = from;
    const factors = [zoom.factor];
    while (zoom.factor !== 4 && factors.length < 200) {
      zoom = glideZoom(zoom, 4, point, 0.2);
      factors.push(zoom.factor);
    }
    expect(zoom.factor).toBe(4);
    expect(factors).toEqual([...factors].sort((a, b) => a - b));
    expect((point.x - zoom.x) / 4).toBeCloseTo((point.x - from.x) / from.factor);
  });

  it("stops panning at the picture's edges", () => {
    expect(clampZoom({ factor: 2, x: 900, y: -900 }, size, size)).toEqual({
      factor: 2,
      x: 200,
      y: -100,
    });
  });

  it("lets a picture of any size be moved, and keeps a part of it in view", () => {
    const small = { factor: 0.5, x: 30, y: 30 };
    expect(clampZoom(small, size, size, true)).toEqual(small);
    const far = clampZoom({ factor: 0.5, x: 900, y: -900 }, size, size, true);
    // Its left edge is 96 pixels inside the right edge of its space, and half its height shows.
    expect(far.x - (400 * 0.5) / 2).toBe(200 - 96);
    expect(far.y).toBe(-100);
  });

  it("stays under the pointer as it grows from the size that fits", () => {
    const square = { width: 200, height: 200 };
    const wide = { width: 800, height: 200 };
    const point = { x: -90, y: 60 };
    const next = zoomAt({ factor: 1, x: 0, y: 0 }, 2, point);
    expect(clampZoom(next, square, wide)).toEqual(next);
  });

  it("centers a picture that is smaller than its space", () => {
    expect(clampZoom({ factor: 0.5, x: 30, y: 30 }, size, size)).toEqual({
      factor: 0.5,
      x: 0,
      y: 0,
    });
  });
});
