import type { FilterCanvas } from "../filters/types";
import { branchStart, joinBranch, sameTrack, type FilterBranch } from "./branch";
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
  // Bound the temporary surface by the union of painted stroke hulls. Quadratic
  // segments stay inside their control hull. Include caps and antialiasing.
  let left = width,
    top = height,
    right = 0,
    bottom = 0;
  for (const { erase, size, points } of strokes) {
    if (erase) continue;
    const pad = Math.max(1, size * width) / 2 + 2;
    for (let i = 0; i + 1 < points.length; i += 2) {
      const px = (points[i] + x) * width,
        py = (points[i + 1] + y) * height;
      left = Math.min(left, px - pad);
      top = Math.min(top, py - pad);
      right = Math.max(right, px + pad);
      bottom = Math.max(bottom, py + pad);
    }
  }
  left = Math.max(0, Math.floor(left));
  top = Math.max(0, Math.floor(top));
  const w = Math.max(1, Math.min(width, Math.ceil(right)) - left);
  const h = Math.max(1, Math.min(height, Math.ceil(bottom)) - top);
  const part = takePooledCanvas(w, h);
  const result = takePooledCanvas(width, height);
  const mask = contextOf(part);
  const context = contextOf(result);
  if (!mask || !context) {
    releasePooledCanvas(part);
    releasePooledCanvas(result);
    throw new Error("The canvas of an area could not be created.");
  }
  mask.save();
  mask.clearRect(0, 0, w, h);
  mask.translate(x * width - left, y * height - top);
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
  mask.drawImage(after as CanvasImageSource, -left, -top);
  mask.restore();
  context.save();
  context.clearRect(0, 0, width, height);
  context.drawImage(before as CanvasImageSource, 0, 0, width, height);
  context.globalAlpha = Math.min(1, Math.max(0, opacity));
  context.drawImage(part as CanvasImageSource, left, top);
  context.restore();
  releasePooledCanvas(part);
  return result;
};

type Step = { area?: FilterArea | undefined; branch?: FilterBranch | undefined };

/**
 * Follows a chain in and out of its areas and branches. The filters of one have to be next to
 * each other. Those of an area start from `source`, and the last one's result is laid over what
 * was there. A branch is a line beside the main one, and can lie inside an area.
 */
export const trackAreas = (chain: readonly Step[], source: FilterCanvas, useGL = true) => {
  let belowArea: FilterCanvas | null = null;
  let belowBranch: FilterCanvas | null = null;
  const sameArea = (one: number, other: number) => chain[one]?.area?.id === chain[other]?.area?.id;
  const sameBranch = (one: number, other: number) => sameTrack(chain[one], chain[other]);
  /** The last branch that starts from the picture of a place. */
  const wanted = new Map<number, number>();
  for (const [index, { branch }] of chain.entries()) {
    if (!branch || branch.from === "source" || (index > 0 && sameBranch(index, index - 1)))
      continue;
    const from = branchStart(chain, index);
    if (from !== index) wanted.set(from, index);
  }
  const held = new Map<number, FilterCanvas>();
  return {
    /** What the filter at this place works on. */
    enter: (index: number, canvas: FilterCanvas) => {
      const { area, branch } = chain[index] ?? {};
      let start = canvas;
      if (area && !(belowArea && sameArea(index, index - 1))) {
        belowArea = canvas;
        start = source;
      }
      const main = start;
      if (branch && !(belowBranch && sameBranch(index, index - 1))) {
        belowBranch = start;
        const from = branchStart(chain, index);
        if (branch.from === "source") start = source;
        else start = held.get(from) ?? start;
        if (wanted.get(from) === index) held.delete(from);
      }
      if (wanted.has(index)) held.set(index, main);
      return start;
    },
    /**
     * Lays a branch or an area that ends here over what is below. Null anywhere else. `spent`
     * is what waited below, and `between` a canvas that nobody has seen.
     */
    leave: (index: number, canvas: FilterCanvas) => {
      const { area, branch } = chain[index] ?? {};
      let result = canvas;
      const spent: FilterCanvas[] = [];
      let between: FilterCanvas | null = null;
      if (branch && belowBranch && !sameBranch(index, index + 1)) {
        result = joinBranch(belowBranch, canvas, branch, useGL);
        spent.push(belowBranch);
        belowBranch = null;
      }
      if (area && belowArea && !sameArea(index, index + 1)) {
        if (result !== canvas) between = result;
        result = layArea(belowArea, result, area);
        spent.push(belowArea);
        belowArea = null;
      }
      return spent.length > 0 ? { spent, between, canvas: result } : null;
    },
    /** What waits below the present area or branch, or for a later one, which must not be given back to the pool yet. */
    waiting: () => [belowArea, belowBranch, ...held.values()].filter((one) => one !== null),
  };
};
