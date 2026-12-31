import { useSyncExternalStore } from "react";

/** Only Chromium has it. Elsewhere the browser's own menu installs. */
type InstallEvent = Event & { prompt: () => Promise<{ outcome: string }> };

let offer: InstallEvent | null = null;
const listeners = new Set<() => void>();
const setOffer = (next: InstallEvent | null) => {
  offer = next;
  for (const listener of listeners) listener();
};
// It can come before the app is on the page.
window.addEventListener("beforeinstallprompt", (event) => {
  // The offer is in the Menu, and not over the picture.
  event.preventDefault();
  setOffer(event as InstallEvent);
});
window.addEventListener("appinstalled", () => setOffer(null));

export const isInstalled = () =>
  window.matchMedia?.("(display-mode: standalone)").matches ||
  (navigator as { standalone?: boolean }).standalone === true;

/** Asks to install the app. Null while the browser does not offer it. */
export const useInstall = () => {
  const event = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => offer,
  );
  return event
    ? () => {
        // One event asks once. The browser sends another if it was declined.
        setOffer(null);
        void event.prompt().catch(() => {});
      }
    : null;
};

/** Keeps the app for use without a network. Not on the dev server, whose files change. */
export const keepForOffline = () => {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  const register = () =>
    navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`)
      .then(() => navigator.serviceWorker.ready)
      .then(({ active }) => {
        const keep = performance
          .getEntriesByType("resource")
          .map(({ name }) => name)
          .filter((name) => name.includes("/locales/"));
        if (keep.length > 0) active?.postMessage({ keep });
      })
      .catch((error: unknown) => {
        console.warn("Will not work offline:", error);
      });
  // The first picture comes first.
  if (document.readyState === "complete") void register();
  else window.addEventListener("load", () => void register(), { once: true });
};
