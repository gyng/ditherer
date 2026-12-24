import { useSyncExternalStore } from "react";

const subscribe = (onChange: () => void) => {
  document.addEventListener("fullscreenchange", onChange);
  return () => document.removeEventListener("fullscreenchange", onChange);
};

/** The browser only paints the fullscreen element's subtree, so popups must portal into it. */
const getContainer = () => {
  const element = document.fullscreenElement;
  return element instanceof HTMLElement && element !== document.documentElement
    ? element
    : document.body;
};

export const usePortalContainer = () => useSyncExternalStore(subscribe, getContainer, () => null);
