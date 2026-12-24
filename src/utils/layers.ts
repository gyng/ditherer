import type { FilterArea } from "@gyng/ditherer-filters";
import { drawFrame, drawSticker, paintOf, SHAPES, type Finish, type Shape } from "./bling";

/**
 * Paint and text that lie on the picture before the filters. Places and sizes are shares of the
 * picture, so that a layer looks the same at any scale: `x` and every size of its width, `y` of
 * its height.
 */
export type StrokeKind = "brush" | "eraser" | "line" | "box" | "sticker" | "frame";
export type Stroke = {
  kind: StrokeKind;
  color: string;
  size: number;
  /** x and y in turn. A line or a box has its two ends, and a sticker its middle. */
  points: number[];
  finish?: Finish;
  /** Of a sticker, or of those along a frame. */
  shape?: Shape;
  /** Of a sticker, in radians. */
  turn?: number;
};
type LayerBase = { id: string; x: number; y: number; hidden?: boolean; opacity?: number };
export type PaintLayer = LayerBase & { kind: "paint"; strokes: Stroke[] };
export type TextLayer = LayerBase & {
  kind: "text";
  text: string;
  color: string;
  finish?: Finish;
  size: number;
  font: TextFont;
};
/** Where filters of its own apply. The chain has those, marked with the id of this layer. */
export type AreaLayer = LayerBase & { kind: "area"; strokes: Stroke[] };
export type Layer = PaintLayer | TextLayer | AreaLayer;

export const MAX_LAYERS = 20;
/** The layer that "Bling it" makes, and makes again. */
export const BLING_ID = "bling";
export const FONTS = {
  sans: { label: "Sans", css: '700 1px "Geist", system-ui, sans-serif' },
  serif: { label: "Serif", css: "700 1px Georgia, serif" },
  mono: { label: "Mono", css: "700 1px ui-monospace, Menlo, Consolas, monospace" },
  impact: { label: "Impact", css: '400 1px Impact, "Arial Narrow Bold", sans-serif' },
  hand: { label: "Comic", css: '700 1px "Comic Sans MS", "Comic Neue", cursive' },
} as const;
export type TextFont = keyof typeof FONTS;
const LINE = 1.2;

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
const numberIn = (value: unknown, min: number, max: number, fallback: number) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;
const colorOf = (value: unknown) =>
  typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : "#000000";

const finishOf = (value: unknown): { finish?: Finish } =>
  value === "glitter" || value === "rainbow" ? { finish: value } : {};
const shapeOf = (value: unknown): Shape =>
  typeof value === "string" && Object.keys(SHAPES).includes(value) ? (value as Shape) : "star";

const KINDS: readonly unknown[] = ["brush", "eraser", "line", "box", "sticker", "frame"];
const validStroke = (value: unknown): Stroke[] => {
  if (!isRecord(value) || !KINDS.includes(value.kind) || !Array.isArray(value.points)) return [];
  const points = value.points.filter((point): point is number => Number.isFinite(point));
  if (points.length < 2 || points.length % 2) return [];
  return [
    {
      kind: value.kind as StrokeKind,
      color: colorOf(value.color),
      size: numberIn(value.size, 0.0005, 1, 0.01),
      points,
      ...finishOf(value.finish),
      ...(value.kind === "sticker" || value.kind === "frame"
        ? { shape: shapeOf(value.shape) }
        : {}),
      ...(typeof value.turn === "number" ? { turn: numberIn(value.turn, -7, 7, 0) } : {}),
    },
  ];
};

/** What can be read of saved layers. */
export const validLayers = (value: unknown): Layer[] => {
  if (!Array.isArray(value)) return [];
  const ids = new Set<string>();
  return value.slice(0, MAX_LAYERS).flatMap((entry: unknown): Layer[] => {
    if (!isRecord(entry)) return [];
    const id =
      typeof entry.id === "string" && entry.id && !ids.has(entry.id)
        ? entry.id
        : crypto.randomUUID();
    ids.add(id);
    const base = {
      id,
      x: numberIn(entry.x, -4, 4, 0),
      y: numberIn(entry.y, -4, 4, 0),
      ...(entry.hidden === true ? { hidden: true } : {}),
      ...(typeof entry.opacity === "number" ? { opacity: numberIn(entry.opacity, 0, 1, 1) } : {}),
    };
    if ((entry.kind === "paint" || entry.kind === "area") && Array.isArray(entry.strokes))
      return [{ ...base, kind: entry.kind, strokes: entry.strokes.flatMap(validStroke) }];
    if (entry.kind === "text" && typeof entry.text === "string")
      return [
        {
          ...base,
          kind: "text",
          text: entry.text.slice(0, 2000),
          color: colorOf(entry.color),
          ...finishOf(entry.finish),
          size: numberIn(entry.size, 0.005, 1, 0.1),
          font:
            typeof entry.font === "string" && Object.keys(FONTS).includes(entry.font)
              ? (entry.font as TextFont)
              : "sans",
        },
      ];
    return [];
  });
};

const paintStroke = (
  ctx: Context,
  { kind, color, size, points, finish, shape = "star", turn }: Stroke,
  width: number,
  height: number,
  glint: number,
) => {
  const at = (index: number) => [points[index] * width, points[index + 1] * height] as const;
  const last = points.length - 2;
  ctx.globalCompositeOperation = kind === "eraser" ? "destination-out" : "source-over";
  if (kind === "frame") {
    drawFrame(ctx, { shape, color, finish, size: size * width }, glint, width, height);
    return;
  }
  if (kind === "sticker") {
    const [x, y] = at(0);
    drawSticker(ctx, { shape, color, finish, x, y, size: size * width, turn }, glint, width);
    return;
  }
  ctx.strokeStyle = ctx.fillStyle = paintOf(ctx, color, finish, glint, width);
  ctx.lineWidth = Math.max(1, size * width);
  ctx.lineCap = "round";
  ctx.lineJoin = kind === "box" ? "miter" : "round";
  const [startX, startY] = at(0);
  const [endX, endY] = at(last);
  ctx.beginPath();
  if (kind === "box") {
    ctx.strokeRect(
      Math.min(startX, endX),
      Math.min(startY, endY),
      Math.abs(endX - startX),
      Math.abs(endY - startY),
    );
    return;
  }
  if (last === 0) {
    // A press without a move leaves a dot.
    ctx.arc(startX, startY, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  ctx.moveTo(startX, startY);
  // Curves through the middles, so that a fast stroke has no corners.
  for (let index = 2; index < last; index += 2) {
    const [x, y] = at(index);
    const [nextX, nextY] = at(index + 2);
    ctx.quadraticCurveTo(x, y, (x + nextX) / 2, (y + nextY) / 2);
  }
  ctx.lineTo(endX, endY);
  ctx.stroke();
};

type Painted = { canvas: HTMLCanvasElement; place: string };
const moves = ({ kind, finish }: Stroke) =>
  kind === "sticker" || kind === "frame" || (Boolean(finish) && kind !== "eraser");
/** Glitter or stickers show, so the layers change with time. */
export const layersMove = (layers: Layer[]) =>
  layers.some(
    (layer) =>
      !layer.hidden &&
      (layer.kind === "text"
        ? Boolean(layer.finish)
        : layer.kind === "paint" && layer.strokes.some(moves)),
  );

/** Strokes stay the same object until they are changed, so each is painted once. */
const painted = new WeakMap<Stroke[], Painted>();
let scratch: HTMLCanvasElement | null = null;

const paintLayer = (
  { strokes, x, y }: PaintLayer | AreaLayer,
  width: number,
  height: number,
  keep: boolean,
  glint: number,
) => {
  const known = painted.get(strokes);
  const place = [width, height, x, y, strokes.some(moves) ? glint : 0].join();
  if (known?.place === place) return known.canvas;
  const canvas = keep
    ? document.createElement("canvas")
    : (scratch ??= document.createElement("canvas"));
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  // Moved here, as a stroke may start outside the place the layer was moved to.
  ctx.translate(x * width, y * height);
  for (const stroke of strokes) paintStroke(ctx, stroke, width, height, glint);
  if (keep) painted.set(strokes, { canvas, place });
  return canvas;
};

const fontOf = ({ font, size }: TextLayer, width: number) =>
  FONTS[font].css.replace("1px", `${Math.max(1, size * width)}px`);

/**
 * Lays the layers over a picture. `changing` is for ones still being drawn, and `areas` shows
 * where those lie.
 */
export const drawLayers = (
  ctx: Context,
  layers: Layer[],
  {
    changing = false,
    glint = 0,
    areas = false,
  }: { changing?: boolean; glint?: number; areas?: boolean } = {},
) => {
  const { width, height } = ctx.canvas;
  for (const layer of layers) {
    if (layer.hidden || (layer.kind === "area" && !areas)) continue;
    ctx.save();
    ctx.globalAlpha = layer.kind === "area" ? 0.8 : (layer.opacity ?? 1);
    if (layer.kind === "text") {
      ctx.font = fontOf(layer, width);
      ctx.fillStyle = paintOf(ctx, layer.color, layer.finish, glint, width);
      ctx.textBaseline = "top";
      layer.text.split("\n").forEach((line, index) => {
        const down = layer.y * height + index * layer.size * width * LINE;
        if (layer.finish) {
          // Like the edge of a sticker, as glitter alone is hard to read on a picture.
          ctx.strokeStyle = "#ffffff";
          ctx.lineJoin = "round";
          ctx.lineWidth = layer.size * width * 0.14;
          ctx.strokeText(line, layer.x * width, down);
        }
        ctx.fillText(line, layer.x * width, down);
      });
    } else if (layer.strokes.length > 0) {
      // On a canvas of its own, as the eraser must not reach what lies below.
      const canvas = paintLayer(layer, width, height, !changing, glint);
      if (canvas) ctx.drawImage(canvas, 0, 0);
    }
    ctx.restore();
  }
};

let ruler: CanvasRenderingContext2D | null = null;
/** The box around a text, in shares of a picture of this shape. */
export const textBox = (layer: TextLayer, width: number, height: number) => {
  ruler ??= document.createElement("canvas").getContext("2d");
  const lines = layer.text.split("\n");
  let widest = 0;
  if (ruler) {
    ruler.font = fontOf(layer, width);
    for (const line of lines) widest = Math.max(widest, ruler.measureText(line).width);
  }
  return {
    x: layer.x,
    y: layer.y,
    width: widest / width,
    height: (lines.length * layer.size * width * LINE) / height,
  };
};

/** The topmost text at a place. */
export const textAt = (layers: Layer[], x: number, y: number, width: number, height: number) =>
  [...layers].reverse().find((layer): layer is TextLayer => {
    if (layer.kind !== "text" || layer.hidden) return false;
    const box = textBox(layer, width, height);
    return x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;
  });

/** Only what is on the picture before the filters. */
export const onPicture = (layers: Layer[]) => layers.filter(({ kind }) => kind !== "area");

const filterAreaOf = ({ id, x, y, opacity, strokes }: AreaLayer): FilterArea => ({
  id,
  x,
  y,
  ...(opacity === undefined ? {} : { opacity }),
  strokes: strokes.map(({ kind, size, points }) => ({ erase: kind === "eraser", size, points })),
});

const filterAreas = new WeakMap<AreaLayer, FilterArea>();
/** The areas that show, by id. Each stays the same object until its layer changes. */
export const areasOf = (layers: Layer[]) => {
  const areas = new Map<string, FilterArea>();
  for (const layer of layers) {
    if (layer.kind !== "area" || layer.hidden || layer.strokes.length === 0) continue;
    const area = filterAreas.get(layer) ?? filterAreaOf(layer);
    filterAreas.set(layer, area);
    areas.set(layer.id, area);
  }
  return areas;
};

export const layerName = (layer: Layer, layers: Layer[]) => {
  if (layer.kind === "text") return layer.text.trim().split("\n")[0] || "Empty text";
  if (layer.id === BLING_ID) return "Bling";
  const place = layers.filter(({ kind }) => kind === layer.kind).indexOf(layer) + 1;
  return `${layer.kind === "area" ? "Area" : "Paint"} ${place}`;
};
