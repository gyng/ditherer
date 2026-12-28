import { mediaSize } from "./decodeMedia";

export type StartupPicture = File | "blank" | null;
const store = "startup";

function open() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("ditherer-startup", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(store);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

export async function readStartupPicture(): Promise<StartupPicture> {
  const db = await open();
  try {
    return await new Promise<StartupPicture>((resolve, reject) => {
      const request = db.transaction(store).objectStore(store).get("picture");
      request.onsuccess = () => {
        const value: unknown = request.result;
        resolve(value === "blank" || value instanceof File ? value : null);
      };
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

export async function saveStartupPicture(next: StartupPicture) {
  if (next instanceof File) {
    if (!/^(image|video)\//.test(next.type)) throw new Error("Choose an image or video.");
    await mediaSize(next);
  }
  const db = await open();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(store, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      const pictures = tx.objectStore(store);
      if (next === null) pictures.delete("picture");
      else pictures.put(next, "picture");
    });
  } finally {
    db.close();
  }
}
