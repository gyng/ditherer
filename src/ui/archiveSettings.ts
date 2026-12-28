import { useSyncExternalStore } from "react";

// These preferences affect discovery only. Projects and links never change them.
const archiveSetting = (key: string) => {
  const listeners = new Set<() => void>();
  let temporary: boolean | undefined;
  const read = () => {
    if (temporary !== undefined) return temporary;
    try {
      return localStorage.getItem(key) === "true";
    } catch {
      return false;
    }
  };
  const subscribe = (notify: () => void) => {
    listeners.add(notify);
    window.addEventListener("storage", notify);
    return () => {
      listeners.delete(notify);
      window.removeEventListener("storage", notify);
    };
  };
  const set = (value: boolean) => {
    try {
      localStorage.setItem(key, String(value));
      temporary = undefined;
    } catch {
      temporary = value;
    }
    listeners.forEach((notify) => notify());
  };
  return { use: () => useSyncExternalStore(subscribe, read), set };
};
export const showArchivedFilters = archiveSetting("ditherer-show-archived-filters");
export const showArchivedPalettes = archiveSetting("ditherer-show-archived-palettes");
