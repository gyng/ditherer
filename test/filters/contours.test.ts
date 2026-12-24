// @vitest-environment node
import { describe, expect, it } from "vitest";
import { straighten, traceContours } from "../../packages/ditherer-filters/src/utils/contours";

const grid = (width: number, height: number, value: (x: number, y: number) => number) =>
  Float32Array.from({ length: width * height }, (_, i) => value(i % width, Math.floor(i / width)));
const ends = (line: number[]) => [line.slice(0, 2), line.slice(-2)];

describe("traceContours", () => {
  it("follows a disc as one closed line at its edge", () => {
    const disc = grid(24, 24, (x, y) => 8 - Math.hypot(x - 11.5, y - 11.5));
    const lines = traceContours(disc, 24, 24, 0);
    expect(lines).toHaveLength(1);
    const [start, end] = ends(lines[0]);
    expect(end).toEqual(start);
    for (let i = 0; i < lines[0].length; i += 2)
      expect(Math.hypot(lines[0][i] - 11.5, lines[0][i + 1] - 11.5)).toBeCloseTo(8, 0);
  });

  it("runs an open line from border to border", () => {
    const lines = traceContours(
      grid(10, 6, (x) => x),
      10,
      6,
      4.25,
    );
    expect(lines).toHaveLength(1);
    expect(lines[0].filter((_, i) => i % 2 === 0)).toEqual(Array(6).fill(4.25));
    expect([lines[0][1], lines[0].at(-1)].toSorted()).toEqual([0, 5]);
  });

  it("keeps separate shapes apart, also where only their corners touch", () => {
    const squares = grid(12, 12, (x, y) =>
      (x > 1 && x < 5 && y > 1 && y < 5) || (x >= 5 && x < 9 && y >= 5 && y < 9) ? 1 : 0,
    );
    const lines = traceContours(squares, 12, 12, 0.6);
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(ends(line)[0]).toEqual(ends(line)[1]);
  });

  it("finds nothing in a flat grid or one too small to cross", () => {
    expect(
      traceContours(
        grid(8, 8, () => 0.5),
        8,
        8,
        0.5,
      ),
    ).toEqual([]);
    expect(traceContours(new Float32Array([0, 1]), 2, 1, 0.5)).toEqual([]);
  });
});

describe("straighten", () => {
  it("drops points on a straight run and keeps the corners", () => {
    expect(straighten([0, 0, 1, 0.05, 2, 0, 3, 0, 3, 1, 3, 2], 0.2)).toEqual([0, 0, 3, 0, 3, 2]);
  });

  it("keeps a closed line closed", () => {
    const square = [0, 0, 2, 0, 4, 0, 4, 2, 4, 4, 2, 4, 0, 4, 0, 2, 0, 0];
    expect(straighten(square, 0.1)).toEqual([0, 0, 4, 0, 4, 4, 0, 4, 0, 0]);
  });
});
