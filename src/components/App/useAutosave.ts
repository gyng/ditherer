import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { FilterActions, FilterState } from "context/filterContextValue";
import {
  drawingOfTab,
  keepDrawing,
  listDrawings,
  readDrawing,
  setDrawingOfTab,
  type Drawing,
  type DrawingEntry,
} from "utils/drawings";
import { keepLayerImage, layerImageBlob } from "utils/layerImages";

/** As the page was opened. The app rewrites the address as soon as it runs. */
const START_HREF = window.location.href;
const WAIT_MS = 900;
const THUMB = 240;
/** Larger videos would fill the storage of the browser. */
const MOST_BYTES = 400e6;
/** A drawing from long ago is only in the list. */
const OFFER_MS = 14 * 24 * 3600e3;

const toBlob = (canvas: HTMLCanvasElement, type = "image/png", quality?: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

const copyOf = (source: HTMLCanvasElement, most = Number.POSITIVE_INFINITY) => {
  const scale = Math.min(1, most / Math.max(source.width, source.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(source.width * scale));
  canvas.height = Math.max(1, Math.round(source.height * scale));
  canvas.getContext("2d")?.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
};

/** The file of a video, or its frame when there is none to be had. */
const sourceOf = async (state: FilterState): Promise<Blob | null> => {
  const { video, inputImage } = state;
  if (video && !video.srcObject && video.currentSrc) {
    try {
      const blob = await (await fetch(video.currentSrc)).blob();
      if (blob.size <= MOST_BYTES) return blob;
    } catch {
      // Its frame will do.
    }
  }
  return inputImage ? toBlob(copyOf(inputImage as HTMLCanvasElement)) : null;
};

type AutosaveInputs = {
  state: FilterState;
  actionsRef: RefObject<FilterActions>;
  outputCanvasRef: RefObject<HTMLCanvasElement | null>;
  filename: string | null;
  /** Opens the file that lay under a drawing. */
  openFile: (file: File) => Promise<void>;
  forgetHistory: () => void;
};

/**
 * Keeps what is drawn, a moment after each change. A reload brings it back, and later visits
 * offer it. A picture with only filters on it is not kept, as the address has those.
 */
export const useAutosave = ({
  state,
  actionsRef,
  outputCanvasRef,
  filename,
  openFile,
  forgetHistory,
}: AutosaveInputs) => {
  const [offer, setOffer] = useState<DrawingEntry | null>(null);
  const [failed, setFailed] = useState(false);
  const idRef = useRef<string | null>(null);
  const restoringRef = useRef(false);
  const latestRef = useRef({ state, filename });
  latestRef.current = { state, filename };
  /** What the last file was made from, as making one again takes long. */
  const sourceRef = useRef<{ from: unknown; blob: Promise<Blob | null> } | null>(null);
  const pendingRef = useRef(false);
  const savingRef = useRef<Promise<void>>(Promise.resolve());

  const save = useCallback(() => {
    pendingRef.current = false;
    const run = async () => {
      const { state: now, filename: name } = latestRef.current;
      if (restoringRef.current || !now.inputImage) return;
      const id = (idRef.current ??= crypto.randomUUID());
      const project = actionsRef.current.exportState(now, { forUndo: true });
      const output = outputCanvasRef.current;
      const thumb = output?.width ? copyOf(output, THUMB) : null;
      const from = now.video ?? now.inputImage;
      if (sourceRef.current?.from !== from) sourceRef.current = { from, blob: sourceOf(now) };
      const source = await sourceRef.current.blob;
      if (!source || idRef.current !== id) return;
      const images: Record<string, Blob> = {};
      for (const layer of now.layers) {
        const blob = layer.kind === "image" ? await layerImageBlob(layer.image) : null;
        if (blob && layer.kind === "image") images[layer.image] = blob;
      }
      await keepDrawing({
        id,
        saved: Date.now(),
        name: name ?? "Drawing",
        href: window.location.href,
        project,
        scale: now.scale,
        outputScale: now.outputScale,
        source,
        images,
        thumbnail: thumb ? await toBlob(thumb, "image/webp", 0.8) : null,
      });
      setDrawingOfTab(id);
    };
    savingRef.current = savingRef.current.then(run).then(
      () => setFailed(false),
      (error: unknown) => {
        console.warn("Could not keep the drawing:", error);
        setFailed(true);
      },
    );
    return savingRef.current;
  }, [actionsRef, outputCanvasRef]);

  const { layers, layersDraft, chain, scale, outputScale, inputImage, video } = state;
  // A playing video has a new picture with each frame.
  const picture = video ?? inputImage;
  const isDrawing = layers.length > 0;
  const hadLayersRef = useRef(false);
  if (isDrawing) hadLayersRef.current = true;
  // Also once the last layer is removed, or it would come back with a reload.
  const isWorth = isDrawing || (hadLayersRef.current && idRef.current !== null);
  useEffect(() => {
    if (!isWorth || layersDraft || restoringRef.current) return;
    pendingRef.current = true;
    const timer = setTimeout(() => void save(), WAIT_MS);
    return () => clearTimeout(timer);
  }, [isWorth, layers, layersDraft, chain, scale, outputScale, picture, filename, save]);
  useEffect(() => {
    // The last chance on a phone, where a page is not told that it closes.
    const flush = () => {
      if (document.visibilityState === "hidden" && pendingRef.current) void save();
    };
    document.addEventListener("visibilitychange", flush);
    return () => document.removeEventListener("visibilitychange", flush);
  }, [save]);

  const restore = useCallback(
    async (drawing: Drawing) => {
      restoringRef.current = true;
      setOffer(null);
      try {
        await savingRef.current;
        await Promise.all(
          Object.entries(drawing.images).map(([id, blob]) => keepLayerImage(id, blob)),
        );
        await openFile(new File([drawing.source], drawing.name, { type: drawing.source.type }));
        idRef.current = drawing.id;
        setDrawingOfTab(drawing.id);
        const actions = actionsRef.current;
        actions.setScale(drawing.scale);
        actions.setOutputScale(drawing.outputScale);
        forgetHistory();
        actions.importState(drawing.project);
      } finally {
        restoringRef.current = false;
      }
    },
    [actionsRef, forgetHistory, openFile],
  );

  /** After a reload. False if there is nothing of this tab to go on with. */
  const restoreAtStart = useCallback(async () => {
    const id = drawingOfTab();
    const drawing = id ? await readDrawing(id) : null;
    if (drawing && drawing.href === START_HREF) {
      await restore(drawing);
      return true;
    }
    const [last] = await listDrawings();
    if (last && Date.now() - last.saved < OFFER_MS) setOffer(last);
    return false;
  }, [restore]);

  /** Leaves the last one in the list, and keeps what comes as another. */
  const startAnother = useCallback(() => {
    if (pendingRef.current) void save();
    void savingRef.current.then(() => {
      idRef.current = null;
    });
    hadLayersRef.current = false;
    setOffer(null);
    setDrawingOfTab(null);
  }, [save]);

  const open = useCallback(
    async (id: string) => {
      const drawing = await readDrawing(id);
      if (!drawing) return false;
      if (pendingRef.current) await save();
      await restore(drawing);
      return true;
    },
    [restore, save],
  );

  return {
    offer: isDrawing ? null : offer,
    dismissOffer: useCallback(() => setOffer(null), []),
    failed,
    open,
    restoreAtStart,
    startAnother,
  };
};
