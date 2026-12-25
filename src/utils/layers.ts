import type { FilterArea } from "@gyng/ditherer-filters";
import {
  hasOwnColor,
  isClear,
  firstOf,
  flood,
  isTip,
  paintTip,
  pixelsOf,
  samplesOf,
  type Tip,
} from "./brushes";
import { layersAt } from "./frames";
import { layerImage } from "./layerImages";
import { ditherFill, ditherOf, type Dither } from "./ditherPattern";
import { maskOf } from "./mask";
import { smudge } from "./smudge";
import type { Bounds } from "./oilPaint";
import { drawFrame, drawSticker, paintOf, SHAPES, type Finish, type Shape } from "./bling";

/**
 * Paint and text that lie on the picture before the filters. Places and sizes are shares of the
 * picture, so that a layer looks the same at any scale: `x` and every size of its width, `y` of
 * its height.
 */
export type StrokeKind =
  | "brush"
  | "pencil"
  | "eraser"
  | "fill"
  | "line"
  | "box"
  | "sticker"
  | "frame"
  /** Takes away what lies in a shape. */
  | "cut"
  /** A piece that was moved: pixels from `layerImages`, with its middle at the point. */
  | "stamp";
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
  /** Of a brush or eraser. Plain round if there is none. */
  tip?: Tip;
  /** One for each point, from a pen. */
  pressure?: number[];
  opacity?: number;
  /** How a tip with chance in it falls. */
  seed?: number;
  /** Of oil: how much paint the brush holds, and how much it picks up. */
  load?: number;
  mix?: number;
  /** Of spray and chalk. */
  density?: number;
  /** Of a pencil: how many pixels the picture was wide and high. Its size is in those. */
  grid?: [number, number];
  /** Of a pencil: colors only some of the pixels. */
  dither?: Dither;
  /** Of a fill: where the layer lay, as it fills no more than the picture. */
  at?: [number, number];
  /** Of a fill: how large the picture was then, as a share of what it is now. */
  over?: [number, number];
  /** Of a stamp, as of an image layer. */
  image?: string;
  ratio?: number;
  sharp?: boolean;
  flip?: boolean;
};
/** How a layer mixes with what lies below it. */
export const BLENDS = {
  multiply: "Multiply",
  screen: "Screen",
  overlay: "Overlay",
  darken: "Darken",
  lighten: "Lighten",
  difference: "Difference",
  "color-dodge": "Dodge",
  "color-burn": "Burn",
  luminosity: "Luminosity",
  color: "Color",
} as const;
export type Blend = keyof typeof BLENDS;
type LayerBase = {
  id: string;
  x: number;
  y: number;
  hidden?: boolean;
  opacity?: number;
  /** Normal if there is none. */
  blend?: Blend;
  /** Drawn on the result, so that no filter changes it. */
  above?: boolean;
  /** Of an animation, the only one it is on. */
  frame?: number;
  /** What someone called it. */
  name?: string;
};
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
/** A picture on the picture, kept in `layerImages`. */
export type ImageLayer = LayerBase & {
  kind: "image";
  image: string;
  /** Its width, and its height as a share of that. */
  size: number;
  ratio: number;
  /** Small ones keep their pixels sharp. */
  sharp?: boolean;
  /** Around its middle, in radians. */
  turn?: number;
  /** Left and right are swapped. */
  flip?: boolean;
  /** The layer it was lifted off, and goes back to. */
  from?: string;
};
export type Layer = PaintLayer | TextLayer | AreaLayer | ImageLayer;

/** At once. An animation has as many for each frame, up to the second number. */
export const MAX_LAYERS = 20;
export const MOST_LAYERS = 300;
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

const KINDS: readonly unknown[] = [
  "brush",
  "pencil",
  "eraser",
  "fill",
  "line",
  "box",
  "sticker",
  "frame",
  "cut",
  "stamp",
];
const share = <Key extends string>(key: Key, value: unknown) =>
  (typeof value === "number" ? { [key]: numberIn(value, 0, 1, 0.5) } : {}) as {
    [key in Key]?: number;
  };
/** Far enough for a layer that was moved away, and never so far that a line takes for ever. */
const FARTHEST = 64;
const validStroke = (value: unknown): Stroke[] => {
  if (!isRecord(value) || !KINDS.includes(value.kind) || !Array.isArray(value.points)) return [];
  const points = value.points
    .filter((point): point is number => Number.isFinite(point))
    .map((point) => Math.min(FARTHEST, Math.max(-FARTHEST, point)));
  if (points.length < 2 || points.length % 2) return [];
  const pressure = Array.isArray(value.pressure)
    ? value.pressure.map((one) => numberIn(one, 0, 1, 1))
    : [];
  const [columns, rows] = Array.isArray(value.grid) ? value.grid : [];
  const hasGrid = columns >= 1 && rows >= 1 && columns <= 16384 && rows <= 16384;
  if (value.kind === "pencil" && !hasGrid) return [];
  if (value.kind === "stamp" && typeof value.image !== "string") return [];
  if (value.kind === "cut" && points.length < 6) return [];
  return [
    {
      kind: value.kind as StrokeKind,
      color: colorOf(value.color),
      // Of a pencil never less than a pixel, and never made more.
      size: numberIn(
        value.size,
        hasGrid ? 1 / columns : value.kind === "stamp" ? 0.00005 : 0.0005,
        value.kind === "stamp" ? 64 : 4,
        0.01,
      ),
      points,
      ...finishOf(value.finish),
      ...(isTip(value.tip) ? { tip: value.tip } : {}),
      ...(pressure.length === points.length / 2 ? { pressure } : {}),
      ...share("opacity", value.opacity),
      ...share("load", value.load),
      ...share("mix", value.mix),
      ...share("density", value.density),
      ...(Number.isInteger(value.seed) ? { seed: value.seed as number } : {}),
      ...(value.kind === "pencil" && ditherOf(value.dither)
        ? { dither: ditherOf(value.dither) as Dither }
        : {}),
      ...(value.kind === "stamp"
        ? {
            image: value.image as string,
            ratio: numberIn(value.ratio, 0.001, 1000, 1),
            ...(value.sharp === true ? { sharp: true } : {}),
            ...(value.flip === true ? { flip: true } : {}),
          }
        : {}),
      ...(hasGrid && /^(pencil|eraser|cut)$/.test(value.kind as string)
        ? { grid: [Math.round(columns), Math.round(rows)] as [number, number] }
        : {}),
      ...(value.kind === "sticker" || value.kind === "frame"
        ? { shape: shapeOf(value.shape) }
        : {}),
      ...(value.kind === "fill" && Array.isArray(value.at)
        ? {
            at: [
              numberIn(value.at[0], -FARTHEST, FARTHEST, 0),
              numberIn(value.at[1], -FARTHEST, FARTHEST, 0),
            ] as [number, number],
          }
        : {}),
      ...(value.kind === "fill" && Array.isArray(value.over)
        ? {
            over: [
              numberIn(value.over[0], 0, FARTHEST, 1),
              numberIn(value.over[1], 0, FARTHEST, 1),
            ] as [number, number],
          }
        : {}),
      ...(typeof value.turn === "number" ? { turn: numberIn(value.turn, -7, 7, 0) } : {}),
    },
  ];
};

export const MOST_NAME = 60;
export const nameFrom = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, MOST_NAME);

/** What can be read of saved layers. */
export const validLayers = (value: unknown): Layer[] => {
  if (!Array.isArray(value)) return [];
  const ids = new Set<string>();
  return value.slice(0, MOST_LAYERS).flatMap((entry: unknown): Layer[] => {
    if (!isRecord(entry)) return [];
    const id =
      typeof entry.id === "string" && entry.id && !ids.has(entry.id)
        ? entry.id
        : crypto.randomUUID();
    ids.add(id);
    const base = {
      id,
      x: numberIn(entry.x, -FARTHEST, FARTHEST, 0),
      y: numberIn(entry.y, -FARTHEST, FARTHEST, 0),
      ...(entry.hidden === true ? { hidden: true } : {}),
      ...(typeof entry.opacity === "number" ? { opacity: numberIn(entry.opacity, 0, 1, 1) } : {}),
      ...(typeof entry.blend === "string" && Object.keys(BLENDS).includes(entry.blend)
        ? { blend: entry.blend as Blend }
        : {}),
      ...(entry.above === true && entry.kind !== "area" ? { above: true } : {}),
      ...(Number.isInteger(entry.frame) && (entry.frame as number) >= 0 && entry.kind !== "area"
        ? { frame: entry.frame as number }
        : {}),
      ...(typeof entry.name === "string" && nameFrom(entry.name)
        ? { name: nameFrom(entry.name) }
        : {}),
    };
    if ((entry.kind === "paint" || entry.kind === "area") && Array.isArray(entry.strokes))
      return [{ ...base, kind: entry.kind, strokes: entry.strokes.flatMap(validStroke) }];
    if (entry.kind === "image" && typeof entry.image === "string")
      return [
        {
          ...base,
          kind: "image",
          image: entry.image,
          size: numberIn(entry.size, 0.00005, FARTHEST, 0.5),
          ratio: numberIn(entry.ratio, 0.001, 1000, 1),
          ...(entry.sharp === true ? { sharp: true } : {}),
          ...(entry.flip === true ? { flip: true } : {}),
          ...(typeof entry.turn === "number" ? { turn: numberIn(entry.turn, -7, 7, 0) } : {}),
          ...(typeof entry.from === "string" ? { from: entry.from } : {}),
        },
      ];
    if (entry.kind === "text" && typeof entry.text === "string")
      return [
        {
          ...base,
          kind: "text",
          text: entry.text.slice(0, 2000),
          color: colorOf(entry.color),
          ...finishOf(entry.finish),
          size: numberIn(entry.size, 0.0005, 8, 0.1),
          font:
            typeof entry.font === "string" && Object.keys(FONTS).includes(entry.font)
              ? (entry.font as TextFont)
              : "sans",
        },
      ];
    return [];
  });
};

/** Draws kept pixels around a middle, turned and swapped. */
const placeImage = (
  ctx: Context,
  { image, sharp, turn = 0, flip }: Pick<ImageLayer, "image" | "sharp" | "turn" | "flip">,
  x: number,
  y: number,
  width: number,
  height: number,
) => {
  const canvas = layerImage(image);
  if (!canvas) return;
  ctx.save();
  ctx.imageSmoothingEnabled = !sharp;
  ctx.imageSmoothingQuality = "high";
  // On whole pixels as long as it is upright, or every move would blur it.
  const [left, top] = [Math.round(x - width / 2), Math.round(y - height / 2)];
  if (turn === 0 && !flip) ctx.drawImage(canvas, left, top, width, height);
  else {
    ctx.translate(left + width / 2, top + height / 2);
    ctx.rotate(turn);
    if (flip) ctx.scale(-1, 1);
    ctx.drawImage(canvas, -width / 2, -height / 2, width, height);
  }
  ctx.restore();
};

/** The ids of all pixels the layers use. */
export const imagesOf = (layers: Layer[]) => [
  ...new Set(
    layers.flatMap((layer) => {
      if (layer.kind === "image") return [layer.image];
      return "strokes" in layer ? layer.strokes.flatMap(({ image }) => (image ? [image] : [])) : [];
    }),
  ),
];

/** How a layer is painted: the scale, and the part of the plane its canvas holds. */
type Place = { width: number; height: number; region: Bounds; glint: number; drawing: boolean };

let tipCanvas: HTMLCanvasElement | null = null;
/** A brush with a shape of its own is painted apart, so that it can be laid on as one. Gives the canvas it was painted on. */
const paintBrush = (ctx: CanvasRenderingContext2D, stroke: Stroke, place: Place) => {
  const { color, finish, tip } = stroke;
  const { width, height, region, glint, drawing } = place;
  const { left, top, columns, rows } = region;
  tipCanvas ??= document.createElement("canvas");
  tipCanvas.width = columns;
  tipCanvas.height = rows;
  const apart = tipCanvas.getContext("2d");
  if (!apart) return null;
  apart.translate(-left, -top);
  const readUnder = () => ({ data: ctx.getImageData(0, 0, columns, rows).data, bounds: region });
  paintTip(apart, stroke, width, height, readUnder, region, drawing);
  if (!hasOwnColor(tip) || finish) {
    apart.globalCompositeOperation = "source-in";
    apart.fillStyle = paintOf(apart, color, finish, glint, width);
    apart.fillRect(left, top, columns, rows);
  }
  layOn(ctx, stroke, tipCanvas);
  return tipCanvas;
};

const layOn = (
  ctx: CanvasRenderingContext2D,
  { opacity = 1, tip, kind }: Stroke,
  canvas: HTMLCanvasElement,
  x = 0,
  y = 0,
) => {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = opacity;
  // One wash over another gives a darker one.
  if (kind === "brush") ctx.globalCompositeOperation = isClear(tip) ? "multiply" : "source-over";
  ctx.drawImage(canvas, x, y);
  ctx.restore();
};

/** A painted stroke, cut to its size, and where that lies on the canvas of the layer. */
type Stamp = { canvas: HTMLCanvasElement; x: number; y: number; place: string };
/**
 * Brush strokes on a layer that glitters, as painting them afresh for each glint takes too long.
 * The ones used last are at the end.
 */
const stamps = new Map<Stroke, Stamp>();
/** In pixels, of four bytes each. */
const MOST_STAMPED = 40e6;

const stampOf = (stroke: Stroke, place: string) => {
  const stamp = stamps.get(stroke);
  if (stamp?.place !== place) return null;
  stamps.delete(stroke);
  stamps.set(stroke, stamp);
  return stamp;
};
const keepStamp = (
  stroke: Stroke,
  painted: HTMLCanvasElement,
  place: string,
  { width, height, region }: Place,
) => {
  const { points, size } = stroke;
  // Washes run and sprays scatter a little beyond the size.
  const around = size * width * 2 + 4;
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let index = 0; index < points.length; index += 2) {
    left = Math.min(left, points[index] * width);
    right = Math.max(right, points[index] * width);
    top = Math.min(top, points[index + 1] * height);
    bottom = Math.max(bottom, points[index + 1] * height);
  }
  const x = Math.max(0, Math.floor(left - around) - region.left);
  const y = Math.max(0, Math.floor(top - around) - region.top);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.min(region.columns, Math.ceil(right + around) - region.left) - x);
  canvas.height = Math.max(1, Math.min(region.rows, Math.ceil(bottom + around) - region.top) - y);
  canvas.getContext("2d")?.drawImage(painted, -x, -y);
  stamps.delete(stroke);
  stamps.set(stroke, { canvas, x, y, place });
  let total = 0;
  for (const { canvas: one } of stamps.values()) total += one.width * one.height;
  for (const [old, { canvas: one }] of stamps) {
    if (total <= MOST_STAMPED || old === stroke) break;
    total -= one.width * one.height;
    stamps.delete(old);
  }
};
const layStamp = (
  ctx: CanvasRenderingContext2D,
  stroke: Stroke,
  { canvas, x, y }: Stamp,
  { width, region, glint }: Place,
) => {
  if (!stroke.finish) {
    layOn(ctx, stroke, canvas, x, y);
    return;
  }
  // The shape stays, and what glitters in it does not.
  tipCanvas ??= document.createElement("canvas");
  tipCanvas.width = canvas.width;
  tipCanvas.height = canvas.height;
  const apart = tipCanvas.getContext("2d");
  if (!apart) return;
  apart.drawImage(canvas, 0, 0);
  const [left, top] = [region.left + x, region.top + y];
  apart.translate(-left, -top);
  apart.globalCompositeOperation = "source-in";
  apart.fillStyle = paintOf(apart, stroke.color, stroke.finish, glint, width);
  apart.fillRect(left, top, canvas.width, canvas.height);
  layOn(ctx, stroke, tipCanvas, x, y);
};

const paintPixels = (
  ctx: CanvasRenderingContext2D,
  { points, size, grid = [1, 1], color, dither }: Stroke,
  { width, height }: Place,
) => {
  const [columns, rows] = grid;
  const across = Math.max(1, Math.round(size * columns));
  if (dither) {
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = ditherFill(ctx, color, dither, width / columns, height / rows);
  }
  const left = (column: number) => Math.round((column / columns) * width);
  const top = (row: number) => Math.round((row / rows) * height);
  for (const [column, row] of pixelsOf(points, columns, rows)) {
    const [x, y] = [firstOf(column, across), firstOf(row, across)];
    const [startX, startY] = [left(x), top(y)];
    ctx.fillRect(
      startX,
      startY,
      Math.max(1, left(x + across) - startX),
      Math.max(1, top(y + across) - startY),
    );
  }
};

const isPlain = ({ kind, tip, pressure, opacity = 1, grid }: Stroke) =>
  (kind !== "brush" && kind !== "eraser") ||
  tip === "smudge" ||
  Boolean(grid) ||
  ((!tip || tip === "round") && !pressure && opacity >= 1);

const paintStroke = (ctx: CanvasRenderingContext2D, stroke: Stroke, place: Place) => {
  const { kind, color, size, points, finish, shape = "star", turn } = stroke;
  const { width, height, region, glint } = place;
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
  if (kind === "cut") {
    ctx.globalCompositeOperation = "destination-out";
    const { grid } = stroke;
    const mask = maskOf(points, ...(grid ?? [width, height]), Boolean(grid));
    if (!mask) return;
    const [columns, rows] = grid ?? [width, height];
    const [wide, high] = [width / columns, height / rows];
    ctx.imageSmoothingEnabled = !grid;
    const { canvas, left, top } = mask;
    ctx.drawImage(canvas, left * wide, top * high, canvas.width * wide, canvas.height * high);
    return;
  }
  if (kind === "stamp") {
    const { image = "", ratio = 1 } = stroke;
    const [x, y] = at(0);
    ctx.globalAlpha = stroke.opacity ?? 1;
    placeImage(ctx, { ...stroke, image }, x, y, size * width, size * width * ratio);
    ctx.globalAlpha = 1;
    return;
  }
  if (stroke.tip === "smudge") {
    const { left, top, columns, rows } = region;
    const radius = Math.max(1, (size * width) / 2);
    const picture = ctx.getImageData(0, 0, columns, rows);
    const steps = samplesOf(points, stroke.pressure, width, height, Math.max(1, radius * 0.12));
    smudge(picture, steps, radius, stroke.mix ?? 0.4, left, top);
    ctx.putImageData(picture, 0, 0);
    return;
  }
  if (kind === "fill") {
    const [x, y] = at(0);
    const { left, top, columns, rows } = region;
    const picture = ctx.getImageData(0, 0, columns, rows);
    const [atX, atY] = stroke.at ?? [0, 0];
    const [wide, high] = stroke.over ?? [1, 1];
    const within = {
      left: Math.round(-atX * width) - left,
      top: Math.round(-atY * height) - top,
      columns: Math.round(wide * width),
      rows: Math.round(high * height),
    };
    if (flood(picture, x - left, y - top, color, within)) ctx.putImageData(picture, 0, 0);
    return;
  }
  if (!isPlain(stroke)) {
    paintBrush(ctx, stroke, place);
    return;
  }
  ctx.strokeStyle = ctx.fillStyle = paintOf(ctx, color, finish, glint, width);
  if (stroke.grid) {
    paintPixels(ctx, stroke, place);
    return;
  }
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

type Painted = {
  canvas: HTMLCanvasElement;
  place: string;
};
const moves = ({ kind, finish, tip }: Stroke) =>
  kind === "sticker" ||
  kind === "frame" ||
  (Boolean(finish) && kind !== "eraser" && tip !== "smudge");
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
/** Lately painted strokes, for one that is drawn after them. The newest is last. */
const starts: (Painted & { strokes: Stroke[] })[] = [];
const MOST_STARTS = 4;
const startOf = (strokes: Stroke[], place: string) => {
  let best: (typeof starts)[number] | null = null;
  for (const start of starts)
    if (
      start.place === place &&
      start.strokes.length < strokes.length &&
      start.strokes.length > (best?.strokes.length ?? 0) &&
      start.strokes.every((stroke, index) => stroke === strokes[index])
    )
      best = start;
  return best;
};

/** Its canvas grows in steps of this share of the picture, and is seldom made anew. */
const STEP = 0.25;
const MOST_PICTURES = 6;
/** The part of the plane that has the strokes of a layer, and at least the picture itself. */
const regionOf = (
  { strokes, x, y }: PaintLayer | AreaLayer,
  width: number,
  height: number,
): Bounds => {
  let [left, top, right, bottom] = [0, 0, 1, 1];
  /** What fills need, as one begins where it was clicked. */
  const filled = [0, 0, 1, 1];
  const shape = width / height;
  for (const { kind, points, size: across, ratio = 1, at, over } of strokes) {
    const size = kind === "stamp" ? (across * Math.hypot(1, ratio)) / 2 : across;
    if (kind === "fill") {
      const [atX, atY] = at ?? [0, 0];
      const [wide, high] = over ?? [1, 1];
      left = Math.min(left, -atX);
      right = Math.max(right, wide - atX);
      top = Math.min(top, -atY);
      bottom = Math.max(bottom, high - atY);
      filled[0] = Math.min(filled[0], -atX);
      filled[1] = Math.min(filled[1], -atY);
      filled[2] = Math.max(filled[2], wide - atX);
      filled[3] = Math.max(filled[3], high - atY);
      continue;
    }
    if (kind === "frame") continue;
    for (let index = 0; index < points.length; index += 2) {
      left = Math.min(left, points[index] - size);
      right = Math.max(right, points[index] + size);
      top = Math.min(top, points[index + 1] - size * shape);
      bottom = Math.max(bottom, points[index + 1] + size * shape);
    }
  }
  const out = () => {
    left = Math.floor(left / STEP) * STEP;
    top = Math.floor(top / STEP) * STEP;
    right = Math.ceil(right / STEP) * STEP;
    bottom = Math.ceil(bottom / STEP) * STEP;
  };
  out();
  if ((right - left) * (bottom - top) > MOST_PICTURES) {
    // Then only around what shows, and it is painted again as the layer moves.
    [left, right] = [Math.max(left, -x), Math.min(right, 1 - x)];
    [top, bottom] = [Math.max(top, -y), Math.min(bottom, 1 - y)];
    const wide = Math.max(right, filled[2]) - Math.min(left, filled[0]);
    const high = Math.max(bottom, filled[3]) - Math.min(top, filled[1]);
    if (wide * high <= MOST_PICTURES) {
      [left, right] = [Math.min(left, filled[0]), Math.max(right, filled[2])];
      [top, bottom] = [Math.min(top, filled[1]), Math.max(bottom, filled[3])];
    }
    out();
  }
  const [startX, startY] = [Math.floor(left * width), Math.floor(top * height)];
  return {
    left: startX,
    top: startY,
    columns: Math.max(1, Math.ceil(right * width) - startX),
    rows: Math.max(1, Math.ceil(bottom * height) - startY),
  };
};

/** The strokes of a layer on a canvas of their own, and where that belongs in the picture. */
const paintLayer = (
  layer: PaintLayer | AreaLayer,
  width: number,
  height: number,
  keep: boolean,
  glint: number,
) => {
  const { strokes, x, y } = layer;
  const region = regionOf(layer, width, height);
  const { left, top, columns, rows } = region;
  const put = (canvas: HTMLCanvasElement) => ({
    canvas,
    left: left + Math.round(x * width),
    top: top + Math.round(y * height),
  });
  const known = painted.get(strokes);
  const still = [width, height, left, top, columns, rows].join();
  const firstMoving = strokes.findIndex(moves);
  const place = `${still},${firstMoving < 0 ? 0 : glint}`;
  if (known?.place === place) return put(known.canvas);
  const again = known?.place.startsWith(`${still},`) ? known : undefined;
  const canvas = keep
    ? (again?.canvas ?? document.createElement("canvas"))
    : (scratch ??= document.createElement("canvas"));
  canvas.width = columns;
  canvas.height = rows;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const how: Place = { width, height, region, glint, drawing: !keep };
  const paint = (from: number, to: number) => {
    ctx.save();
    ctx.translate(-left, -top);
    for (let index = from; index < to; index += 1) {
      const stroke = strokes[index];
      const stamps = firstMoving >= 0 && index >= firstMoving;
      if (!stamps || isPlain(stroke) || stroke.kind === "eraser") {
        paintStroke(ctx, stroke, how);
        continue;
      }
      const stamp = stampOf(stroke, still);
      if (stamp) {
        layStamp(ctx, stroke, stamp, how);
        continue;
      }
      const fresh = paintBrush(ctx, stroke, how);
      // One in hand is another with each move.
      if (fresh && keep) keepStamp(stroke, fresh, still, how);
    }
    ctx.restore();
  };
  const remember = (list: Stroke[], from: HTMLCanvasElement) => {
    starts.push({ strokes: list, canvas: from, place: still });
    if (starts.length > MOST_STARTS) starts.shift();
  };
  // All before the first that moves looks the same at any time.
  const fixed = firstMoving < 0 ? strokes.length : firstMoving;
  const last = strokes.length - 1;
  const start = startOf(strokes, still);
  if (start) ctx.drawImage(start.canvas, 0, 0);
  const from = start?.strokes.length ?? 0;
  // One is being drawn, or glitters, and what lies below it will be wanted again.
  const until = keep ? fixed : Math.min(fixed, last);
  if (until > from) {
    paint(from, until);
    // Reflections of the one in hand change as well, so what was found is the best there is.
    if (until < strokes.length && !start) remember(strokes.slice(0, until), cloneOf(canvas));
  }
  paint(Math.max(from, until), strokes.length);
  if (keep) {
    painted.set(strokes, { canvas, place });
    if (firstMoving < 0) remember(strokes, canvas);
  }
  return put(canvas);
};

const cloneOf = (source: HTMLCanvasElement) => {
  const canvas = document.createElement("canvas");
  canvas.width = source.width;
  canvas.height = source.height;
  canvas.getContext("2d")?.drawImage(source, 0, 0);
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
    ctx.globalCompositeOperation = layer.blend ?? "source-over";
    if (layer.kind === "text" && layer.finish && (layer.blend || (layer.opacity ?? 1) < 1)) {
      // Its edge and its middle mix with the picture as one.
      const whole = document.createElement("canvas");
      whole.width = width;
      whole.height = height;
      const plain: TextLayer = { ...layer, opacity: 1 };
      delete plain.blend;
      const context = whole.getContext("2d");
      if (context) drawLayers(context, [plain], { glint });
      ctx.drawImage(whole, 0, 0);
    } else if (layer.kind === "text") {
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
    } else if (layer.kind === "image") {
      const across = layer.size * width;
      const down = across * layer.ratio;
      placeImage(
        ctx,
        layer,
        layer.x * width + across / 2,
        layer.y * height + down / 2,
        across,
        down,
      );
    } else if (layer.strokes.length > 0) {
      // On a canvas of its own, as the eraser must not reach what lies below.
      const made = paintLayer(layer, width, height, !changing, glint);
      if (made) ctx.drawImage(made.canvas, made.left, made.top);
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

/** The box around a text or a picture. */
export const boxOf = (layer: TextLayer | ImageLayer, width: number, height: number) =>
  layer.kind === "text"
    ? textBox(layer, width, height)
    : {
        x: layer.x,
        y: layer.y,
        width: layer.size,
        height: (layer.size * layer.ratio * width) / height,
      };

/** The topmost text or picture at a place. */
export const objectAt = (layers: Layer[], x: number, y: number, width: number, height: number) =>
  [...layers].reverse().find((layer): layer is TextLayer | ImageLayer => {
    if ((layer.kind !== "text" && layer.kind !== "image") || layer.hidden) return false;
    const box = boxOf(layer, width, height);
    const turn = layer.kind === "image" ? (layer.turn ?? 0) : 0;
    if (turn) {
      // As if the picture were turned back.
      const [middleX, middleY] = [box.x + box.width / 2, box.y + box.height / 2];
      const [across, down] = [(x - middleX) * width, (y - middleY) * height];
      const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
      return (
        Math.abs(across * cos + down * sin) <= (box.width * width) / 2 &&
        Math.abs(down * cos - across * sin) <= (box.height * height) / 2
      );
    }
    return x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;
  });

/** For one more on this frame, or on the picture if there are none. */
export const hasRoom = (layers: Layer[], frame: number | null) =>
  layers.length < MOST_LAYERS && layersAt(layers, frame).length < MAX_LAYERS;

/** Only what is on the picture before the filters. */
export const onPicture = (layers: Layer[]) =>
  layers.filter(({ kind, above }) => kind !== "area" && !above);

/** What is drawn on the result. */
export const onResult = (layers: Layer[]) => layers.filter(({ above }) => above);

/** From the bottom up: the picture's own, then areas, which are laid over the result, then the rest. */
export const stacked = (layers: Layer[]) => [
  ...onPicture(layers),
  ...layers.filter(({ kind }) => kind === "area"),
  ...onResult(layers),
];

export const sameLayers = (one: Layer[], other: Layer[]) =>
  one.length === other.length && one.every((layer, index) => layer === other[index]);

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
  if (layer.name) return layer.name;
  if (layer.kind === "text") return layer.text.trim().split("\n")[0] || "Empty text";
  if (layer.id === BLING_ID) return "Bling";
  if (layer.kind === "image" && layer.from) return "Moved piece";
  const place = layers.filter(({ kind }) => kind === layer.kind).indexOf(layer) + 1;
  return `${{ area: "Area", paint: "Paint", image: "Image" }[layer.kind]} ${place}`;
};
