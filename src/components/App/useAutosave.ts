import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { FilterActions, FilterState } from "context/filterContextValue";
import {
  drawingOfTab,
  keepDrawing,
  listDrawings,
  noteUnsaved,
  readDrawing,
  setDrawingOfTab,
  withUnsaved,
  type Drawing,
  type DrawingEntry,
} from "utils/drawings";
import { isInstalled } from "@src/pwa/install";
import { imagesOf } from "utils/layers";
import { keepLayerImage, layerImageBlob } from "utils/layerImages";

/** As the page was opened. The app rewrites the address as soon as it runs. */
const START_HREF = window.location.href;
const isReload = () => {
  const [entry] = performance.getEntriesByType?.("navigation") ?? [];
  return (entry as PerformanceNavigationTiming | undefined)?.type === "reload";
};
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
  /** Opens the file that lay under a drawing, which was made at an address. */
  openFile: (file: File, href: string) => Promise<void>;
  forgetHistory: () => void;
  /** A slideshow changes the filters and the picture, and puts them back. */
  pausedRef: RefObject<boolean>;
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
  pausedRef,
}: AutosaveInputs) => {
  const [offer, setOffer] = useState<DrawingEntry | null>(null);
  const [failed, setFailed] = useState(false);
  const idRef = useRef<string | null>(null);
  /** When what this tab knows of the drawing was saved. */
  const knownRef = useRef<number | null>(null);
  const restoringRef = useRef(false);
  const latestRef = useRef({ state, filename });
  latestRef.current = { state, filename };
  /** What the last file was made from, as making one again takes long. */
  const sourceRef = useRef<{ from: unknown; blob: Promise<Blob | null> } | null>(null);
  /** Counts the changes, and how many of them are saved. */
  const changesRef = useRef(0);
  const savedRef = useRef(0);
  const isPending = useCallback(() => changesRef.current !== savedRef.current, []);
  const savingRef = useRef<Promise<void>>(Promise.resolve());

  const save = useCallback(() => {
    const run = async () => {
      const { state: now, filename: name } = latestRef.current;
      if (restoringRef.current || pausedRef.current || !now.inputImage) return;
      const changes = changesRef.current;
      const id = (idRef.current ??= crypto.randomUUID());
      const project = actionsRef.current.exportState(now, { forUndo: true });
      const output = outputCanvasRef.current;
      const thumb = output?.width ? copyOf(output, THUMB) : null;
      const from = now.video ?? now.inputImage;
      if (sourceRef.current?.from !== from) sourceRef.current = { from, blob: sourceOf(now) };
      const source = await sourceRef.current.blob;
      if (!source || idRef.current !== id) return;
      const images: Record<string, Blob> = {};
      for (const image of imagesOf(now.layers)) {
        const blob = await layerImageBlob(image);
        if (blob) images[image] = blob;
      }
      const drawing = {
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
      };
      const keptId = await keepDrawing(drawing, knownRef.current);
      if (idRef.current !== id) return;
      idRef.current = keptId;
      knownRef.current = drawing.saved;
      setDrawingOfTab(keptId);
      savedRef.current = changes;
      // Or the browser may delete them when space is short. Some ask, which an installed app may.
      if (isInstalled()) void navigator.storage?.persist?.().catch(() => {});
      if (!isPending()) noteUnsaved(null);
    };
    savingRef.current = savingRef.current.then(run).then(
      () => setFailed(false),
      (error: unknown) => {
        console.warn("Could not keep the drawing:", error);
        setFailed(true);
      },
    );
    return savingRef.current;
  }, [actionsRef, outputCanvasRef, pausedRef, isPending]);

  const { layers, layersDraft, chain, scale, outputScale, inputImage, video } = state;
  // A playing video has a new picture with each frame.
  const picture = video ?? inputImage;
  const isDrawing = layers.length > 0;
  const hadLayersRef = useRef(false);
  if (isDrawing) hadLayersRef.current = true;
  // Also once the last layer is removed, or it would come back with a reload.
  const isWorth = isDrawing || (hadLayersRef.current && idRef.current !== null);
  useEffect(() => {
    if (!isWorth || layersDraft || restoringRef.current || pausedRef.current) return;
    changesRef.current += 1;
    // Until it is kept once there is nothing that a quick reload could add to.
    const timer = setTimeout(() => void save(), idRef.current ? WAIT_MS : 0);
    return () => clearTimeout(timer);
  }, [
    isWorth,
    state.animation,
    layers,
    layersDraft,
    chain,
    scale,
    outputScale,
    picture,
    filename,
    save,
    pausedRef,
  ]);
  useEffect(() => {
    // The last chance on a phone, where a page is not told that it closes.
    const flush = () => {
      if (document.visibilityState !== "hidden" || !isPending() || pausedRef.current) return;
      const { state: now } = latestRef.current;
      const id = idRef.current;
      // Saving takes longer than a page has that goes away.
      if (id)
        noteUnsaved({
          id,
          project: actionsRef.current.exportState(now, { forUndo: true }),
          scale: now.scale,
          outputScale: now.outputScale,
        });
      void save();
    };
    document.addEventListener("visibilitychange", flush);
    return () => document.removeEventListener("visibilitychange", flush);
  }, [save, actionsRef, pausedRef, isPending]);

  const restore = useCallback(
    async (drawing: Drawing) => {
      restoringRef.current = true;
      setOffer(null);
      try {
        await savingRef.current;
        await Promise.all(
          Object.entries(drawing.images).map(([id, blob]) => keepLayerImage(id, blob)),
        );
        await openFile(
          new File([drawing.source], drawing.name, { type: drawing.source.type }),
          drawing.href,
        );
        idRef.current = drawing.id;
        knownRef.current = drawing.saved;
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
    // Settings that are in the address may have changed since.
    if (drawing && (drawing.href === START_HREF || isReload())) {
      await restore(withUnsaved(drawing));
      return true;
    }
    // This is another page now, and reloading it must not bring the drawing over it.
    setDrawingOfTab(null);
    const [last] = await listDrawings();
    if (last && Date.now() - last.saved < OFFER_MS) setOffer(last);
    return false;
  }, [restore]);

  /** Leaves the last one in the list, and keeps what comes as another. */
  const startAnother = useCallback(() => {
    // The first picture, or one after another without a drawing.
    if (pausedRef.current || (idRef.current === null && !isPending())) return;
    if (isPending()) void save();
    void savingRef.current.then(() => {
      idRef.current = null;
      knownRef.current = null;
      savedRef.current = changesRef.current;
    });
    hadLayersRef.current = false;
    setOffer(null);
    setDrawingOfTab(null);
  }, [save, pausedRef, isPending]);

  const open = useCallback(
    async (id: string) => {
      // It may be the one that is open.
      if (isPending()) await save();
      else await savingRef.current;
      const drawing = await readDrawing(id);
      if (!drawing) return false;
      await restore(drawing);
      return true;
    },
    [restore, save, isPending],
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
