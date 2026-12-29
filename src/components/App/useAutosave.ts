import { useMixerSettings } from "utils/mixerSettings";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import type { Opening } from "./useSourceMedia";
import type { FilterActions, FilterState } from "context/filterContextValue";
import {
  copyProject,
  readProjectLibrary,
  keepImportedProject,
  deleteProject,
  drawingOfTab,
  drawingOfFile,
  keepDrawing,
  linkProject,
  listDrawings,
  noteThumbnail,
  noteUnsaved,
  orderPictures,
  picturesOf,
  readDrawing,
  readProject,
  renameProject as renameKept,
  setDrawingOfTab,
  setOf,
  takeOut,
  withUnsaved,
  type Drawing,
  type DrawingEntry,
  type LinkedFile,
} from "utils/drawings";
import { isInstalled } from "@src/pwa/install";
import { getAutoScale } from "context/autoScale";
import { decodePicture, mediaSize } from "utils/decodeMedia";
import { fitScales, readProjectFile, writeProjectFile } from "utils/projectFile";
import {
  getGlobalAudioVizModulation,
  subscribeGlobalAudioVizModulation,
} from "utils/audioVizBridge";
import { imagesOf, validLayers } from "utils/layers";
import { keepLayerImage, layerImage, layerImageBlob } from "utils/layerImages";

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
  openFile: (file: File, href: string, signal?: AbortSignal) => Promise<void>;
  forgetHistory: () => void;
  /** Also takes away what is drawn. */
  forgetLayers: () => void;
  /** A slideshow changes the filters and the picture, and puts them back. */
  pausedRef: RefObject<boolean>;
  /** While it runs, what it opens is not another project. */
  slideshowRunsRef: RefObject<boolean>;
  openingRef: RefObject<Opening>;
};

const isSameProject = (one: string, other: string) =>
  one === other || JSON.stringify(JSON.parse(one)) === JSON.stringify(JSON.parse(other));
/** Whether two of them would open as the same. */
const isSamePicture = (one: Drawing, other: Drawing) =>
  one.scale === other.scale &&
  one.outputScale === other.outputScale &&
  one.source.size === other.source.size &&
  Object.keys(one.images).length === Object.keys(other.images).length &&
  isSameProject(one.project, other.project);
const isSameWork = (some: Drawing[], others: Drawing[]) =>
  some.length === others.length && some.every((one, index) => isSamePicture(one, others[index]));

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
  forgetLayers,
  pausedRef,
  slideshowRunsRef,
  openingRef,
}: AutosaveInputs) => {
  const [offer, setOffer] = useState<DrawingEntry | null>(null);
  const [missingImages, setMissingImages] = useState(false);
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
  /** The project that is open. What is opened then becomes another picture of it. */
  const setRef = useRef<string | null>(null);
  const [pictures, setPictures] = useState<DrawingEntry[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const refreshPictures = useCallback(async () => {
    const set = setRef.current;
    const now = set === null ? [] : await picturesOf(set);
    if (setRef.current !== set) return;
    setPictures(now);
    setOpenId(idRef.current);
  }, []);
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
  /** How many are being brought back, as a second can be chosen before the first is there. */
  const restoringRef = useRef(0);
  /** How many are putting files into the project, which open only after that. */
  const addingRef = useRef(0);
  /** Counts what is asked for, as the last of several has to win. */
  const wantRef = useRef(0);
  /** What was brought back, until something is changed. Only looking at it saves nothing. */
  const cleanRef = useRef<Drawing | null>(null);
  /** The picture it came with, as cropping one changes nothing else. */
  const cleanPictureRef = useRef<unknown>(null);
  /** Counts what begins to replace the picture that is shown. */
  const begunRef = useRef(0);
  /** What a slideshow left on the screen, which is no work on the drawing. */
  const lookRef = useRef<Pick<FilterState, "chain" | "layers"> | null>(null);
  /** Another picture begins, and until it is there the one before is still shown. */
  const leftRef = useRef(false);
  const latestRef = useRef({ state, filename });
  latestRef.current = { state, filename };
  /** The result that was shown as this picture came, which is of the one before. */
  const lastResultRef = useRef<{ picture: unknown; result: unknown }>({
    picture: null,
    result: null,
  });
  const shownPicture = state.video ?? state.inputImage;
  /** What the last file was made from, as making one again takes long. */
  const sourceRef = useRef<{ from: unknown; blob: Promise<Blob | null> } | null>(null);
  /** The file that is being brought back, which the next picture is made from. */
  const comingRef = useRef<Blob | null>(null);
  if (lastResultRef.current.picture !== shownPicture) {
    lastResultRef.current = { picture: shownPicture, result: state.outputImage };
    leftRef.current = false;
    if (comingRef.current) {
      sourceRef.current = { from: shownPicture, blob: Promise.resolve(comingRef.current) };
      cleanPictureRef.current = shownPicture;
    }
    comingRef.current = null;
  }
  const isDrawn = state.outputImage !== lastResultRef.current.result;
  /** Counts the changes, and how many of them are saved. */
  const changesRef = useRef(0);
  const savedRef = useRef(0);
  const isPending = useCallback(() => changesRef.current !== savedRef.current, []);
  const savingRef = useRef<Promise<void>>(Promise.resolve());

  /** What is open now. Taken at once, as something else may be open by the time it is saved. */
  const snapshot = useCallback(() => {
    const { state: now, filename: name } = latestRef.current;
    if (!now.inputImage) return null;
    const output = outputCanvasRef.current;
    const from = now.video ?? now.inputImage;
    if (sourceRef.current?.from !== from) sourceRef.current = { from, blob: sourceOf(now) };
    return {
      now,
      name,
      source: sourceRef.current.blob,
      project: actionsRef.current.exportState(now, { forUndo: true }),
      href: window.location.href,
      thumb:
        output?.width && now.outputImage !== lastResultRef.current.result
          ? copyOf(output, THUMB)
          : // Without filters, if it was never seen with them.
            knownRef.current === null
            ? copyOf(now.inputImage as HTMLCanvasElement, THUMB)
            : null,
      title: titleRef.current,
      set: setRef.current,
      file: fileRef.current,
    };
  }, [actionsRef, outputCanvasRef]);
  type Snapshot = NonNullable<ReturnType<typeof snapshot>>;
  /** All of it, ready to be kept. */
  const collect = useCallback(
    async (at: Snapshot, id: string, most = MOST_BYTES): Promise<Drawing> => {
      const { now, title: titled, set, file } = at;
      let source = await at.source;
      if (now.video && most > MOST_BYTES && !source?.type.startsWith("video/"))
        source = await sourceOf(now, most);
      if (!source) {
        if (sourceRef.current?.blob === at.source) sourceRef.current = null;
        throw new Error("Could not save the source picture");
      }
      const images: Record<string, Blob> = {};
      for (const image of imagesOf(now.layers)) {
        const blob = await layerImageBlob(image);
        if (blob) images[image] = blob;
      }
      return {
        id,
        saved: Date.now(),
        name: at.name ?? "Drawing",
        ...(titled === null ? {} : { title: titled }),
        ...(set === null ? {} : { set, order: Date.now() }),
        ...(file ? { file } : {}),
        ...(now.video && !source.type.startsWith("video/") ? { isFrame: true } : {}),
        href: at.href,
        project: at.project,
        scale: now.scale,
        outputScale: now.outputScale,
        source,
        images,
        thumbnail: at.thumb ? await toBlob(at.thumb, "image/webp", 0.8) : null,
      };
    },
    [],
  );

  const save = useCallback(() => {
    const isBetween = leftRef.current && openingRef.current.busy > 0;
    const isOff = restoringRef.current > 0 || pausedRef.current || isBetween;
    const at = isOff ? null : snapshot();
    const changes = changesRef.current;
    const run = async () => {
      if (!at) return;
      const id = (idRef.current ??= crypto.randomUUID());
      const drawing = await collect(at, id);
      if (idRef.current !== id) return;
      const keptId = await keepDrawing(drawing, knownRef.current);
      if (idRef.current !== id) return;
      if (keptId !== id) link(null);
      idRef.current = keptId;
      knownRef.current = drawing.saved;
      setDrawingOfTab(keptId);
      savedRef.current = changes;
      if (at.set !== null) void refreshPictures();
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
  }, [collect, snapshot, pausedRef, openingRef, isPending, link, refreshPictures]);

  // The global mixer lives outside the reducer, but belongs to the project.
  const mixer = useMixerSettings();
  const mix = useSyncExternalStore(subscribeGlobalAudioVizModulation, () =>
    getGlobalAudioVizModulation("chain"),
  );
  const { layers, layersDraft, chain, scale, outputScale, inputImage, video } = state;
  // A playing video has a new picture with each frame.
  const picture = video ?? inputImage;
  const isDrawing = layers.length > 0;
  const hadLayersRef = useRef(false);
  if (isDrawing) hadLayersRef.current = true;
  // Also once the last layer is removed, or it would come back with a reload.
  const isWorth = isDrawing || title !== null || (hadLayersRef.current && idRef.current !== null);
  useEffect(() => {
    if (pausedRef.current) lookRef.current = { chain, layers };
    if (!isWorth || layersDraft || restoringRef.current || pausedRef.current) return;
    if (lookRef.current?.chain === chain && lookRef.current.layers === layers) return;
    lookRef.current = null;
    const clean = cleanRef.current;
    if (
      clean &&
      cleanPictureRef.current === picture &&
      clean.scale === scale &&
      clean.outputScale === outputScale &&
      isSameProject(
        clean.project,
        actionsRef.current.exportState(latestRef.current.state, { forUndo: true }),
      )
    ) {
      const output = outputCanvasRef.current;
      // Now that it is seen with its filters for the first time.
      if (clean.isNew && isDrawn && output?.width) {
        cleanRef.current = { ...clean, isNew: false };
        void toBlob(copyOf(output, THUMB), "image/webp", 0.8)
          .then((thumbnail) => thumbnail && noteThumbnail(clean.id, thumbnail))
          .then(refreshPictures)
          .catch(() => {});
      }
      return;
    }
    cleanRef.current = null;
    changesRef.current += 1;
    // Until it is kept once there is nothing that a quick reload could add to.
    const saveSoon = () => {
      // Until the next picture is there, the last one is still on the screen.
      if (openingRef.current.busy > 0) timer = setTimeout(saveSoon, 50);
      else void save();
    };
    let timer = setTimeout(saveSoon, idRef.current ? WAIT_MS : 0);
    return () => clearTimeout(timer);
  }, [
    isWorth,
    title,
    state.convertGrayscale,
    state.linearize,
    state.animation,
    mix,
    mixer,
    layers,
    layersDraft,
    chain,
    scale,
    outputScale,
    picture,
    // For its thumbnail.
    isDrawn,
    filename,
    save,
    pausedRef,
    openingRef,
    actionsRef,
    outputCanvasRef,
    refreshPictures,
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
    async (drawing: Drawing, turn: number, isAsKept = true, signal?: AbortSignal) => {
      const isWanted = () => !signal?.aborted && openingRef.current.turn === turn;
      restoringRef.current += 1;
      const set = drawing.title === undefined ? null : setOf(drawing);
      if (set === null || set !== setRef.current) sessionRef.current += 1;
      setOffer(null);
      setOlderFile(null);
      try {
        await savingRef.current;
        // One damaged picture must not block the source and all other layers.
        await Promise.allSettled(
          Object.entries(drawing.images).map(([id, blob]) => keepLayerImage(id, blob)),
        );
        // Something else was chosen meanwhile.
        if (!isWanted()) return;
        begunRef.current += 1;
        const begun = begunRef.current;
        // What was chosen since may still fail to open, and then this one stays on the screen.
        const isReplaced = () => begunRef.current !== begun;
        comingRef.current = drawing.source;
        try {
          await openFile(
            new File([drawing.source], drawing.name, { type: drawing.source.type }),
            drawing.href,
            signal,
          );
        } catch (error) {
          if (isReplaced()) return;
          comingRef.current = null;
          if (!isWanted()) return;
          throw error;
        }
        if (isReplaced()) return;
        // What was not saved by now is of the one before.
        savedRef.current = changesRef.current;
        leftRef.current = false;
        lookRef.current = null;
        cleanRef.current = isAsKept ? drawing : null;
        idRef.current = drawing.id;
        knownRef.current = drawing.saved;
        setRef.current = set;
        setOpenId(drawing.id);
        void refreshPictures();
        nameProject(drawing.title ?? null);
        link(drawing.file ?? null);
        setDrawingOfTab(drawing.id);
        const actions = actionsRef.current;
        actions.setScale(drawing.scale);
        actions.setOutputScale(drawing.outputScale);
        forgetHistory();
        actions.importState(drawing.project, "project");
        const saved = JSON.parse(drawing.project) as { y?: unknown };
        setMissingImages(imagesOf(validLayers(saved.y)).some((id) => !layerImage(id)));
      } finally {
        restoringRef.current -= 1;
      }
    },
    [actionsRef, forgetHistory, openFile, nameProject, link, openingRef, refreshPictures],
  );

  /** After a reload. False if there is nothing of this tab to go on with. */
  const restoreAtStart = useCallback(async () => {
    const { turn } = openingRef.current;
    const id = drawingOfTab();
    const drawing = id ? await readDrawing(id) : null;
    // Settings that are in the address may have changed since.
    if (drawing && (drawing.href === START_HREF || isReload())) {
      const now = withUnsaved(drawing);
      await restore(now, turn, now === drawing);
      return true;
    }
    // This is another page now, and reloading it must not bring the drawing over it.
    setDrawingOfTab(null);
    const [last] = await listDrawings();
    if (last && Date.now() - last.saved < OFFER_MS) setOffer(last);
    return false;
  }, [restore, openingRef]);

  /** Lets go of the record, and of its project as well unless what comes joins it. */
  const letGo = useCallback(
    (joins: boolean) => {
      const isKept = idRef.current !== null || isPending();
      // First, as it still has the name and the file then.
      if (isPending()) void save();
      void savingRef.current.then(() => {
        idRef.current = null;
        knownRef.current = null;
        savedRef.current = changesRef.current;
      });
      hadLayersRef.current = false;
      setMissingImages(false);
      setOlderFile(null);
      if (isKept) {
        setOffer(null);
        setDrawingOfTab(null);
      }
      if (joins) return;
      sessionRef.current += 1;
      setRef.current = null;
      setPictures([]);
      setOpenId(null);
      link(null);
      nameProject(null);
    },
    [save, isPending, nameProject, link],
  );
  /** For what is opened next: another picture of the open project, or something on its own. */
  const startAnother = useCallback(() => {
    begunRef.current += 1;
    if (slideshowRunsRef.current) return;
    const joins = setRef.current !== null;
    letGo(joins);
    leftRef.current = true;
    cleanRef.current = null;
    comingRef.current = null;
    if (!joins) return;
    // It starts with the same filters, and nothing drawn on it.
    forgetLayers();
    forgetHistory();
  }, [letGo, slideshowRunsRef, forgetLayers, forgetHistory]);
  /** What is on the screen stays there, on its own. */
  const closeProject = useCallback(async () => {
    if (setRef.current === null || restoringRef.current || openingRef.current.busy > 0) return;
    letGo(false);
    await savingRef.current;
  }, [letGo, openingRef]);

  /** Null if something else was chosen before it was there, and false if it cannot open. */
  const open = useCallback(
    async (id: string, signal?: AbortSignal): Promise<boolean | null> => {
      const opening = openingRef.current;
      const before = opening.turn;
      wantRef.current += 1;
      const want = wantRef.current;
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
      // Something else was chosen meanwhile.
      if (signal?.aborted || opening.turn !== before || wantRef.current !== want) return null;
      opening.turn += 1;
      await restore(drawing, opening.turn, true, signal);
      return idRef.current === id ? true : null;
    },
    [restore, save, isPending, openingRef],
  );

  /** Gives what is open a name, which keeps it. Or keeps a copy under another name, and goes on
   * with that. Tells whether all of it could be kept. */
  const saveProject = useCallback(
    async (name: string): Promise<"kept" | "frame" | "failed"> => {
      const from = setRef.current;
      const set = crypto.randomUUID();
      /** More may change while it is saved, which is not a failure. */
      const keepsUpTo = async (changes: number) => {
        await save();
        return savedRef.current >= changes;
      };
      if (from !== null) {
        await savingRef.current;
        if (isPending() && !(await keepsUpTo(changesRef.current))) return "failed";
        if (setRef.current !== from) return "failed";
        const ids = await copyProject(from, set, name).catch(() => null);
        const id = idRef.current && ids?.get(idRef.current);
        if (!id) return "failed";
        idRef.current = id;
        setDrawingOfTab(id);
        setRef.current = set;
        sessionRef.current += 1;
        link(null);
        nameProject(name);
        await refreshPictures();
        return "kept";
      }
      setRef.current = idRef.current ?? set;
      nameProject(name);
      changesRef.current += 1;
      if (!(await keepsUpTo(changesRef.current))) {
        setRef.current = null;
        nameProject(null);
        return "failed";
      }
      // Over a name that another tab gave it.
      await renameKept(setRef.current, name).catch(() => {});
      const { video } = latestRef.current.state;
      const source = await sourceRef.current?.blob;
      return video && !source?.type.startsWith("video/") ? "frame" : "kept";
    },
    [save, isPending, nameProject, link, refreshPictures],
  );
  const renameProject = useCallback(
    async (key: string, name: string) => {
      // First, so that a save that comes in between has it.
      if (setRef.current === key || (setRef.current === null && idRef.current === key)) {
        setRef.current = key;
        nameProject(name);
      }
      await savingRef.current;
      await renameKept(key, name);
      await refreshPictures();
    },
    [nameProject, refreshPictures],
  );
  /** As a file: a project that is kept, or what is open with the rest of its project. */
  const projectFile = useCallback(
    async (key?: string) => {
      const set = key ?? setRef.current;
      const isOpen = !key || key === setRef.current || key === idRef.current;
      // Projects can request a file directly, bypassing the Save shortcut.
      if (isOpen && pausedRef.current)
        throw new Error("The slideshow is running or its original picture is still opening");
      const openId = isOpen ? idRef.current : null;
      const at = isOpen ? snapshot() : null;
      if (set !== null && isOpen && (isPending() || openId === null)) await save();
      const drawings = set === null ? [] : await readProject(set);
      let open = drawings.findIndex(({ id }) => id === (openId ?? idRef.current));
      const kept = drawings[open];
      // Not kept, as without room for it, or only a frame of it.
      if (at && (!kept || kept.isFrame || isPending())) {
        const now = await collect(at, kept?.id ?? crypto.randomUUID(), MOST_FILE_BYTES);
        if (kept) drawings[open] = { ...now, order: kept.order ?? kept.saved };
        else open = drawings.push(now) - 1;
      }
      if (drawings.length === 0) throw new Error("There is nothing to save");
      const file = await writeProjectFile(
        drawings,
        Math.max(0, open),
        set ? await readProjectLibrary(set) : [],
      );
      const [{ title: titled, name }] = drawings;
      return {
        file,
        title: titled ?? name,
        key: set ?? openId,
        isFrame: drawings.some((drawing) => drawing.isFrame),
      };
    },
    [collect, snapshot, save, isPending, pausedRef],
  );
  const openProjectFile = useCallback(
    async (file: File, handle: FileSystemFileHandle | null = null, asSaved = false) => {
      const opening = openingRef.current;
      const before = opening.turn;
      wantRef.current += 1;
      const want = wantRef.current;
      const isWanted = () => opening.turn === before && wantRef.current === want;
      const { drawings, open: first, library } = await readProjectFile(file);
      // Before anything that is open is let go of.
      for (const drawing of drawings) {
        const size = await mediaSize(drawing.source).catch(() => {
          throw new Error(
            drawings.length > 1
              ? `“${drawing.name}” in that project file is damaged`
              : "The picture in that project file is damaged",
          );
        });
        Object.assign(drawing, fitScales(size, drawing));
      }
      if (!isWanted()) return;
      // This browser has the project of that file, maybe with changes since it was saved there.
      const known = handle && !asSaved ? await drawingOfFile(handle, file.lastModified) : null;
      const kept = known ? await readProject(setOf(known)) : [];
      if (!isWanted()) return;
      // It keeps only a frame of a video that is too long for it.
      const hasAll =
        kept.length > 0 &&
        kept.every(
          (one) =>
            !one.isFrame || !drawings.some((other) => other.name === one.name && !other.isFrame),
        );
      const opened = known && hasAll ? await open(known.id) : false;
      if (opened === null) return;
      if (known && opened) {
        // Read again, as opening it saves what was changed last.
        const now = await readProject(setOf(known));
        const savedLibrary = await readProjectLibrary(setOf(known));
        if (
          idRef.current === known.id &&
          (!isSameWork(now, drawings) || JSON.stringify(savedLibrary) !== JSON.stringify(library))
        )
          setOlderFile({ file, handle: handle! });
        return;
      }
      if (opening.turn !== before) return;
      wantRef.current = want;
      if (handle)
        for (const drawing of drawings) drawing.file = { handle, modified: file.lastModified };
      let isKept = true;
      try {
        await keepImportedProject(drawings, library);
      } catch {
        // One picture still opens, as nothing else would be missing.
        if (drawings.length > 1 || library.length)
          throw new Error("This browser has no room to keep the pictures of that project");
        isKept = false;
      }
      if (!isWanted()) return;
      opening.turn += 1;
      const { turn } = opening;
      letGo(false);
      await restore(drawings[first], turn);
      if (!isKept) knownRef.current = null;
    },
    [open, restore, letGo, openingRef],
  );
  /** One that is deleted while it is open goes on without a name. */
  const forget = useCallback(
    async (key: string) => {
      if ((setRef.current ?? idRef.current) === key) {
        // First, so that no save brings it back.
        sessionRef.current += 1;
        setRef.current = null;
        setPictures([]);
        nameProject(null);
        link(null);
        hadLayersRef.current = false;
        idRef.current = null;
        knownRef.current = null;
        savedRef.current = changesRef.current;
        setDrawingOfTab(null);
      }
      await savingRef.current;
      await deleteProject(key);
    },
    [nameProject, link],
  );

  /** Adds files to the open project, and opens the first of them. */
  const add = useCallback(
    async (files: File[], keepsScale = false) => {
      const set = setRef.current;
      const opening = openingRef.current;
      const before = opening.turn;
      wantRef.current += 1;
      const want = wantRef.current;
      const { state: now } = latestRef.current;
      if (set === null) return { added: 0, failed: files.length };
      if (isPending()) await save();
      const project = actionsRef.current.exportState(
        {
          ...now,
          layers: [],
          layersDraft: null,
          animation: null,
          chain: now.chain.filter(({ area }) => !area),
        },
        { forUndo: true },
      );
      const added: string[] = [];
      let failed = 0;
      for (const [index, file] of files.entries()) {
        try {
          const { width, height } = await mediaSize(file);
          const isLarge = file.type.startsWith("video/") && file.size > MOST_BYTES;
          if (isLarge) throw new Error("too large to keep");
          const id = crypto.randomUUID();
          await keepDrawing(
            {
              id,
              saved: Date.now(),
              name: file.name,
              title: titleRef.current ?? file.name,
              set,
              order: Date.now() + index,
              ...(fileRef.current ? { file: fileRef.current } : {}),
              href: `${window.location.origin}${window.location.pathname}`,
              project,
              scale: keepsScale ? now.scale : getAutoScale(width, height),
              isNew: true,
              outputScale: now.outputScale,
              source: file,
              images: {},
              thumbnail: file.type.startsWith("image/")
                ? await decodePicture(file).then((picture) =>
                    toBlob(copyOf(picture, THUMB), "image/webp", 0.8),
                  )
                : null,
            },
            null,
          );
          added.push(id);
        } catch (error) {
          console.warn(`Could not add ${file.name}:`, error);
          failed += 1;
        }
      }
      if (setRef.current === set) {
        await refreshPictures();
        // Something else may have been chosen meanwhile. Then they are only added.
        if (added.length > 0 && opening.turn === before && wantRef.current === want)
          await open(added[0]);
      }
      return { added: added.length, failed };
    },
    [actionsRef, isPending, open, openingRef, refreshPictures, save],
  );
  const addPictures = useCallback(
    async (files: File[], keepsScale = false) => {
      addingRef.current += 1;
      try {
        return await add(files, keepsScale);
      } finally {
        addingRef.current -= 1;
      }
    },
    [add],
  );
  /** Puts it one place earlier or later. */
  const movePicture = useCallback(
    async (id: string, by: -1 | 1) => {
      const set = setRef.current;
      if (set === null) return;
      await savingRef.current;
      const ids = (await picturesOf(set)).map((one) => one.id);
      const from = ids.indexOf(id);
      const to = from + by;
      if (from < 0 || to < 0 || to >= ids.length) return;
      [ids[from], ids[to]] = [ids[to], ids[from]];
      await orderPictures(ids);
      await refreshPictures();
    },
    [refreshPictures],
  );
  /** It stays for a while as a drawing on its own. The last one cannot go. */
  const removePicture = useCallback(
    async (id: string) => {
      const set = setRef.current;
      if (set === null) return false;
      const all = await picturesOf(set);
      const at = all.findIndex((one) => one.id === id);
      if (at < 0 || all.length < 2) return false;
      if (id === idRef.current && !(await open((all[at + 1] ?? all[at - 1]).id))) return false;
      if (id === idRef.current) return false;
      await savingRef.current;
      await takeOut(id);
      await refreshPictures();
      return true;
    },
    [open, refreshPictures],
  );

  /** After saving to a file, for the project that it was then. */
  const linkFile = useCallback(
    (file: LinkedFile, key: string | null, session: number) => {
      if (sessionRef.current === session) link(file);
      if (key)
        savingRef.current = savingRef.current
          .then(() => linkProject(key, file))
          .catch((error: unknown) => console.warn("Could not note the file:", error));
    },
    [link],
  );

  useEffect(() => {
    // Another tab may work on the same project.
    const look = () => void refreshPictures();
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, [refreshPictures]);

  return {
    title,
    projectKey: setRef.current,
    /** Those of the open project, in their order. */
    pictures,
    openId,
    /** At once, and not as of the last render. */
    isShown: useCallback((id: string) => idRef.current === id, []),
    /** Whether what is opened now becomes a picture of a project. */
    joins: useCallback(
      () => setRef.current !== null && !slideshowRunsRef.current,
      [slideshowRunsRef],
    ),
    addPictures,
    movePicture,
    removePicture,
    closeProject,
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
      () =>
        restoringRef.current > 0 ||
        pausedRef.current ||
        addingRef.current > 0 ||
        openingRef.current.busy > 0,
      [openingRef, pausedRef],
    ),
    missingImages,
    dismissMissingImages: useCallback(() => setMissingImages(false), []),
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
    /** Read afresh, for one who does not wait for the screen. */
    projectNow: useCallback(
      async (flush = true) => {
        if (flush && isPending()) await save();
        await savingRef.current;
        const set = setRef.current;
        if (set === null) return null;
        const all = await picturesOf(set);
        return {
          ...(flush ? { libraryItems: (await readProjectLibrary(set)).length } : {}),
          name: titleRef.current ?? "",
          pictures: all.map(({ id, name }) => ({ id, name })),
          shown: all.findIndex(({ id }) => id === idRef.current),
        };
      },
      [isPending, save],
    ),
    restoreAtStart,
    startAnother,
  };
};
