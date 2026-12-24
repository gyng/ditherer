// @vitest-environment node
import { describe, expect, it } from "vitest";
import { validLayers, type Layer, type PaintLayer, type Stroke } from "utils/layers";
import { reframe, rescale } from "utils/reframe";

const OLD = { width: 100, height: 50 };
const stroke = (more: Partial<Stroke>): Stroke => ({
  kind: "brush",
  color: "#000000",
  size: 0.1,
  points: [0.5, 0.5],
  ...more,
});
const paint = (strokes: Stroke[], x = 0, y = 0): PaintLayer => ({
  id: "a",
  kind: "paint",
  x,
  y,
  strokes,
});
/** Where a stroke lies, and how wide it is, in pixels of the picture. */
const inPixels = (layer: PaintLayer, { width, height }: { width: number; height: number }) =>
  layer.strokes.map(({ points, size }) => [
    Math.round((layer.x + points[0]) * width),
    Math.round((layer.y + points[1]) * height),
    Math.round(size * width),
  ]);

describe("reframe", () => {
  it.each([
    ["a part", { left: 20, top: 10, width: 40, height: 20 }, [40, 20, 10]],
    ["a corner far from it", { left: 90, top: 45, width: 5, height: 5 }, [-30, -15, 10]],
    ["more than the picture", { left: -50, top: -25, width: 200, height: 100 }, [110, 55, 10]],
  ])("keeps strokes where they are in %s", (_, frame, place) => {
    const [layer] = reframe([paint([stroke({})], 0.1, 0.1)], OLD, frame);
    expect(inPixels(layer as PaintLayer, frame)).toEqual([place]);
    // Undo and a reload read them again.
    expect(validLayers(JSON.parse(JSON.stringify([layer])))).toEqual([layer]);
  });

  it("keeps the pixels of a pencil, and what a fill could reach", () => {
    const frame = { left: 10, top: 5, width: 50, height: 25 };
    const [layer] = reframe(
      [
        paint([
          stroke({ kind: "pencil", grid: [100, 50], size: 0.01 }),
          stroke({ kind: "fill", at: [0, 0] }),
        ]),
      ],
      OLD,
      frame,
    ) as PaintLayer[];
    const [pencil, fill] = layer.strokes;
    expect(pencil.grid).toEqual([50, 25]);
    expect(Math.round(pencil.size * 50)).toBe(1);
    // The old picture begins 10 pixels to the left, and is 100 wide.
    expect(fill.at!.map((share) => share * 50 + 0)).toEqual([-10, -5 * 2]);
    expect(fill.over).toEqual([2, 2]);
  });

  it("leaves a frame around the picture, and moves what else is on its layer", () => {
    const frame = { left: 50, top: 0, width: 50, height: 50 };
    const [layer] = reframe(
      [
        paint([
          stroke({ kind: "frame", shape: "star" }),
          stroke({ kind: "sticker", shape: "star" }),
        ]),
      ],
      OLD,
      frame,
    ) as PaintLayer[];
    expect([layer.x, layer.y]).toEqual([0, 0]);
    expect(layer.strokes[1].points).toEqual([0, 0.5]);
  });

  it("keeps the size of texts and pictures", () => {
    const text: Layer = {
      id: "t",
      kind: "text",
      text: "Hi",
      color: "#000000",
      size: 0.2,
      font: "sans",
      x: 0.5,
      y: 0,
    };
    const [moved] = reframe([text], OLD, { left: 50, top: 0, width: 50, height: 50 });
    expect(moved).toMatchObject({ size: 0.4, x: 0, y: 0 });
  });
});

it("stretches pictures along with a picture that is stretched", () => {
  const image: Layer = { id: "i", kind: "image", image: "x", x: 0, y: 0, size: 0.5, ratio: 1 };
  expect(rescale([image], OLD, { width: 200, height: 100 })).toEqual([image]);
  expect(rescale([image], OLD, { width: 100, height: 100 })).toMatchObject([{ ratio: 2 }]);
});
