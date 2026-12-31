import { t } from "@src/i18n";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useCalmFilter } from "context/useFilter";
import type { Finish, Shape } from "utils/bling";
import { findFilter } from "components/ChainList/randomLook";
import { MAX_CHAIN_LENGTH } from "reducers/filters";
import type { Tip } from "utils/brushes";
import type { Pattern } from "utils/ditherPattern";
import { addLayerImage, layerImage } from "utils/layerImages";
import { NO_SYMMETRY, repeated } from "utils/symmetry";
import { cutStroke, pieceOf, settle } from "utils/selection";
import { layersAt } from "utils/frames";
import { makeBling } from "./makeBling";
import { MOST_BRUSHES, readBrushes, storeBrushes, type SavedBrush } from "./savedBrushes";
import {
  BLING_ID,
  hasRoom,
  stacked,
  type Blend,
  type AreaLayer,
  type ImageLayer,
  type Layer,
  type PaintLayer,
  type Stroke,
  type TextLayer,
  nameFrom,
} from "utils/layers";

/** `area` paints where filters of their own apply. */
export type Tool =
  | "move"
  | "select"
  | Exclude<Stroke["kind"], "frame" | "cut" | "stamp">
  | "text"
  | "area";
export type SelectShape = "box" | "lasso";
/** The brush: its shape, and what the shape can be told. */
export type Brush = { tip: Tip; opacity: number; load: number; mix: number; density: number };
export type EraserTip = "round" | "soft" | "square" | "pixel";
/** Null colors every pixel. */
export type PencilPattern = Pattern | null;

/** Up to this wide, a picture is taken for pixel art. */
const SMALL = 128;
const MOST_PIXELS = 64;
const round = (value: number) => Math.round(value * 1e6) / 1e6;

/** What strokes go to. */
type Target = PaintLayer | AreaLayer;

/** Easy to see on most pictures. It is there to be replaced. */
const FIRST_FILTER = "Pixelate";

/** The colors of the chosen filter, or else of the last one that has a few. */
const paletteOf = (
  chain: { enabled: boolean; filter: { options?: Record<string, unknown> | undefined } }[],
  activeIndex: number,
): string[] => {
  const colorsOf = (index: number): string[] => {
    const entry = chain[index];
    if (!entry?.enabled) return [];
    const { palette } = (entry.filter.options ?? {}) as {
      palette?: { options?: { colors?: unknown } };
    };
    const colors = palette?.options?.colors;
    if (!Array.isArray(colors)) return [];
    return colors.flatMap((one) =>
      Array.isArray(one) && one.length >= 3
        ? [
            `#${one
              .slice(0, 3)
              .map((part) =>
                Math.min(255, Math.max(0, Math.round(Number(part) || 0)))
                  .toString(16)
                  .padStart(2, "0"),
              )
              .join("")}`,
          ]
        : [],
    );
  };
  for (const index of [activeIndex, ...chain.map((_, at) => chain.length - 1 - at)]) {
    const colors = colorsOf(index);
    if (colors.length > 0) return [...new Set(colors)].slice(0, 64);
  }
  return [];
};

const newPaint = (strokes: Stroke[]): PaintLayer => ({
  id: crypto.randomUUID(),
  kind: "paint",
  x: 0,
  y: 0,
  strokes,
});

/** Painting and writing on the picture: the tool in hand, and changes to the layers. */
export const useLayerTools = (
  picture: (CanvasImageSource & { width: number; height: number }) | null,
  /** Tells the person why nothing happened. */
  onSay: (message: string) => void,
) => {
  const { state, actions } = useCalmFilter();
  const { layers, chain, activeIndex, animation } = state;
  // Over a video the time chooses the frame, so all layers are listed and new ones are on every frame.
  const frame = animation && !state.video ? state.frame : null;
  /** Those of the frame that is chosen. */
  const visible = layersAt(layers, frame);
  const [onion, setOnion] = useState(true);
  /** From the first use of a pen, a finger moves the picture. Null while there was none. */
  const [fingersPan, setFingersPan] = useState<boolean | null>(null);
  const notePen = useCallback(() => setFingersPan((now) => now ?? true), []);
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
  const [brushes, setBrushes] = useState(readBrushes);
  const [eraserTip, setEraserTip] = useState<EraserTip>("round");
  const [pattern, setPattern] = useState<PencilPattern>(null);
  /** How many of the pixels a pattern colors. */
  const [shade, setShade] = useState(0.5);
  const [mirror, setMirror] = useState(NO_SYMMETRY);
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
  /** The corners of what is selected, as shares of the picture. */
  const [selection, setSelection] = useState<number[] | null>(null);
  const [selectShape, setSelectShape] = useState<SelectShape>("box");
  const [activeId, setActiveId] = useState<string | null>(null);
  /** Counts the texts begun, as each moves focus to its field. */
  const [writing, setWriting] = useState(0);
  // An area is chosen while its filters are, so that both always agree.
  const active =
    visible.find(({ id, kind }) => (areaId ? id === areaId : id === activeId && kind !== "area")) ??
    null;
  const isFull = !hasRoom(layers, animation ? state.frame : null);
  const canAddArea = !isFull && chain.length < MAX_CHAIN_LENGTH;
  const canBling = !isFull || layers.some(({ id }) => id === BLING_ID);
  const { chainSetActive } = actions;
  const setLayers = useCallback(
    (next: Layer[], draft = false) => {
      const added = next.find(
        ({ id, kind }) => kind === "area" && !layers.some((l) => l.id === id),
      );
      const first = added && findFilter(FIRST_FILTER);
      actions.setLayers(
        stacked(next),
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
  const source = state.video ?? picture;
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const layersRef = useRef(layers);
  layersRef.current = layers;
  const setLayersRef = useRef(setLayers);
  setLayersRef.current = setLayers;
  const palette = useMemo(() => paletteOf(chain, activeIndex), [chain, activeIndex]);
  const frameRef = useRef(frame);
  frameRef.current = frame;
  const pictureWidth = picture?.width ?? 1;
  const pictureHeight = picture?.height ?? 1;

  return useMemo(() => {
    const inPixels = tool === "pencil" || (tool === "eraser" && eraserTip === "pixel");
    const recolors = active?.kind === "text" && (tool === "text" || tool === "move");
    const add = (layer: Layer) => {
      setLayers([...layers, layer]);
      choose(layer.id);
    };
    const newOnFrame = (): PaintLayer => ({
      ...newPaint([]),
      ...(frame === null ? {} : { frame }),
    });
    /** Where a stroke goes: the chosen layer, or a new one if that takes no paint. */
    const paintTarget = (kind: Tool): Target | null => {
      if (kind === "area") {
        if (active?.kind === "area") return active;
        return canAddArea ? { ...newPaint([]), kind: "area" } : null;
      }
      if (active?.kind === "area" && kind === "eraser") return active;
      // The next bling would take away what is painted on the last.
      if (active?.kind === "paint" && (active.id !== BLING_ID || kind === "eraser")) return active;
      const top = [...visible].reverse().find(
        (layer): layer is PaintLayer =>
          layer.kind === "paint" &&
          // One that is on every frame has to be chosen.
          layer.frame === (frame ?? undefined) &&
          (layer.id !== BLING_ID || kind === "eraser"),
      );
      // There is nothing to rub out or smudge on a new one.
      if (kind === "eraser" || (kind === "brush" && brush.tip === "smudge") || isFull)
        return top ?? null;
      return top && frame !== null ? top : newOnFrame();
    };
    const withStroke = (target: Target, stroke: Stroke): Layer[] => {
      const added = repeated(stroke, target, mirror, pictureWidth / pictureHeight);
      const next = { ...target, hidden: false, strokes: [...target.strokes, ...added] };
      return layers.some(({ id }) => id === target.id)
        ? layers.map((layer) => (layer.id === target.id ? next : layer))
        : [...layers, next];
    };
    // One that was copied off the picture has no layer to go back to.
    const piece = active?.kind === "image" && (active.from || tool === "select") ? active : null;
    /** Puts down what is held, before something else begins. */
    const putDown = () => {
      setSelection(null);
      if (!layers.some((layer) => layer.kind === "image" && layer.from)) return;
      setLayers(settle(layers, pictureWidth / pictureHeight));
      if (piece?.from) setActiveId(piece.from);
    };
    const letGo = () => {
      putDown();
      if (piece && !piece.from) setActiveId(null);
    };
    const topPaint = [...visible]
      .reverse()
      .find((layer): layer is PaintLayer => layer.kind === "paint" && !layer.hidden);
    /** The chosen layer, or the topmost with paint, and the picture where that has none. */
    const takeOut = () => {
      if (!selection) return null;
      const layer = active?.kind === "paint" ? active : (topPaint ?? null);
      const take = (from: PaintLayer | null) => {
        const taken = pieceOf(selection, { layer: from, picture }, pictureWidth, pictureHeight);
        return taken && { taken, source: from };
      };
      return take(layer) ?? (layer && layer !== active ? take(null) : null);
    };
    const without = (points: number[], source: PaintLayer | null) =>
      source
        ? layers.map((layer) =>
            layer.id === source.id
              ? {
                  ...source,
                  strokes: [
                    ...source.strokes,
                    cutStroke(points, source, pictureWidth, pictureHeight),
                  ],
                }
              : layer,
          )
        : layers;
    const setToolAndPutDown = (next: Tool) => {
      if (next !== "select") putDown();
      setTool(next);
    };
    return {
      layers,
      visible,
      frame,
      open,
      setOpen: (next: boolean) => {
        if (!next) putDown();
        setOpen(next);
      },
      tool,
      setTool: setToolAndPutDown,
      selection,
      setSelection,
      selectShape,
      setSelectShape,
      piece,
      putDown: letGo,
      /** Lifts what is selected, as it is or as a copy. Null if nothing is there. */
      lift: (copy: boolean): { layers: Layer[]; piece: ImageLayer } | null => {
        const found = selection && !isFull ? takeOut() : null;
        if (!found || !selection) {
          onSay(isFull ? t("No room for another layer") : t("Nothing is painted there"));
          return null;
        }
        const { taken, source } = found;
        const lifted = source || frame === null ? taken : { ...taken, frame };
        const rest = copy ? layers : without(selection, source);
        const at = source ? rest.findIndex(({ id }) => id === source.id) + 1 : rest.length;
        return { layers: [...rest.slice(0, at), lifted, ...rest.slice(at)], piece: lifted };
      },
      canDelete:
        tool === "select" || tool === "move"
          ? Boolean(piece ?? (selection && (active ?? topPaint)) ?? active)
          : false,
      /** What is selected or held, or the layer that Move would move. */
      deletePiece: () => {
        if (selection) {
          const source = takeOut()?.source;
          if (source) setLayers(without(selection, source));
          else onSay(t("Nothing is painted there"));
          setSelection(null);
        } else if (active) setLayers(layers.filter(({ id }) => id !== active.id));
      },
      selectAll: () => {
        setLayers(settle(layers, pictureWidth / pictureHeight));
        if (piece?.from) setActiveId(piece.from);
        setTool("select");
        setSelectShape("box");
        setSelection([0, 0, 1, 0, 1, 1, 0, 1]);
      },
      /** The pixels of what is selected or held. */
      pieceToCopy: () => {
        // With the tools closed it is the result that is meant.
        const taken = open ? (piece ?? takeOut()?.taken) : null;
        return taken ? layerImage(taken.image) : null;
      },
      duplicatePiece: () => {
        if (!piece || isFull) return;
        const copy = {
          ...piece,
          id: crypto.randomUUID(),
          x: piece.x + 0.03,
          y: piece.y + (0.03 * pictureWidth) / pictureHeight,
        };
        // The first one goes down where it is.
        setLayers([...settle(layers, pictureWidth / pictureHeight), copy]);
        setActiveId(copy.id);
      },
      /** It stays a layer, in place of going back to where it came from. */
      keepPiece: () => {
        if (!piece) return;
        const alone = { ...piece };
        delete alone.from;
        setLayers(layers.map((layer) => (layer.id === piece.id ? alone : layer)));
        setTool("move");
      },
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
      /** The ones people keep, from the newest. */
      brushes,
      saveBrush: () => {
        const next = [{ ...brush, size: brushSize }, ...brushes].slice(0, MOST_BRUSHES);
        setBrushes(next);
        storeBrushes(next);
      },
      takeBrush: ({ size, ...saved }: SavedBrush) => {
        setBrush(saved);
        setBrushSize(size);
      },
      dropBrush: (index: number) => {
        const next = brushes.filter((_, at) => at !== index);
        setBrushes(next);
        storeBrushes(next);
      },
      eraserTip,
      setEraserTip,
      pattern,
      setPattern,
      shade,
      setShade,
      /** Of the filters, to paint in the same ones. */
      palette,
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
        setToolAndPutDown(next);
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
      preview: (next: Layer[] | null) => {
        if (next) setLayers(next, true);
        // The very same ones, as others would mean a change, which ends what is being drawn.
        else actions.setLayers(layers);
      },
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
        add(newOnFrame());
        if (tool === "text" || tool === "move" || tool === "area") setTool("brush");
      },
      addText: (x = 0.1, y = 0.1) => {
        if (isFull) return;
        const layer: TextLayer = {
          id: crypto.randomUUID(),
          kind: "text",
          x,
          y,
          text: t("Text"),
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
        const { id, width, height } = await addLayerImage(file, () => sourceRef.current === source);
        const now = layersRef.current;
        if (!hasRoom(now, frameRef.current)) return false;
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
      setBlend: (blend: Blend | null) => {
        if (!active) return;
        const next = { ...active, ...(blend ? { blend } : {}) };
        if (!blend) delete next.blend;
        setLayers(layers.map((layer) => (layer.id === active.id ? next : layer)));
      },
      /** On every frame, or only on this one. */
      setEveryFrame: (every: boolean) => {
        if (!active || frame === null) return;
        const next = { ...active, frame };
        if (every) delete (next as Layer).frame;
        setLayers(layers.map((layer) => (layer.id === active.id ? next : layer)));
      },
      onion,
      setOnion,
      fingersPan: fingersPan === true,
      hasPen: fingersPan !== null,
      setFingersPan,
      notePen,
      setAbove: (above: boolean) => {
        if (!active) return;
        const next = { ...active, ...(above ? { above } : {}) };
        if (!above) delete next.above;
        setLayers(layers.map((layer) => (layer.id === active.id ? next : layer)));
      },
      remove: (id: string) => setLayers(layers.filter((layer) => layer.id !== id)),
      /** Right above it, a little to the side so that both show. An area has filters, and stays one. */
      duplicate: (id: string) => {
        const at = layers.findIndex((layer) => layer.id === id);
        const layer = layers[at];
        if (!layer || layer.kind === "area" || isFull) return;
        const copy: Layer = {
          ...layer,
          id: crypto.randomUUID(),
          x: layer.x + 0.02,
          y: layer.y + 0.02,
          ...(layer.name ? { name: nameFrom(`${layer.name} copy`) } : {}),
        };
        if (copy.kind === "image") delete copy.from;
        setLayers([...layers.slice(0, at + 1), copy, ...layers.slice(at + 1)]);
        choose(copy.id);
      },
      /** Without a name it is called by what it is. */
      rename: (id: string, text: string) => {
        const name = nameFrom(text);
        setLayers(
          layers.map((layer) => {
            if (layer.id !== id || (layer.name ?? "") === name) return layer;
            const next: Layer = { ...layer, name };
            if (!name) delete next.name;
            return next;
          }),
        );
      },
      /** Counted from the bottom up. */
      move: (from: number, to: number) => {
        const list = [...visible];
        list.splice(to, 0, ...list.splice(from, 1));
        // Those of other frames stay where they are among them.
        const next = list[Symbol.iterator]();
        setLayers(layers.map((layer) => (visible.includes(layer) ? next.next().value! : layer)));
      },
    };
  }, [
    layers,
    onSay,
    visible,
    frame,
    onion,
    fingersPan,
    notePen,
    open,
    tool,
    selection,
    selectShape,
    picture,
    source,
    areaId,
    canAddArea,
    pointedId,
    choose,
    color,
    size,
    setSize,
    pixels,
    brush,
    brushSize,
    brushes,
    eraserTip,
    pattern,
    shade,
    palette,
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
