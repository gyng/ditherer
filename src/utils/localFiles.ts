import { PROJECT_EXTENSION } from "./projectFile";

/**
 * Files on this device, by handles that open them again later and save back to them. Only Chromium
 * on computers has these. Elsewhere there is the file input, and saving is a download.
 */
export type LocalFile = FileSystemFileHandle;
type Access = { mode: "read" | "readwrite" };
type PermissionHandle = LocalFile & {
  queryPermission?: (access: Access) => Promise<PermissionState>;
  requestPermission?: (access: Access) => Promise<PermissionState>;
};
type FileType = { description: string; accept: Record<string, string[]> };
type Pickers = {
  showOpenFilePicker?: (options: { id: string; types: FileType[] }) => Promise<LocalFile[]>;
  showSaveFilePicker?: (options: {
    id: string;
    suggestedName: string;
    types: FileType[];
  }) => Promise<LocalFile>;
};
const pickers = () => window as unknown as Pickers;
export const canUseLocalFiles = () =>
  Boolean(pickers().showOpenFilePicker && pickers().showSaveFilePicker);

const PROJECT = {
  description: "Ditherer project",
  accept: { "application/x-ditherer": [PROJECT_EXTENSION] },
};
const MEDIA = {
  description: "Images, videos and projects",
  accept: {
    "image/*": [".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif", ".bmp", ".svg"],
    "video/*": [".mp4", ".webm", ".mov", ".m4v"],
    "application/json": [".json"],
    ...PROJECT.accept,
  },
};

const isClosed = (error: unknown) => error instanceof DOMException && error.name === "AbortError";
/** Null if the window was closed without a choice. */
const unlessClosed = async <T>(picking: Promise<T>): Promise<T | null> => {
  try {
    return await picking;
  } catch (error) {
    if (isClosed(error)) return null;
    throw error;
  }
};
export const pickLocalFile = async () => {
  const picked = await unlessClosed(
    pickers().showOpenFilePicker!({ id: "ditherer-open", types: [MEDIA] }),
  );
  return picked?.[0] ?? null;
};
export const pickProjectTarget = (suggestedName: string) =>
  unlessClosed(
    pickers().showSaveFilePicker!({ id: "ditherer-save", suggestedName, types: [PROJECT] }),
  );

/** Asks if need be, which only works in answer to a click or key. */
export const mayUse = async (file: LocalFile, mode: Access["mode"]) => {
  const handle = file as PermissionHandle;
  if (!handle.queryPermission || !handle.requestPermission) return true;
  if ((await handle.queryPermission({ mode })) === "granted") return true;
  return (await handle.requestPermission({ mode })) === "granted";
};
/** All of it or nothing, as the browser puts it in place once it is complete. */
export const writeLocalFile = async (file: LocalFile, content: Blob, expectedModified?: number) => {
  const stream = await file.createWritable();
  try {
    await stream.write(content);
    // Packing and writing can take long enough for another app to save the same file.
    if (
      expectedModified !== undefined &&
      (await file.getFile()).lastModified !== expectedModified
    ) {
      await stream.abort();
      return false;
    }
  } catch (error) {
    await stream.abort().catch(() => {});
    throw error;
  }
  await stream.close();
  return true;
};

/** The handles in a drop. Call it during the drop itself. */
export const droppedHandle = async (transfer: DataTransfer, file: File) => {
  type Item = DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> };
  const handles = await Promise.all(
    ([...transfer.items] as Item[]).map((item) =>
      item.kind === "file" ? item.getAsFileSystemHandle?.().catch(() => null) : null,
    ),
  );
  const found = handles.find((handle) => handle?.kind === "file" && handle.name === file.name);
  return (found as LocalFile | undefined) ?? null;
};

// The last ones, in a database of their own. Nothing here leaves the device.

export type RecentFile = { id: string; name: string; opened: number; handle: LocalFile };
const STORE = "recent";
const MOST = 6;

const settle = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
const withStore = async <T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => Promise<T>,
): Promise<T> => {
  const request = indexedDB.open("ditherer-files", 1);
  request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" });
  const database = await settle(request);
  try {
    return await work(database.transaction(STORE, mode).objectStore(STORE));
  } finally {
    database.close();
  }
};

export const listRecentFiles = async (): Promise<RecentFile[]> => {
  if (!canUseLocalFiles()) return [];
  try {
    const all = await withStore("readonly", (store) =>
      settle(store.getAll() as IDBRequest<RecentFile[]>),
    );
    return all.sort((one, other) => other.opened - one.opened);
  } catch {
    return [];
  }
};
export const rememberFile = async (handle: LocalFile) => {
  const all = await listRecentFiles();
  let id: string = crypto.randomUUID();
  for (const one of all) if (await one.handle.isSameEntry(handle)) id = one.id;
  const others = all.filter((one) => one.id !== id);
  await withStore("readwrite", async (store) => {
    for (const { id: old } of others.slice(MOST - 1)) store.delete(old);
    await settle(store.put({ id, name: handle.name, opened: Date.now(), handle }));
  });
};
export const forgetFile = (id: string) =>
  withStore("readwrite", (store) => settle(store.delete(id)));
export const forgetFiles = () => withStore("readwrite", (store) => settle(store.clear()));
