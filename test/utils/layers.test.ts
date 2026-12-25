import { settle } from "utils/selection";
import { describe, expect, it } from "vitest";
import {
  drawLayers,
  layerName,
  layersMove,
  validLayers,
  type Layer,
  type PaintLayer,
  type Stroke,
} from "utils/layers";

const paint = (id: string, more: Partial<PaintLayer> = {}): PaintLayer => ({
  id,
  kind: "paint",
  x: 0,
  y: 0,
  strokes: [{ kind: "brush", color: "#ff0000", size: 0.1, points: [0.5, 0.5] }],
  ...more,
});

describe("saved layers", () => {
  it("come back as they were", () => {
    const layers: Layer[] = [
      paint("a", { hidden: true, opacity: 0.5, name: "Sky" }),
      {
        id: "b",
        kind: "text",
        x: 0.1,
        y: 0.2,
        text: "Hi",
        color: "#00ff00",
        size: 0.1,
        font: "mono",
      },
    ];
    expect(validLayers(JSON.parse(JSON.stringify(layers)))).toEqual(layers);
  });

  it("keep their glitter and stickers, and drop finishes and shapes that do not exist", () => {
    const stroke = { color: "#ff0000", size: 0.1, points: [0.5, 0.5] };
    const strokes: Stroke[] = [
      { ...stroke, kind: "brush", finish: "glitter" },
      { ...stroke, kind: "sticker", shape: "heart", turn: 0.2 },
      { ...stroke, kind: "frame", shape: "bow", finish: "rainbow" },
    ];
    const layers = [paint("a", { strokes })];
    expect(validLayers(JSON.parse(JSON.stringify(layers)))).toEqual(layers);
    const odd = { ...stroke, kind: "sticker", shape: "toString", finish: "gold" };
    expect(validLayers([{ ...paint("a"), strokes: [odd] }])[0]).toEqual(
      paint("a", { strokes: [{ ...stroke, kind: "sticker", shape: "star" }] }),
    );
  });

  it("lose only what cannot be read", () => {
    const [layer, text] = validLayers([
      null,
      { kind: "picture" },
      paint("a", {
        strokes: [
          { kind: "brush", color: "url(x)", size: Number.NaN, points: [0.1, 0.2] },
          { kind: "brush", color: "#ff0000", size: 0.1, points: [0.1] },
          { kind: "spray", color: "#ff0000", size: 0.1, points: [0.1, 0.1] } as never,
        ],
      }),
      { id: "a", kind: "text", text: "Hi", font: "toString" },
    ]);
    expect(layer).toMatchObject({ id: "a", strokes: [{ color: "#000000", size: 0.01 }] });
    expect((layer as PaintLayer).strokes).toHaveLength(1);
    expect(text).toMatchObject({ text: "Hi", font: "sans", x: 0 });
    expect(text.id).not.toBe("a");
    expect(validLayers("nonsense")).toEqual([]);
  });
});

it("draws what is shown, at the size of the picture", () => {
  const canvas = Object.assign(document.createElement("canvas"), { width: 200, height: 100 });
  const ctx = canvas.getContext("2d")!;
  const drawn: unknown[][] = [];
  ctx.drawImage = (...args: unknown[]) => void drawn.push(args);
  drawLayers(ctx, [paint("a", { x: 0.1, y: 0.5 }), paint("b", { hidden: true })]);
  expect(drawn).toHaveLength(1);
  const [layer, x, y] = drawn[0] as [HTMLCanvasElement, number, number];
  // The canvas is its own, and goes where the layer is.
  expect([layer.width >= 200, layer.height >= 100, x, y]).toEqual([true, true, 20, 50]);
});

it("moves a layer without painting it again", () => {
  const canvas = Object.assign(document.createElement("canvas"), { width: 200, height: 100 });
  const ctx = canvas.getContext("2d")!;
  const drawn: unknown[][] = [];
  ctx.drawImage = (...args: unknown[]) => void drawn.push(args);
  const layer = paint("a", { x: 0.3 });
  drawLayers(ctx, [layer]);
  drawLayers(ctx, [{ ...layer, x: 0.4 }]);
  expect(drawn[1][0]).toBe(drawn[0][0]);
  expect((drawn[1][1] as number) - (drawn[0][1] as number)).toBe(20);
});

it("numbers the paint layers, and names a text by its first line", () => {
  const layers: Layer[] = [
    paint("a"),
    {
      id: "t",
      kind: "text",
      x: 0,
      y: 0,
      text: "One\nTwo",
      color: "#000000",
      size: 0.1,
      font: "sans",
    },
    paint("b"),
  ];
  expect(layers.map((layer) => layerName(layer, layers))).toEqual(["Paint 1", "One", "Paint 2"]);
});

it("moves only while glitter or stickers show", () => {
  const stroke = { color: "#ff0000", size: 0.1, points: [0.5, 0.5] };
  const sticker = paint("a", { strokes: [{ ...stroke, kind: "sticker", shape: "gem" }] });
  expect(layersMove([paint("a")])).toBe(false);
  expect(layersMove([sticker])).toBe(true);
  expect(layersMove([{ ...sticker, hidden: true }])).toBe(false);
});

it("reads brushes, pencils and pictures, and drops what makes no sense", () => {
  const oil = {
    kind: "brush",
    color: "#112233",
    size: 0.1,
    points: [0.1, 0.1, 0.2, 0.2],
    tip: "oil",
    pressure: [0.5, 1],
    seed: 7,
    load: 0.4,
    mix: 0.2,
  };
  const pencil = { kind: "pencil", color: "#112233", size: 0.1, points: [0, 0], grid: [16, 16] };
  const picture = { id: "p", kind: "image", x: 0, y: 0, image: "one", size: 0.5, ratio: 1.5 };
  const strokes = [
    oil,
    pencil,
    { ...oil, tip: "laser", pressure: [1] },
    { ...pencil, grid: undefined },
  ];
  const [layer, image] = validLayers([{ id: "a", kind: "paint", x: 0, y: 0, strokes }, picture]);
  const plain: Partial<typeof oil> = { ...oil };
  delete plain.tip;
  delete plain.pressure;
  expect("strokes" in layer && layer.strokes).toEqual([oil, pencil, plain]);
  expect(image).toEqual(picture);
});

it("keeps the size of a pencil, and holds points near the picture", () => {
  const stroke = { kind: "pencil", color: "#112233", size: 1 / 3600, grid: [3600, 1000] };
  const [layer] = validLayers([
    { id: "a", kind: "paint", x: 0, y: 0, strokes: [{ ...stroke, points: [0.5, 0.5, 1e9, 0.5] }] },
  ]);
  if (!("strokes" in layer)) throw new Error("no strokes");
  expect(Math.round(layer.strokes[0].size * 3600)).toBe(1);
  expect(layer.strokes[0].points).toEqual([0.5, 0.5, 64, 0.5]);
});

it("puts a piece back on the layer it was lifted off", () => {
  const home = paint("a", { x: 0.1, y: 0.2, opacity: 0.5 });
  const piece: Layer = {
    id: "p",
    kind: "image",
    image: "pixels",
    x: 0.5,
    y: 0.5,
    size: 0.2,
    ratio: 0.5,
    opacity: 0.5,
    turn: 1,
    from: "a",
  };
  const [layer, ...rest] = settle([home, { ...piece, hidden: true }], 2);
  expect(rest).toEqual([]);
  const stamp = (layer as PaintLayer).strokes.at(-1);
  expect(stamp).toMatchObject({ kind: "stamp", image: "pixels", size: 0.2, turn: 1, opacity: 1 });
  expect(stamp?.points[0]).toBeCloseTo(0.5);
  expect(stamp?.points[1]).toBeCloseTo(0.4);
  expect(validLayers(JSON.parse(JSON.stringify([layer])))).toEqual([layer]);
  // Its layer was deleted meanwhile.
  expect(settle([piece], 2)).toEqual([expect.not.objectContaining({ from: "a" })]);
});

it("keeps the size of a piece of one pixel on a large picture", () => {
  const piece: Layer = {
    id: "a",
    kind: "image",
    image: "b",
    x: 0.5,
    y: 0.5,
    size: 1 / 4096,
    ratio: 1,
  };
  expect(validLayers([piece])).toEqual([piece]);
});
