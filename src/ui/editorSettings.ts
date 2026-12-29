import { useSyncExternalStore } from "react";

// Browser preferences are independent of projects and shared links.
const booleanSetting = (key: string, fallback = false) => {
  const listeners = new Set<() => void>();
  let temporary: boolean | undefined;
  const read = () => {
    if (temporary !== undefined) return temporary;
    try {
      const stored = localStorage.getItem(key);
      return stored === null ? fallback : stored === "true";
    } catch {
      return fallback;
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
  return { read, use: () => useSyncExternalStore(subscribe, read), set };
};
export const showArchivedFilters = booleanSetting("ditherer-show-archived-filters");
export const showArchivedPalettes = booleanSetting("ditherer-show-archived-palettes");
export const webGPUAcceleration = booleanSetting("ditherer-webgpu-accel", true);
export const fadeFilterChanges = booleanSetting("ditherer-fade-filters", true);
