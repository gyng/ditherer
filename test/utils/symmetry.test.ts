// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { Stroke } from "utils/layers";
import { NO_SYMMETRY, repeated } from "utils/symmetry";

const HOME = { x: 0, y: 0 };
const line = (points: number[], more: Partial<Stroke> = {}): Stroke => ({
  kind: "line",
  color: "#000000",
  size: 0.02,
  points,
  ...more,
});
const placesOf = (strokes: Stroke[]) =>
  strokes.map(({ points }) => points.map((point) => Math.round(point * 100) / 100));

describe("repeated", () => {
  it("leaves a stroke alone without symmetry", () => {
    const stroke = line([0.1, 0.2, 0.3, 0.2]);
    expect(repeated(stroke, HOME, NO_SYMMETRY, 1)).toEqual([stroke]);
  });

  it("turns in pixels, so that a circle stays round on a wide picture", () => {
    // Twice as wide as high: a quarter of the width is half of the height.
    const turned = repeated(line([0.75, 0.5]), HOME, { ...NO_SYMMETRY, turns: 4 }, 2);
    expect(placesOf(turned)).toEqual([
      [0.75, 0.5],
      [0.5, 1],
      [0.25, 0.5],
      [0.5, 0],
    ]);
  });

  it("goes by the picture, wherever the layer lies", () => {
    const all = repeated(
      line([0.1, 0.2]),
      { x: 0.1, y: 0.1 },
      { ...NO_SYMMETRY, across: true, turns: 2 },
      1,
    );
    expect(placesOf(all)).toEqual([
      [0.1, 0.2],
      [0.7, 0.6],
      [0.7, 0.2],
      [0.1, 0.6],
    ]);
  });

  it("keeps a turned box a closed shape", () => {
    const [, ...sides] = repeated(
      line([0.4, 0.4, 0.6, 0.5], { kind: "box" }),
      HOME,
      { ...NO_SYMMETRY, turns: 3 },
      1,
    );
    expect(sides).toHaveLength(8);
    const ends = sides.slice(0, 4).map(({ points }) => points);
    ends.forEach((side, index) => expect(side.slice(2)).toEqual(ends[(index + 1) % 4].slice(0, 2)));
  });

  it("brings what crosses an edge in at the other side, and at a corner in all four", () => {
    const tile = { ...NO_SYMMETRY, tile: true };
    expect(placesOf(repeated(line([0.4, 0.5, 0.6, 0.5]), HOME, tile, 1))).toHaveLength(1);
    expect(placesOf(repeated(line([0.9, 0.5, 1.1, 0.5]), HOME, tile, 1))).toEqual([
      [-0.1, 0.5, 0.1, 0.5],
      [0.9, 0.5, 1.1, 0.5],
    ]);
    expect(repeated(line([0.995, 0.995]), HOME, tile, 1)).toHaveLength(4);
  });
});
