// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  duplicateFrame,
  endFrames,
  frameAt,
  insertFrame,
  layersAt,
  moveFrame,
  removeFrame,
  startFrames,
} from "utils/frames";
import type { Layer } from "utils/layers";

const paint = (id: string, frame?: number): Layer => ({
  id,
  kind: "paint",
  x: 0,
  y: 0,
  strokes: [],
  ...(frame === undefined ? {} : { frame }),
});
const LAYERS = [paint("all"), paint("a", 0), paint("b", 1), paint("c", 2)];
const seen = (layers: Layer[], count: number) =>
  Array.from({ length: count }, (_, frame) =>
    layersAt(layers, frame)
      .map(({ id }) => id)
      .join(" "),
  );

describe("frames", () => {
  it("shows a layer on its own frame, and the others on all", () => {
    expect(seen(LAYERS, 3)).toEqual(["all a", "all b", "all c"]);
    expect(layersAt(LAYERS, null)).toBe(LAYERS);
    expect(layersAt(LAYERS, 1)).toBe(layersAt(LAYERS, 1));
  });

  it("adds, takes away and moves them with what is on them", () => {
    expect(seen(insertFrame(LAYERS, 1), 4)).toEqual(["all a", "all", "all b", "all c"]);
    expect(seen(removeFrame(LAYERS, 1), 2)).toEqual(["all a", "all c"]);
    expect(seen(moveFrame(LAYERS, 0, 2), 3)).toEqual(["all b", "all c", "all a"]);
    expect(seen(moveFrame(LAYERS, 2, 0), 3)).toEqual(["all c", "all a", "all b"]);
  });

  it("duplicates one as layers of their own", () => {
    const layers = duplicateFrame(LAYERS, 1);
    expect(layersAt(layers, 1).map(({ id }) => id)).toEqual(["all", "b"]);
    expect(layersAt(layers, 2)).toHaveLength(2);
    expect(new Set(layers.map(({ id }) => id)).size).toBe(5);
    expect(layersAt(layers, 3).map(({ id }) => id)).toEqual(["all", "c"]);
  });

  it("begins with what is painted, and ends with what shows", () => {
    const started = startFrames([paint("a"), { ...paint("b"), kind: "area" } as Layer]);
    expect(seen(started, 2)).toEqual(["a b", "b"]);
    expect(endFrames(LAYERS, 2)).toEqual([paint("all"), paint("c")]);
  });

  it("finds the frame of an exported time, whatever the rate", () => {
    for (const fps of [7, 8, 12, 24, 30])
      expect(
        Array.from({ length: 20 }, (_, index) => frameAt({ frames: 20, fps }, index / fps)),
      ).toEqual(Array.from({ length: 20 }, (_, index) => index));
    expect(frameAt({ frames: 4, fps: 8 }, 0.5)).toBe(0);
  });
});

it("keeps frame boundaries rounded to microseconds by the video exporter", () => {
  for (const fps of [12, 24, 30]) {
    const animation = { fps, frames: 6 };
    for (let index = 1; index <= 6; index++) {
      const seconds = Math.round((index * 1e6) / fps) / 1e6;
      expect(frameAt(animation, seconds)).toBe(index % 6);
      expect(frameAt(animation, seconds - 0.001)).toBe(index - 1);
    }
  }
});
