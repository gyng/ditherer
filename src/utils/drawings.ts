/**
 * Drawings that are kept in this browser while people work, in IndexedDB as pictures are too
 * large for localStorage. Nothing here leaves the device.
 */
import type { ProjectItem } from "./projectLibrary";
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
  /** The project it is a picture of, which all its pictures name. Without one it is on its own. */
  set?: string;
  /** Its place among them, the lowest first. */
  order?: number;
  /** Only a frame of a video, which was too large to keep. */
  isFrame?: boolean;
  /** Added with others, and not looked at yet. Its thumbnail has no filters. */
  isNew?: boolean;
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
export type DrawingEntry = Pick<
  Drawing,
  "id" | "saved" | "name" | "title" | "thumbnail" | "set" | "order"
>;
/** What is listed as one: a project with its pictures, or a drawing on its own. */
export type Project = DrawingEntry & { key: string; pictures: number };

export const setOf = ({ id, set }: Pick<Drawing, "id" | "set">) => set ?? id;
const byPlace = (one: DrawingEntry, other: DrawingEntry) =>
  (one.order ?? one.saved) - (other.order ?? other.saved);

const LIBRARY = "libraries";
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
    const request = indexedDB.open("ditherer", 2);
    request.onupgradeneeded = ({ oldVersion }) => {
      if (!oldVersion) request.result.createObjectStore(STORE, { keyPath: "id" });
      request.result.createObjectStore(LIBRARY);
    };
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
      .map(({ id, saved, name, title, thumbnail, set, order }) => ({
        id,
        saved,
        name,
        ...(title === undefined ? {} : { title }),
        ...(set === undefined ? {} : { set }),
        ...(order === undefined ? {} : { order }),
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

/** Project files already have fresh ids and named pictures. Commit the entire
 * import together, without autosave's conflict handling or recent-drawing cleanup. */
export const keepImportedProject = async (pictures: Drawing[], library: ProjectItem[]) => {
  const tx = (await open()).transaction([STORE, LIBRARY], "readwrite");
  const drawings = tx.objectStore(STORE);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("Could not save the project."));
    try {
      for (const picture of pictures) drawings.add(picture);
      if (library.length) tx.objectStore(LIBRARY).add(library, setOf(pictures[0]));
    } catch (error) {
      // A synchronous clone failure doesn't abort requests already queued.
      tx.abort();
      reject(error);
    }
  });
};

/** Each project once, by the picture of it that was worked on last. */
export const listProjects = async (): Promise<Project[]> => {
  const projects = new Map<string, Project>();
  for (const entry of await listDrawings()) {
    const key = setOf(entry);
    const known = projects.get(key);
    if (known) known.pictures += 1;
    else projects.set(key, { ...entry, key, pictures: 1 });
  }
  return [...projects.values()];
};

/** The pictures of a project in their order, without what is large. */
export const picturesOf = async (key: string): Promise<DrawingEntry[]> =>
  (await listDrawings()).filter((entry) => setOf(entry) === key).sort(byPlace);

export const readProject = async (key: string): Promise<Drawing[]> => {
  const all = await settle<Drawing[]>((await store("readonly")).getAll());
  return all.filter((drawing) => setOf(drawing) === key).sort(byPlace);
};

export const deleteDrawing = async (id: string) => {
  await settle((await store("readwrite")).delete(id));
};

/** All or nothing, as half of a project would be another one. */
const changeAll = async (
  isMeant: (drawing: Drawing) => boolean,
  change: (drawing: Drawing) => Drawing | null,
  deleteLibrary?: string,
) => {
  const transaction = (await open()).transaction([STORE, LIBRARY], "readwrite");
  if (deleteLibrary) transaction.objectStore(LIBRARY).delete(deleteLibrary);
  const drawings = transaction.objectStore(STORE);
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error("not kept"));
    const request = drawings.getAll();
    request.onsuccess = () => {
      for (const drawing of request.result as Drawing[]) {
        if (!isMeant(drawing)) continue;
        const next = change(drawing);
        if (next?.id !== drawing.id) drawings.delete(drawing.id);
        if (next) drawings.put(next);
      }
    };
  });
};
const changeProject = (key: string, change: (drawing: Drawing) => Drawing | null) =>
  changeAll((drawing) => setOf(drawing) === key, change);

export const deleteProject = (key: string) =>
  changeAll(
    (drawing) => setOf(drawing) === key,
    () => null,
    key,
  );
export const renameProject = (key: string, title: string) =>
  changeProject(key, (drawing) => ({ ...drawing, title, set: key }));
/** After its file was written. */
export const linkProject = (key: string, file: LinkedFile) =>
  changeProject(key, (drawing) => ({ ...drawing, file }));
/** Another one with the same pictures. Gives the new id of each. */
export const copyProject = async (key: string, to: string, title: string) => {
  const ids = new Map<string, string>();
  const transaction = (await open()).transaction([STORE, LIBRARY], "readwrite");
  const libraries = transaction.objectStore(LIBRARY);
  const library = libraries.get(key);
  library.onsuccess = () => {
    if (library.result) libraries.put(library.result, to);
  };
  const drawings = transaction.objectStore(STORE);
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error("not kept"));
    const request = drawings.getAll();
    request.onsuccess = () => {
      for (const drawing of request.result as Drawing[]) {
        if (setOf(drawing) !== key) continue;
        const id = crypto.randomUUID();
        ids.set(drawing.id, id);
        const copy = { ...drawing, id, set: to, title };
        // Two projects that saved to one file would undo each other's work.
        delete copy.file;
        drawings.put(copy);
      }
    };
  });
  return ids;
};
/** Puts the pictures of a project in this order. */
export const orderPictures = (ids: string[]) =>
  changeAll(
    ({ id }) => ids.includes(id),
    (drawing) => ({ ...drawing, order: ids.indexOf(drawing.id) }),
  );
/** Out of its project, as a drawing of its own that goes in time like the others. */
export const takeOut = (id: string) =>
  changeAll(
    (drawing) => drawing.id === id,
    // As of now, or the next that is kept would push it out.
    ({ title: _title, set, order: _order, file: _file, ...rest }) => ({
      ...rest,
      // A promoted drawing lent its id to the project. A loose drawing with
      // that same id would still be grouped with it by setOf.
      id: set === rest.id ? crypto.randomUUID() : rest.id,
      saved: Date.now(),
    }),
  );
/** Another tab need not know, so when it was saved stays the same. */
export const noteThumbnail = (id: string, thumbnail: Blob) =>
  changeAll(
    (drawing) => drawing.id === id,
    ({ isNew: _isNew, ...rest }) => ({ ...rest, thumbnail }),
  );

/** The one that goes with a file as it is now, or null. */
export const drawingOfFile = async (handle: LinkedFile["handle"], modified: number) => {
  try {
    const all = await settle<Drawing[]>((await store("readonly")).getAll());
    all.sort((one, other) => other.saved - one.saved);
    for (const drawing of all)
      if (drawing.file?.modified === modified && (await drawing.file.handle.isSameEntry(handle)))
        return drawing;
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
      // The same goes for its place, which only `orderPictures` changes.
      const order = there?.order ?? rest.order;
      drawings.put({
        ...rest,
        ...(title === undefined ? {} : { title }),
        ...(order === undefined ? {} : { order }),
        // A picture that was only just opened has none of its own yet.
        thumbnail: rest.thumbnail ?? there?.thumbnail ?? null,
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

export const readProjectLibrary = async (key: string): Promise<ProjectItem[]> =>
  (await settle<ProjectItem[] | undefined>(
    (await open()).transaction(LIBRARY).objectStore(LIBRARY).get(key),
  )) ?? [];

/** Read and edit together so another tab's additions survive. */
export const changeLibrary = async (key: string, edit: (items: ProjectItem[]) => ProjectItem[]) => {
  const tx = (await open()).transaction(LIBRARY, "readwrite");
  const libraries = tx.objectStore(LIBRARY);
  return new Promise<ProjectItem[]>((resolve, reject) => {
    let next: ProjectItem[] = [];
    tx.oncomplete = () => resolve(next);
    tx.onabort = () => reject(new Error("Could not save this project library."));
    const request = libraries.get(key);
    request.onsuccess = () => {
      try {
        next = edit(request.result ?? []);
        libraries.put(next, key);
      } catch (error) {
        reject(error);
        tx.abort();
      }
    };
  });
};
