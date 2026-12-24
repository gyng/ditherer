import { useCallback, useMemo, useState } from "react";
import { useCalmFilter } from "context/useFilter";
import { MAX_LAYERS, type Layer, type PaintLayer, type Stroke, type TextLayer } from "utils/layers";

export type Tool = "move" | Stroke["kind"] | "text";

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
  const [size, setSize] = useState(0.02);
  const [activeId, setActiveId] = useState<string | null>(null);
  /** Counts the texts begun, as each moves focus to its field. */
  const [writing, setWriting] = useState(0);
  const active = layers.find(({ id }) => id === activeId) ?? null;
  const isFull = layers.length >= MAX_LAYERS;
  const { setLayers } = actions;

  const change = useCallback(
    (id: string, next: Partial<Omit<TextLayer, "kind">> | Partial<Omit<PaintLayer, "kind">>) =>
      setLayers(
        layers.map((layer) => (layer.id === id ? ({ ...layer, ...next } as Layer) : layer)),
      ),
    [layers, setLayers],
  );

  return useMemo(() => {
    /** Where a stroke goes: the chosen layer, or a new one if that takes no paint. */
    const paintTarget = (kind: Stroke["kind"]) => {
      if (active?.kind === "paint") return active;
      const top = [...layers]
        .reverse()
        .find((layer): layer is PaintLayer => layer.kind === "paint");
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
        if (active?.kind === "text" && (tool === "text" || tool === "move"))
          change(active.id, { color: next });
      },
      addPaint: () => {
        const layer = newPaint([]);
        setLayers([...layers, layer]);
        setActiveId(layer.id);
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
          size: 0.12,
          font: "sans",
        };
        setLayers([...layers, layer]);
        setActiveId(layer.id);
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
  }, [layers, open, listOpen, tool, color, size, active, isFull, writing, change, setLayers]);
};

export type LayerTools = ReturnType<typeof useLayerTools>;
