import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useCalmFilter } from "context/useFilter";
import type { Finish, Shape } from "utils/bling";
import { findFilter } from "components/ChainList/randomLook";
import { MAX_CHAIN_LENGTH } from "reducers/filters";
import type { Tip } from "utils/brushes";
import { addLayerImage } from "utils/layerImages";
import { makeBling } from "./makeBling";
import {
  BLING_ID,
  MAX_LAYERS,
  onPicture,
  type AreaLayer,
  type ImageLayer,
  type Layer,
  type PaintLayer,
  type Stroke,
  type TextLayer,
} from "utils/layers";

/** `area` paints where filters of their own apply. */
export type Tool = "move" | Exclude<Stroke["kind"], "frame"> | "text" | "area";
/** The brush: its shape, and what the shape can be told. */
export type Brush = { tip: Tip; opacity: number; load: number; mix: number; density: number };
export type EraserTip = "round" | "soft" | "square" | "pixel";
export type Mirror = { across: boolean; down: boolean };

/** Up to this wide, a picture is taken for pixel art. */
const SMALL = 128;
const MOST_PIXELS = 64;
const round = (value: number) => Math.round(value * 1e6) / 1e6;

/** A stroke and its reflections in the middle lines of the picture. */
const reflected = (stroke: Stroke, target: Target, { across, down }: Mirror): Stroke[] => {
  const flip = (one: Stroke, axis: 0 | 1): Stroke => ({
    ...one,
    points: one.points.map((point, index) => {
      if (index % 2 !== axis) return point;
      const { grid, size } = one;
      // An even number of pixels lies more to one side of the pointer.
      const lean = grid && Math.round(size * grid[0]) % 2 === 0 ? 1 / grid[axis] : 0;
      return round(1 - 2 * (axis ? target.y : target.x) - point - lean);
    }),
    ...(one.turn === undefined ? {} : { turn: -one.turn }),
  });
  const sides = across ? [stroke, flip(stroke, 0)] : [stroke];
  return down ? [...sides, ...sides.map((one) => flip(one, 1))] : sides;
};

/** What strokes go to. */
type Target = PaintLayer | AreaLayer;

/** Easy to see on most pictures. It is there to be replaced. */
const FIRST_FILTER = "Pixelate";

const newPaint = (strokes: Stroke[]): PaintLayer => ({
  id: crypto.randomUUID(),
  kind: "paint",
  x: 0,
  y: 0,
  strokes,
});

/** Painting and writing on the picture: the tool in hand, and changes to the layers. */
export const useLayerTools = (picture: { width: number; height: number } | null) => {
  const { state, actions } = useCalmFilter();
  const { layers, chain, activeIndex } = state;
  const areaId = chain[activeIndex]?.area;
  const [open, setOpen] = useState(false);
  const [tool, setTool] = useState<Tool>("brush");
  const [color, setColor] = useState("#ff3b30");
  const [brushSize, setBrushSize] = useState(0.02);
  // Wide, as an area is filled rather than drawn.
  const [areaSize, setAreaSize] = useState(0.12);
  const [stickerSize, setStickerSize] = useState(0.18);
  /** Of the pencil, in pixels of the picture. */
  const [pixels, setPixels] = useState(1);
  const [brush, setBrush] = useState<Brush>({
    tip: "round",
    opacity: 1,
    load: 0.6,
    mix: 0.4,
    density: 0.5,
  });
  const [eraserTip, setEraserTip] = useState<EraserTip>("round");
  const [mirror, setMirror] = useState<Mirror>({ across: false, down: false });
  const [size, setSize] =
    tool === "sticker"
      ? [stickerSize, setStickerSize]
      : tool === "area"
        ? [areaSize, setAreaSize]
        : [brushSize, setBrushSize];
  const [finish, setFinish] = useState<Finish | null>(null);
  const [shape, setShape] = useState<Shape>("heart");
  /** The layer whose row the mouse is on. */
  const [pointedId, setPointedId] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  /** Counts the texts begun, as each moves focus to its field. */
  const [writing, setWriting] = useState(0);
  // An area is chosen while its filters are, so that both always agree.
  const active =
    layers.find(({ id, kind }) => (areaId ? id === areaId : id === activeId && kind !== "area")) ??
    null;
  const canAddArea = layers.length < MAX_LAYERS && chain.length < MAX_CHAIN_LENGTH;
  const isFull = layers.length >= MAX_LAYERS;
  const canBling = !isFull || layers.some(({ id }) => id === BLING_ID);
  const { chainSetActive } = actions;
  const setLayers = useCallback(
    (next: Layer[], draft = false) => {
      // They are laid over the result, so they are above the rest.
      const sorted = [...onPicture(next), ...next.filter(({ kind }) => kind === "area")];
      const added = next.find(
        ({ id, kind }) => kind === "area" && !layers.some((l) => l.id === id),
      );
      const first = added && findFilter(FIRST_FILTER);
      actions.setLayers(
        sorted,
        draft,
        first ? { id: added.id, displayName: FIRST_FILTER, filter: first.filter } : undefined,
      );
    },
    [layers, actions.setLayers],
  );
  const choose = useCallback(
    (id: string | null) => {
      const first = id ? chain.findIndex(({ area }) => area === id) : -1;
      if (first >= 0) {
        if (areaId !== id) chainSetActive(first);
        return;
      }
      setActiveId(id);
      if (areaId) chainSetActive(0);
    },
    [chain, areaId, chainSetActive],
  );

  const change = useCallback(
    (id: string, next: Partial<Omit<TextLayer, "kind">> | Partial<Omit<ImageLayer, "kind">>) =>
      setLayers(
        layers.map((layer) => (layer.id === id ? ({ ...layer, ...next } as Layer) : layer)),
      ),
    [layers, setLayers],
  );

  // A row that goes away under the mouse, as with Undo, does not say that the mouse left.
  const pointsAtNone = pointedId !== null && !layers.some(({ id }) => id === pointedId);
  useEffect(() => {
    if (pointsAtNone) setPointedId(null);
  }, [pointsAtNone]);
  /** Reading a picture takes a moment, and the layers can change meanwhile. */
  const layersRef = useRef(layers);
  layersRef.current = layers;
  const setLayersRef = useRef(setLayers);
  setLayersRef.current = setLayers;
  const pictureWidth = picture?.width ?? 1;
  const pictureHeight = picture?.height ?? 1;

  return useMemo(() => {
    const inPixels = tool === "pencil" || (tool === "eraser" && eraserTip === "pixel");
    const recolors = active?.kind === "text" && (tool === "text" || tool === "move");
    const add = (layer: Layer) => {
      setLayers([...layers, layer]);
      choose(layer.id);
    };
    /** Where a stroke goes: the chosen layer, or a new one if that takes no paint. */
    const paintTarget = (kind: Tool): Target | null => {
      if (kind === "area") {
        if (active?.kind === "area") return active;
        return canAddArea ? { ...newPaint([]), kind: "area" } : null;
      }
      if (active?.kind === "area" && kind === "eraser") return active;
      // The next bling would take away what is painted on the last.
      if (active?.kind === "paint" && (active.id !== BLING_ID || kind === "eraser")) return active;
      const top = [...layers]
        .reverse()
        .find(
          (layer): layer is PaintLayer =>
            layer.kind === "paint" && (layer.id !== BLING_ID || kind === "eraser"),
        );
      // There is nothing to rub out on a new one.
      if (kind === "eraser" || isFull) return top ?? null;
      return newPaint([]);
    };
    const withStroke = (target: Target, stroke: Stroke): Layer[] => {
      const added = reflected(stroke, target, mirror);
      const next = { ...target, hidden: false, strokes: [...target.strokes, ...added] };
      return layers.some(({ id }) => id === target.id)
        ? layers.map((layer) => (layer.id === target.id ? next : layer))
        : [...layers, next];
    };
    return {
      layers,
      open,
      setOpen,
      tool,
      setTool,
      areaId,
      canAddArea,
      pointed: layers.find(({ id }) => id === pointedId) ?? null,
      setPointedId,
      color,
      size,
      setSize,
      inPixels,
      /** The height of the picture as a share of its width. */
      shapeOfPicture: pictureHeight / pictureWidth,
      pixels,
      setPixels,
      brush,
      changeBrush: (next: Partial<Brush>) => setBrush((now) => ({ ...now, ...next })),
      eraserTip,
      setEraserTip,
      mirror,
      setMirror,
      /** One step larger or smaller. */
      resize: (by: 1 | -1) => {
        if (inPixels)
          setPixels((now) =>
            Math.min(MOST_PIXELS, Math.max(1, Math.round(now + by * (1 + now / 8)))),
          );
        else setSize((now) => Math.min(0.6, Math.max(0.002, now * (by > 0 ? 1.25 : 0.8))));
      },
      /** For a shortcut or the Menu, which work before the tools are open. */
      take: (next: Tool) => {
        setTool(next);
        setOpen(true);
      },
      active,
      choose,
      isFull,
      canBling,
      writing,
      change,
      paintTarget,
      withStroke,
      preview: (next: Layer[] | null) => setLayers(next ?? layers, next !== null),
      commit: (next: Layer[], id?: string) => {
        setLayers(next);
        // A new area is chosen as it is added.
        if (id && layers.some((layer) => layer.id === id)) choose(id);
        else if (id && next.some((layer) => layer.id === id && layer.kind !== "area")) choose(id);
      },
      /** Also recolors the chosen text. */
      setColor: (next: string) => {
        setColor(next);
        if (recolors) change(active.id, { color: next });
      },
      finish,
      setFinish: (next: Finish | null) => {
        setFinish(next);
        if (!recolors) return;
        const changed: TextLayer = { ...active, ...(next ? { finish: next } : {}) };
        if (!next) delete changed.finish;
        setLayers(layers.map((layer) => (layer.id === active.id ? changed : layer)));
      },
      shape,
      setShape,
      addFrame: () =>
        add(
          newPaint([
            {
              kind: "frame",
              color,
              size: stickerSize * 0.7,
              points: [0, 0],
              shape,
              ...(finish ? { finish } : {}),
            },
          ]),
        ),
      /** Stickers and a frame at random, in place of the last ones. */
      blingIt: () => {
        if (!canBling) return;
        const strokes = makeBling();
        const known = layers.some(({ id }) => id === BLING_ID);
        // In the place it has, as it may have been moved or put below others.
        setLayers(
          known
            ? layers.map((layer) =>
                layer.id === BLING_ID ? ({ ...layer, hidden: false, strokes } as Layer) : layer,
              )
            : [...layers, { ...newPaint(strokes), id: BLING_ID }],
        );
      },
      addPaint: () => {
        add(newPaint([]));
        if (tool === "text" || tool === "move" || tool === "area") setTool("brush");
      },
      addText: (x = 0.1, y = 0.1) => {
        if (isFull) return;
        const layer: TextLayer = {
          id: crypto.randomUUID(),
          kind: "text",
          x,
          y,
          text: "Text",
          color,
          ...(finish ? { finish } : {}),
          size: 0.12,
          font: "sans",
        };
        add(layer);
        setTool("text");
        setWriting((count) => count + 1);
      },
      /** Lays a picture in the middle, no larger than the one below. */
      addImage: async (file: Blob) => {
        const { id, width, height } = await addLayerImage(file);
        const now = layersRef.current;
        if (now.length >= MAX_LAYERS) return false;
        const most = Math.min(1, pictureWidth / width, pictureHeight / height);
        // Pixel art keeps whole pixels where it fits.
        const wide = (width * most) / pictureWidth;
        const tall = (height * most) / pictureHeight;
        const layer: ImageLayer = {
          id: crypto.randomUUID(),
          kind: "image",
          image: id,
          x: round((1 - wide) / 2),
          y: round((1 - tall) / 2),
          size: wide,
          ratio: height / width,
          ...(Math.max(width, height) <= SMALL ? { sharp: true } : {}),
        };
        setLayersRef.current([...now, layer]);
        setActiveId(layer.id);
        setTool("move");
        setOpen(true);
        return true;
      },
      remove: (id: string) => setLayers(layers.filter((layer) => layer.id !== id)),
      /** Counted from the bottom up. */
      move: (from: number, to: number) => {
        const next = [...layers];
        next.splice(to, 0, ...next.splice(from, 1));
        setLayers(next);
      },
    };
  }, [
    layers,
    open,
    tool,
    areaId,
    canAddArea,
    pointedId,
    choose,
    color,
    size,
    setSize,
    pixels,
    brush,
    eraserTip,
    mirror,
    pictureWidth,
    pictureHeight,
    stickerSize,
    finish,
    shape,
    active,
    isFull,
    canBling,
    writing,
    change,
    setLayers,
  ]);
};

export type LayerTools = ReturnType<typeof useLayerTools>;
