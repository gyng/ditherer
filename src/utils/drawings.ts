/**
 * Drawings that are kept in this browser while people work, in IndexedDB as pictures are too
 * large for localStorage. Nothing here leaves the device.
 */
export type LinkedFile = { handle: FileSystemFileHandle; modified: number };
export type Drawing = {
  id: string;
  saved: number;
  /** Of the file under it. */
  name: string;
  /** The project file on this device that it is saved to, and when that was changed last. */
  file?: LinkedFile;
  /** What a person called it. It is a project then, and stays until it is deleted. */
  title?: string;
  /** The address then. Another one opens something else, which comes first. */
  href: string;
  /** Layers, filters and settings, as an undo step has them. */
  project: string;
  scale: number;
  outputScale: number;
  /** The file under the drawing. */
  source: Blob;
  /** The pictures of image layers, by id. */
  images: Record<string, Blob>;
  thumbnail: Blob | null;
};
export type DrawingEntry = Pick<Drawing, "id" | "saved" | "name" | "title" | "thumbnail">;

const STORE = "drawings";
const MOST = 12;
/** Which one this tab works on. It is the tab's own, and outlives a reload. */
const TAB_KEY = "ditherer-drawing";

const settle = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

let opened: Promise<IDBDatabase> | null = null;
const open = () => {
  opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("ditherer", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" });
    request.onsuccess = () => {
      // Lets another tab with a newer version go on.
      request.result.onversionchange = () => {
        request.result.close();
        opened = null;
      };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  }).catch((error: unknown) => {
    opened = null;
    throw error;
  });
  return opened;
};
const store = async (mode: IDBTransactionMode) =>
  (await open()).transaction(STORE, mode).objectStore(STORE);

/** All that are kept, the newest first. Empty where the browser keeps none. */
export const listDrawings = async (): Promise<DrawingEntry[]> => {
  try {
    const all = await settle<Drawing[]>((await store("readonly")).getAll());
    return all
      .sort((one, other) => other.saved - one.saved)
      .map(({ id, saved, name, title, thumbnail }) => ({
        id,
        saved,
        name,
        ...(title === undefined ? {} : { title }),
        thumbnail,
      }));
  } catch {
    return [];
  }
};

export const readDrawing = async (id: string): Promise<Drawing | null> => {
  try {
    return (await settle<Drawing | undefined>((await store("readonly")).get(id))) ?? null;
  } catch {
    return null;
  }
};

export const deleteDrawing = async (id: string) => {
  await settle((await store("readwrite")).delete(id));
};

export const renameDrawing = async (id: string, title: string) => {
  const drawings = await store("readwrite");
  const drawing = await settle<Drawing | undefined>(drawings.get(id));
  if (drawing) await settle(drawings.put({ ...drawing, title }));
};

/** After its file was written while something else was open already. */
export const linkDrawing = async (id: string, file: LinkedFile) => {
  const drawings = await store("readwrite");
  const drawing = await settle<Drawing | undefined>(drawings.get(id));
  if (drawing) await settle(drawings.put({ ...drawing, file }));
};

/** The one that goes with a file as it is now, or null. */
export const drawingOfFile = async (handle: LinkedFile["handle"], modified: number) => {
  try {
    const all = await settle<Drawing[]>((await store("readonly")).getAll());
    all.sort((one, other) => other.saved - one.saved);
    for (const { id, file, project } of all)
      if (file?.modified === modified && (await file.handle.isSameEntry(handle)))
        return { id, project };
  } catch {
    // It opens as another one.
  }
  return null;
};

/** Whether this browser keeps anything at all. */
export const canKeep = () =>
  open().then(
    () => true,
    () => false,
  );

/**
 * Keeps it in place of its last state, and lets go of the oldest of too many without a title. `known` is when
 * the last state was saved, as far as this tab knows. If another tab has gone on with it since,
 * both are kept. Gives the id it is kept under.
 */
export const keepDrawing = async (drawing: Drawing, known: number | null): Promise<string> => {
  const { transaction } = await store("readwrite");
  const drawings = transaction.objectStore(STORE);
  let { id } = drawing;
  // Only what the transaction says counts: a full disk shows when it ends.
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error("not kept"));
    const request = drawings.get(id);
    request.onsuccess = () => {
      const there = request.result as Drawing | undefined;
      if (there && there.saved !== known) id = crypto.randomUUID();
      const { file, ...rest } = drawing;
      // Two tabs that saved to one file would undo each other's work.
      // Another tab may have named it since. Only `renameDrawing` changes a name.
      const title = id === drawing.id ? (there?.title ?? rest.title) : rest.title;
      drawings.put({
        ...rest,
        ...(title === undefined ? {} : { title }),
        ...(file && id === drawing.id ? { file } : {}),
        id,
      });
    };
  });
  for (const { id: old } of (await listDrawings())
    .filter(({ title }) => title === undefined)
    .slice(MOST))
    await deleteDrawing(old);
  return id;
};

/** What was not saved yet as the page went away. There is no time for more than this then. */
type Unsaved = Pick<Drawing, "id" | "project" | "scale" | "outputScale">;
const UNSAVED_KEY = "ditherer-unsaved";
export const noteUnsaved = (unsaved: Unsaved | null) => {
  try {
    if (unsaved) sessionStorage.setItem(UNSAVED_KEY, JSON.stringify(unsaved));
    else sessionStorage.removeItem(UNSAVED_KEY);
  } catch {
    // Too large, so the last moment is lost.
  }
};
/** The drawing with what was noted of it, if all it needs is there. */
export const withUnsaved = (drawing: Drawing): Drawing => {
  try {
    const { id, project, scale, outputScale } = JSON.parse(
      sessionStorage.getItem(UNSAVED_KEY) ?? "{}",
    ) as Partial<Unsaved>;
    if (id !== drawing.id || !project || !scale || !outputScale) return drawing;
    const images = [...project.matchAll(/"image"\s*:\s*"([^"]+)"/g)];
    if (images.some(([, image]) => !drawing.images[image])) return drawing;
    return { ...drawing, project, scale, outputScale };
  } catch {
    return drawing;
  }
};

export const drawingOfTab = () => {
  try {
    return sessionStorage.getItem(TAB_KEY);
  } catch {
    return null;
  }
};
export const setDrawingOfTab = (id: string | null) => {
  try {
    if (id) sessionStorage.setItem(TAB_KEY, id);
    else sessionStorage.removeItem(TAB_KEY);
  } catch {
    // It is offered after a reload in place of coming back by itself.
  }
};
