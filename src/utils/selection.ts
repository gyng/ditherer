import { putLayerImage } from "./layerImages";
import { drawLayers, type ImageLayer, type Layer, type PaintLayer, type Stroke } from "./layers";
import { maskOf } from "./mask";

/** Whole pixels are taken up to this size, as they can be seen one by one. */
const SMALL = 512;
export const hasWholePixels = (width: number, height: number) => Math.max(width, height) <= SMALL;

/** What a selection takes from, and lies in: a paint layer, or the picture below all. */
type Source = { layer: PaintLayer | null; picture: CanvasImageSource | null };

/** A layer lies on whole pixels, wherever its place says. */
const placeOf = ({ x, y }: { x: number; y: number }, width: number, height: number) =>
  [Math.round(x * width) / width, Math.round(y * height) / height] as const;

/** The stroke that takes away what lies in a selection. */
export const cutStroke = (
  points: number[],
  layer: PaintLayer,
  width: number,
  height: number,
): Stroke => {
  const place = placeOf(layer, width, height);
  return {
    kind: "cut",
    color: "#000000",
    size: 0.01,
    points: points.map((point, index) => point - place[index % 2]),
    // By whole pixels, as they are taken, or their edges would not fit together again.
    grid: [width, height],
  };
};

/** The pixels in a selection as a layer of their own. Null if there are none. */
export const pieceOf = (
  points: number[],
  { layer, picture }: Source,
  width: number,
  height: number,
): ImageLayer | null => {
  const sharp = hasWholePixels(width, height);
  const mask = maskOf(points, width, height, true);
  if (!mask) return null;
  const { canvas, left, top } = mask;
  const context = canvas.getContext("2d");
  if (!context) return null;
  const whole = document.createElement("canvas");
  whole.width = width;
  whole.height = height;
  const under = whole.getContext("2d");
  if (!under) return null;
  if (layer) drawLayers(under, [{ ...layer, hidden: false, opacity: 1 }]);
  else if (picture) under.drawImage(picture, 0, 0, width, height);
  context.globalCompositeOperation = "source-in";
  context.drawImage(whole, -left, -top);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  if (!data.some((value, index) => index % 4 === 3 && value > 0)) return null;
  return {
    id: crypto.randomUUID(),
    kind: "image",
    image: putLayerImage(canvas),
    x: left / width,
    y: top / height,
    size: canvas.width / width,
    ratio: canvas.height / canvas.width,
    ...(sharp ? { sharp: true } : {}),
    ...(layer ? { from: layer.id } : {}),
    // It looks as it did where it was.
    ...(layer?.opacity === undefined ? {} : { opacity: layer.opacity }),
    ...(layer?.blend ? { blend: layer.blend } : {}),
    ...(layer?.above ? { above: true } : {}),
    ...(layer?.frame === undefined ? {} : { frame: layer.frame }),
  };
};

/** Puts pieces that were lifted off a layer back on it, where they are now. */
export const settle = (layers: Layer[], shape: number): Layer[] => {
  const pieces = layers.filter(
    (layer): layer is ImageLayer & { from: string } =>
      layer.kind === "image" && Boolean(layer.from),
  );
  if (pieces.length === 0) return layers;
  const isHome = ({ from }: { from: string }) =>
    layers.some(({ id, kind }) => id === from && kind === "paint");
  return layers.flatMap((layer): Layer[] => {
    if (layer.kind === "image" && layer.from) {
      if (isHome({ from: layer.from })) return [];
      // What it was taken from is gone, so it stays as it is.
      const alone = { ...layer };
      delete alone.from;
      return [alone];
    }
    if (layer.kind !== "paint") return [layer];
    const own = pieces.filter(({ from }) => from === layer.id);
    if (own.length === 0) return [layer];
    return [
      {
        ...layer,
        strokes: [...layer.strokes, ...own.map((piece) => stampOf(piece, layer, shape))],
      },
    ];
  });
};

/** `shape` is the width of the picture as a share of its height. */
const stampOf = (piece: ImageLayer, layer: PaintLayer, shape: number): Stroke => ({
  kind: "stamp",
  color: "#000000",
  size: piece.size,
  points: [
    piece.x + piece.size / 2 - layer.x,
    piece.y + (piece.size * piece.ratio * shape) / 2 - layer.y,
  ],
  // That of the layer applies to it again.
  opacity: Math.min(1, (piece.opacity ?? 1) / Math.max(0.01, layer.opacity ?? 1)),
  image: piece.image,
  ratio: piece.ratio,
  ...(piece.sharp ? { sharp: true } : {}),
  ...(piece.flip ? { flip: true } : {}),
  ...(piece.turn ? { turn: piece.turn } : {}),
});
