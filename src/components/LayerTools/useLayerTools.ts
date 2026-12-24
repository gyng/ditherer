import { useCallback, useMemo, useState } from "react";
import { useCalmFilter } from "context/useFilter";
import type { Finish, Shape } from "utils/bling";
import { makeBling } from "./makeBling";
import {
  BLING_ID,
  MAX_LAYERS,
  type Layer,
  type PaintLayer,
  type Stroke,
  type TextLayer,
} from "utils/layers";

export type Tool = "move" | Exclude<Stroke["kind"], "frame"> | "text";

const newPaint = (strokes: Stroke[]): PaintLayer => ({
  id: crypto.randomUUID(),
  kind: "paint",
  x: 0,
  y: 0,
  strokes,
});

/** Painting and writing on the picture: the tool in hand, and changes to the layers. */
export const useLayerTools = () => {
  const { state, actions } = useCalmFilter();
  const { layers } = state;
  const [open, setOpen] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [tool, setTool] = useState<Tool>("brush");
  const [color, setColor] = useState("#ff3b30");
  const [brushSize, setBrushSize] = useState(0.02);
  const [stickerSize, setStickerSize] = useState(0.18);
  const [size, setSize] =
    tool === "sticker" ? [stickerSize, setStickerSize] : [brushSize, setBrushSize];
  const [finish, setFinish] = useState<Finish | null>(null);
  const [shape, setShape] = useState<Shape>("heart");
  const [activeId, setActiveId] = useState<string | null>(null);
  /** Counts the texts begun, as each moves focus to its field. */
  const [writing, setWriting] = useState(0);
  const active = layers.find(({ id }) => id === activeId) ?? null;
  const isFull = layers.length >= MAX_LAYERS;
  const canBling = !isFull || layers.some(({ id }) => id === BLING_ID);
  const { setLayers } = actions;

  const change = useCallback(
    (id: string, next: Partial<Omit<TextLayer, "kind">> | Partial<Omit<PaintLayer, "kind">>) =>
      setLayers(
        layers.map((layer) => (layer.id === id ? ({ ...layer, ...next } as Layer) : layer)),
      ),
    [layers, setLayers],
  );

  return useMemo(() => {
    const recolors = active?.kind === "text" && (tool === "text" || tool === "move");
    const add = (layer: Layer) => {
      setLayers([...layers, layer]);
      setActiveId(layer.id);
    };
    /** Where a stroke goes: the chosen layer, or a new one if that takes no paint. */
    const paintTarget = (kind: Stroke["kind"]) => {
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
    const withStroke = (target: PaintLayer, stroke: Stroke): Layer[] => {
      const next = { ...target, hidden: false, strokes: [...target.strokes, stroke] };
      return layers.some(({ id }) => id === target.id)
        ? layers.map((layer) => (layer.id === target.id ? next : layer))
        : [...layers, next];
    };
    return {
      layers,
      open,
      setOpen,
      listOpen,
      setListOpen,
      tool,
      setTool,
      color,
      size,
      setSize,
      active,
      setActiveId,
      isFull,
      canBling,
      writing,
      change,
      paintTarget,
      withStroke,
      preview: (next: Layer[] | null) => setLayers(next ?? layers, next !== null),
      commit: (next: Layer[], id?: string) => {
        setLayers(next);
        if (id) setActiveId(id);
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
        if (tool === "text" || tool === "move") setTool("brush");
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
        setListOpen(true);
        setWriting((count) => count + 1);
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
    listOpen,
    tool,
    color,
    size,
    setSize,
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
