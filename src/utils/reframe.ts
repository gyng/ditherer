import type { Layer, Stroke } from "./layers";

type Size = { width: number; height: number };
/** Which part of a picture becomes the whole, in its pixels. It can reach beyond the picture. */
export type Frame = Size & { left: number; top: number };

const round = (value: number) => Math.round(value * 1e7) / 1e7;

/** Layers for a picture that was cropped or extended, so that each lies where it did. */
export const reframe = (layers: Layer[], from: Size, frame: Frame): Layer[] => {
  // What was a share of the old picture is a larger share of a smaller one.
  const across = from.width / frame.width;
  const down = from.height / frame.height;
  const left = frame.left / frame.width;
  const top = frame.top / frame.height;
  const strokeOf = (stroke: Stroke, shiftX: number, shiftY: number): Stroke => {
    const { points, size, grid, at, over = [1, 1] } = stroke;
    return {
      ...stroke,
      // It goes around the picture, whatever size that has.
      size: stroke.kind === "frame" ? size : size * across,
      points: points.map((point, index) =>
        round(index % 2 ? point * down - shiftY : point * across - shiftX),
      ),
      ...(grid
        ? {
            grid: [
              Math.max(1, Math.round(grid[0] / across)),
              Math.max(1, Math.round(grid[1] / down)),
            ] as [number, number],
          }
        : {}),
      ...(stroke.kind === "fill"
        ? {
            at: [
              round((at?.[0] ?? 0) * across - left + shiftX),
              round((at?.[1] ?? 0) * down - top + shiftY),
            ] as [number, number],
            // Up to the edges it had then.
            over: [round(over[0] * across), round(over[1] * down)] as [number, number],
          }
        : {}),
    };
  };
  return layers.map((layer): Layer => {
    // A frame lies around the picture where its layer does, so there the strokes move.
    const hasFrame = "strokes" in layer && layer.strokes.some(({ kind }) => kind === "frame");
    const [shiftX, shiftY] = hasFrame ? [left, top] : [0, 0];
    const place = {
      x: round(layer.x * across - left + shiftX),
      y: round(layer.y * down - top + shiftY),
    };
    if ("strokes" in layer)
      return {
        ...layer,
        ...place,
        strokes: layer.strokes.map((stroke) => strokeOf(stroke, shiftX, shiftY)),
      };
    return { ...layer, ...place, size: layer.size * across };
  });
};

/** Layers for a picture that was scaled. Only what goes by its width alone has to change. */
export const rescale = (layers: Layer[], from: Size, to: Size): Layer[] => {
  const stretch = to.height / from.height / (to.width / from.width);
  if (Math.abs(stretch - 1) < 1e-6) return layers;
  return layers.map((layer): Layer => {
    if (layer.kind === "image") return { ...layer, ratio: layer.ratio * stretch };
    if (!("strokes" in layer) || !layer.strokes.some(({ kind }) => kind === "stamp")) return layer;
    return {
      ...layer,
      strokes: layer.strokes.map((stroke) =>
        stroke.kind === "stamp" ? { ...stroke, ratio: (stroke.ratio ?? 1) * stretch } : stroke,
      ),
    };
  });
};

/** The part of a picture as one of its own. */
export const cutPicture = (
  picture: CanvasImageSource,
  frame: Frame,
  color: string | null,
): HTMLCanvasElement => {
  const canvas = document.createElement("canvas");
  canvas.width = frame.width;
  canvas.height = frame.height;
  const context = canvas.getContext("2d");
  if (!context) return canvas;
  if (color) {
    context.fillStyle = color;
    context.fillRect(0, 0, frame.width, frame.height);
  }
  context.drawImage(picture, -frame.left, -frame.top);
  return canvas;
};
