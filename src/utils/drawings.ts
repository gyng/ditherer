/**
 * Drawings that are kept in this browser while people work, in IndexedDB as pictures are too
 * large for localStorage. Nothing here leaves the device.
 */
export type Drawing = {
  id: string;
  saved: number;
  name: string;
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
export type DrawingEntry = Pick<Drawing, "id" | "saved" | "name" | "thumbnail">;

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
      .map(({ id, saved, name, thumbnail }) => ({ id, saved, name, thumbnail }));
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

/** Keeps it in place of its last state, and lets go of the oldest of too many. */
export const keepDrawing = async (drawing: Drawing) => {
  await settle((await store("readwrite")).put(drawing));
  for (const { id } of (await listDrawings()).slice(MOST)) await deleteDrawing(id);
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
