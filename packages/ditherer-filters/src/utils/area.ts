import type { FilterCanvas } from "../filters/types";
import { releasePooledCanvas, takePooledCanvas } from "./index";

/** A line drawn with a round brush. Widths are shares of the picture's width. */
export interface AreaStroke {
  /** Takes away from the area instead. */
  erase?: boolean;
  size: number;
  /** x and y in turn, as shares of the picture's width and height. */
  points: number[];
}

/** A painted part of the picture that has filters of its own. */
export interface FilterArea {
  id: string;
  strokes: readonly AreaStroke[];
  /** How far the whole area has been moved. */
  x?: number;
  y?: number;
  /** From 0, which hides it, to 1. */
  opacity?: number;
}

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
const contextOf = (canvas: FilterCanvas) =>
  canvas.getContext("2d", { willReadFrequently: true }) as Context | null;

/** A line through the middles of its points, so that a fast one has no corners. */
export const traceStroke = (
  ctx: Context,
  points: readonly number[],
  width: number,
  height: number,
) => {
  const last = points.length - 2;
  const at = (index: number) => [points[index] * width, points[index + 1] * height] as const;
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.beginPath();
  const [startX, startY] = at(0);
  if (last === 0) {
    // A press without a move leaves a dot.
    ctx.arc(startX, startY, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  ctx.moveTo(startX, startY);
  for (let index = 2; index < last; index += 2) {
    const [x, y] = at(index);
    const [nextX, nextY] = at(index + 2);
    ctx.quadraticCurveTo(x, y, (x + nextX) / 2, (y + nextY) / 2);
  }
  ctx.lineTo(...at(last));
  ctx.stroke();
};

/** Lays the part of `after` that the area covers over `before`. The result is a new canvas. */
export const layArea = (
  before: FilterCanvas,
  after: FilterCanvas,
  { strokes, x = 0, y = 0, opacity = 1 }: FilterArea,
): FilterCanvas => {
  const { width, height } = after;
  const part = takePooledCanvas(width, height);
  const result = takePooledCanvas(width, height);
  const mask = contextOf(part);
  const context = contextOf(result);
  if (!mask || !context) {
    releasePooledCanvas(part);
    releasePooledCanvas(result);
    throw new Error("The canvas of an area could not be created.");
  }
  mask.save();
  mask.clearRect(0, 0, width, height);
  mask.translate(x * width, y * height);
  mask.fillStyle = mask.strokeStyle = "#000";
  for (const { erase, size, points } of strokes) {
    if (points.length < 2) continue;
    mask.globalCompositeOperation = erase ? "destination-out" : "source-over";
    mask.lineWidth = Math.max(1, size * width);
    traceStroke(mask, points, width, height);
  }
  mask.restore();
  mask.save();
  mask.globalCompositeOperation = "source-in";
  mask.drawImage(after as CanvasImageSource, 0, 0);
  mask.restore();
  context.save();
  context.clearRect(0, 0, width, height);
  context.drawImage(before as CanvasImageSource, 0, 0, width, height);
  context.globalAlpha = Math.min(1, Math.max(0, opacity));
  context.drawImage(part as CanvasImageSource, 0, 0);
  context.restore();
  releasePooledCanvas(part);
  return result;
};

/**
 * Follows a chain in and out of its areas. The filters of an area have to be next to each
 * other. They start from `source`, and the last one's result is laid over what was there.
 */
export const trackAreas = (
  chain: readonly { area?: FilterArea | undefined }[],
  source: FilterCanvas,
) => {
  let below: FilterCanvas | null = null;
  const areaAt = (index: number) => chain[index]?.area;
  return {
    /** What the filter at this place works on. */
    enter: (index: number, canvas: FilterCanvas) => {
      const area = areaAt(index);
      if (!area || (below && areaAt(index - 1)?.id === area.id)) return canvas;
      below = canvas;
      return source;
    },
    /** Lays an area that ends here over what is below. Null anywhere else. */
    leave: (index: number, canvas: FilterCanvas) => {
      const area = areaAt(index);
      if (!area || !below || areaAt(index + 1)?.id === area.id) return null;
      const before = below;
      below = null;
      return { before, canvas: layArea(before, canvas, area) };
    },
    /** What waits below the present area, which must not be given back to the pool yet. */
    below: () => below,
  };
};
