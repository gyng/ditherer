import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { Opening } from "./useSourceMedia";
import type { FilterActions, FilterState } from "context/filterContextValue";
import {
  deleteDrawing,
  drawingOfTab,
  drawingOfFile,
  keepDrawing,
  linkDrawing,
  listDrawings,
  noteUnsaved,
  readDrawing,
  renameDrawing,
  setDrawingOfTab,
  withUnsaved,
  type Drawing,
  type DrawingEntry,
  type LinkedFile,
} from "utils/drawings";
import { isInstalled } from "@src/pwa/install";
import { mediaSize } from "utils/decodeMedia";
import { fitScales, readProjectFile, writeProjectFile } from "utils/projectFile";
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
/** A project file is put together in memory. */
const MOST_FILE_BYTES = 900e6;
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

/** The file of a video, or its frame when there is none to be had or it is too large. */
const sourceOf = async (state: FilterState, most = MOST_BYTES): Promise<Blob | null> => {
  const { video, inputImage } = state;
  if (video && !video.srcObject && video.currentSrc) {
    try {
      const blob = await (await fetch(video.currentSrc)).blob();
      if (blob.size <= most) return blob;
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
  /** While it runs, what it opens is not another project. */
  slideshowRunsRef: RefObject<boolean>;
  openingRef: RefObject<Opening>;
};

/** Whether two of them would open as the same. */
const isSameWork = (one: Drawing, other: Drawing) =>
  one.scale === other.scale &&
  one.outputScale === other.outputScale &&
  one.source.size === other.source.size &&
  Object.keys(one.images).length === Object.keys(other.images).length &&
  JSON.stringify(JSON.parse(one.project)) === JSON.stringify(JSON.parse(other.project));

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
  slideshowRunsRef,
  openingRef,
}: AutosaveInputs) => {
  const [offer, setOffer] = useState<DrawingEntry | null>(null);
  const [failed, setFailed] = useState(false);
  /** A project file that was opened as this browser has it, with later changes. */
  const [olderFile, setOlderFile] = useState<{ file: File; handle: FileSystemFileHandle } | null>(
    null,
  );
  /** The name of the project that is open, if it is one. */
  const [title, setTitle] = useState<string | null>(null);
  const titleRef = useRef(title);
  const nameProject = useCallback((next: string | null) => {
    titleRef.current = next;
    setTitle(next);
  }, []);
  const idRef = useRef<string | null>(null);
  /** The project file on this device that what is open came from or was saved to. */
  const fileRef = useRef<LinkedFile | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  /** Another number for each thing that is opened, as not all of them have an id. */
  const sessionRef = useRef(0);
  const link = useCallback((file: LinkedFile | null) => {
    fileRef.current = file;
    setFileName(file?.handle.name ?? null);
  }, []);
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

  /** All of what is open now, or null if there is nothing. */
  const collect = useCallback(
    async (
      id: string,
      titled: string | null,
      file: LinkedFile | null,
      most = MOST_BYTES,
    ): Promise<Drawing | null> => {
      const { state: now, filename: name } = latestRef.current;
      if (!now.inputImage) return null;
      const project = actionsRef.current.exportState(now, { forUndo: true });
      const output = outputCanvasRef.current;
      const thumb = output?.width ? copyOf(output, THUMB) : null;
      const from = now.video ?? now.inputImage;
      if (sourceRef.current?.from !== from) sourceRef.current = { from, blob: sourceOf(now) };
      let source = await sourceRef.current.blob;
      if (now.video && most > MOST_BYTES && !source?.type.startsWith("video/"))
        source = await sourceOf(now, most);
      if (!source) return null;
      const images: Record<string, Blob> = {};
      for (const image of imagesOf(now.layers)) {
        const blob = await layerImageBlob(image);
        if (blob) images[image] = blob;
      }
      return {
        id,
        saved: Date.now(),
        name: name ?? "Drawing",
        ...(titled === null ? {} : { title: titled }),
        ...(file ? { file } : {}),
        href: window.location.href,
        project,
        scale: now.scale,
        outputScale: now.outputScale,
        source,
        images,
        thumbnail: thumb ? await toBlob(thumb, "image/webp", 0.8) : null,
      };
    },
    [actionsRef, outputCanvasRef],
  );

  const save = useCallback(() => {
    // Something else may be open by the time it is its turn.
    const titled = titleRef.current;
    const file = fileRef.current;
    const run = async () => {
      if (restoringRef.current || pausedRef.current || !latestRef.current.state.inputImage) return;
      const changes = changesRef.current;
      const id = (idRef.current ??= crypto.randomUUID());
      const drawing = await collect(id, titled, file);
      if (!drawing || idRef.current !== id) return;
      const keptId = await keepDrawing(drawing, knownRef.current);
      if (idRef.current !== id) return;
      if (keptId !== id) link(null);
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
  }, [collect, pausedRef, isPending, link]);

  const { layers, layersDraft, chain, scale, outputScale, inputImage, video } = state;
  // A playing video has a new picture with each frame.
  const picture = video ?? inputImage;
  const isDrawing = layers.length > 0;
  const hadLayersRef = useRef(false);
  if (isDrawing) hadLayersRef.current = true;
  // Also once the last layer is removed, or it would come back with a reload.
  const isWorth = isDrawing || title !== null || (hadLayersRef.current && idRef.current !== null);
  useEffect(() => {
    if (!isWorth || layersDraft || restoringRef.current || pausedRef.current) return;
    changesRef.current += 1;
    // Until it is kept once there is nothing that a quick reload could add to.
    const timer = setTimeout(() => void save(), idRef.current ? WAIT_MS : 0);
    return () => clearTimeout(timer);
  }, [
    isWorth,
    title,
    state.convertGrayscale,
    state.linearize,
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
    async (drawing: Drawing, turn: number) => {
      restoringRef.current = true;
      sessionRef.current += 1;
      setOffer(null);
      setOlderFile(null);
      try {
        await savingRef.current;
        await Promise.all(
          Object.entries(drawing.images).map(([id, blob]) => keepLayerImage(id, blob)),
        );
        // Something else was chosen meanwhile.
        if (openingRef.current.turn !== turn) return;
        await openFile(
          new File([drawing.source], drawing.name, { type: drawing.source.type }),
          drawing.href,
        );
        idRef.current = drawing.id;
        knownRef.current = drawing.saved;
        nameProject(drawing.title ?? null);
        link(drawing.file ?? null);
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
    [actionsRef, forgetHistory, openFile, nameProject, link, openingRef],
  );

  /** After a reload. False if there is nothing of this tab to go on with. */
  const restoreAtStart = useCallback(async () => {
    const { turn } = openingRef.current;
    const id = drawingOfTab();
    const drawing = id ? await readDrawing(id) : null;
    // Settings that are in the address may have changed since.
    if (drawing && (drawing.href === START_HREF || isReload())) {
      await restore(withUnsaved(drawing), turn);
      return true;
    }
    // This is another page now, and reloading it must not bring the drawing over it.
    setDrawingOfTab(null);
    const [last] = await listDrawings();
    if (last && Date.now() - last.saved < OFFER_MS) setOffer(last);
    return false;
  }, [restore, openingRef]);

  /** Leaves the last one in the list, and keeps what comes as another. */
  const startAnother = useCallback(() => {
    // The first picture, or one after another without a drawing.
    if (slideshowRunsRef.current) return;
    sessionRef.current += 1;
    setOlderFile(null);
    if (idRef.current === null && !isPending()) {
      link(null);
      return;
    }
    // Before the name and the file are let go of, which it still has.
    if (isPending()) void save();
    link(null);
    void savingRef.current.then(() => {
      idRef.current = null;
      knownRef.current = null;
      savedRef.current = changesRef.current;
    });
    hadLayersRef.current = false;
    nameProject(null);
    setOffer(null);
    setDrawingOfTab(null);
  }, [save, slideshowRunsRef, isPending, nameProject, link]);

  const open = useCallback(
    async (id: string) => {
      const turn = ++openingRef.current.turn;
      // It may be the one that is open.
      if (isPending()) await save();
      else await savingRef.current;
      const drawing = await readDrawing(id);
      if (!drawing) return false;
      try {
        await mediaSize(drawing.source);
      } catch {
        return false;
      }
      if (openingRef.current.turn === turn) await restore(drawing, turn);
      return true;
    },
    [restore, save, isPending, openingRef],
  );

  /** Gives what is open a name, which keeps it. Or keeps a copy under another name, and goes on
   * with that. Tells whether all of it could be kept. */
  const saveProject = useCallback(
    async (name: string): Promise<"kept" | "frame" | "failed"> => {
      if (titleRef.current !== null) {
        if (isPending()) await save();
        else await savingRef.current;
        idRef.current = null;
        knownRef.current = null;
        sessionRef.current += 1;
        link(null);
      }
      const before = titleRef.current;
      nameProject(name);
      changesRef.current += 1;
      await save();
      // Over a name that another tab gave it.
      if (idRef.current) await renameDrawing(idRef.current, name).catch(() => {});
      if (isPending()) {
        nameProject(before);
        return "failed";
      }
      const { video } = latestRef.current.state;
      const source = await sourceRef.current?.blob;
      return video && !source?.type.startsWith("video/") ? "frame" : "kept";
    },
    [save, isPending, nameProject, link],
  );
  const renameProject = useCallback(
    async (id: string, name: string) => {
      // First, so that a save that comes in between has it.
      if (idRef.current === id) nameProject(name);
      await savingRef.current;
      await renameDrawing(id, name);
    },
    [nameProject],
  );
  /** As a file, of one that is kept or of what is open. */
  const projectFile = useCallback(
    async (id?: string) => {
      if (id && id === idRef.current && isPending()) await save();
      const openId = idRef.current;
      const isVideo = Boolean(latestRef.current.state.video);
      const drawing = id
        ? await readDrawing(id)
        : await collect(crypto.randomUUID(), titleRef.current, null, MOST_FILE_BYTES);
      if (!drawing) throw new Error("There is nothing to save");
      const file = await writeProjectFile(drawing);
      const isFrame = !id && isVideo && !drawing.source.type.startsWith("video/");
      return { file, title: drawing.title ?? drawing.name, id: openId, isFrame };
    },
    [collect, save, isPending],
  );
  const openProjectFile = useCallback(
    async (file: File, handle: FileSystemFileHandle | null = null, asSaved = false) => {
      const turn = ++openingRef.current.turn;
      const drawing = await readProjectFile(file);
      // Before anything that is open is let go of.
      const size = await mediaSize(drawing.source).catch(() => {
        throw new Error("The picture in that project file is damaged");
      });
      Object.assign(drawing, fitScales(size, drawing));
      // This browser has the project of that file, maybe with changes since it was saved there.
      const known = handle && !asSaved ? await drawingOfFile(handle, file.lastModified) : null;
      if (openingRef.current.turn !== turn) return;
      // It keeps only a frame of a video that is too long for it.
      const hasAll = known && known.source.type === drawing.source.type;
      if (hasAll && (await open(known.id))) {
        // Read again, as opening it saves what was changed last.
        const now = await readDrawing(known.id);
        if (now && idRef.current === known.id && !isSameWork(now, drawing))
          setOlderFile({ file, handle: handle! });
        return;
      }
      if (openingRef.current.turn !== turn + (hasAll ? 1 : 0)) return;
      if (handle) drawing.file = { handle, modified: file.lastModified };
      startAnother();
      // Without room for it, it still opens.
      const isKept = await keepDrawing(drawing, null).then(
        () => true,
        () => false,
      );
      await restore(drawing, openingRef.current.turn);
      if (!isKept) knownRef.current = null;
    },
    [open, restore, startAnother, openingRef],
  );
  /** One that is deleted while it is open goes on without a name. */
  const forget = useCallback(
    async (id: string) => {
      if (idRef.current === id) {
        // First, so that no save brings it back.
        nameProject(null);
        hadLayersRef.current = false;
        idRef.current = null;
        knownRef.current = null;
        savedRef.current = changesRef.current;
        setDrawingOfTab(null);
      }
      await savingRef.current;
      await deleteDrawing(id);
    },
    [nameProject],
  );

  /** After saving to a file, for the project it was in that session. */
  const linkFile = useCallback(
    (file: LinkedFile, id: string | null, session: number) => {
      if (sessionRef.current !== session) {
        // Only what is kept of it has to know.
        if (id)
          savingRef.current = savingRef.current
            .then(() => linkDrawing(id, file))
            .catch((error: unknown) => console.warn("Could not note the file:", error));
        return;
      }
      link(file);
      if (idRef.current === null) return;
      changesRef.current += 1;
      void save();
    },
    [link, save],
  );

  return {
    title,
    /** Of the project file that saving goes to. */
    fileName,
    linkedFile: useCallback(() => fileRef.current, []),
    linkFile,
    /** Changes when something else is opened. */
    session: useCallback(() => sessionRef.current, []),
    /** A slideshow shows other pictures and filters than those of the project. */
    isPaused: useCallback(() => slideshowRunsRef.current, [slideshowRunsRef]),
    /** Until then what is on the screen and what it is called may not go together. */
    isOpening: useCallback(
      () => restoringRef.current || pausedRef.current || openingRef.current.busy > 0,
      [openingRef, pausedRef],
    ),
    /** After a pause, in which no change was noticed. */
    noteChange: useCallback(() => {
      if (idRef.current === null) return;
      changesRef.current += 1;
      void save();
    }, [save]),
    olderFile,
    dismissOlderFile: useCallback(() => setOlderFile(null), []),
    nameNow: useCallback(() => latestRef.current.filename ?? "Drawing", []),
    saveProject,
    renameProject,
    projectFile,
    openProjectFile,
    forget,
    offer: isDrawing ? null : offer,
    dismissOffer: useCallback(() => setOffer(null), []),
    failed,
    open,
    restoreAtStart,
    startAnother,
  };
};
