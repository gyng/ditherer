import { storedKeys, readPreference } from "utils/preferences";
import { startLanguage } from "@src/i18n";
import { useEffect } from "react";
import { createRoot } from "react-dom/client";

import "styles/global.css";

// Eagerly load the library and pre-warm its worker during the boot screen.
import "@gyng/ditherer-filters";
import "@gyng/ditherer-filters/client";

import App from "components/App";
import { CrashBoundary } from "components/CrashScreen";
import { FilterProvider } from "context/FilterContext";
import { PALETTE, THEMES } from "@gyng/ditherer-filters";
import { keepForOffline } from "@src/pwa/install";

// Load localStorage palettes
storedKeys().forEach((key) => {
  const json = readPreference(key);
  try {
    if (typeof json !== "string") return;
    const option = JSON.parse(json);
    if (!option || !option.type) return;
    if (
      option.type === PALETTE &&
      typeof option.name === "string" &&
      Array.isArray(option.colors) &&
      option.colors.length &&
      option.colors.every(
        (color: unknown) =>
          Array.isArray(color) && color.length >= 3 && color.every(Number.isFinite),
      )
    ) {
      THEMES[option.name] = option.colors;
    }
  } catch (e) {
    // ignore
  }
});

declare global {
  interface Window {
    /** Moves the bar of the loading screen in index.html. */
    bootProgress?: (share: number) => void;
    /** Glitches the icon of the tab a number of times, and 0 stops it. Also in index.html. */
    glitchIcon?: (times: number) => void;
  }
}

window.bootProgress?.(0.9);
keepForOffline();

/** Takes the loading screen away once the app is on the page. */
const Started = () => {
  useEffect(() => {
    const boot = document.getElementById("boot");
    if (!boot) return;
    window.bootProgress?.(1);
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    // The title in the app waits for this one to break up. See Wordmark.module.css.
    const root = document.documentElement;
    root.dataset.starting = "";
    boot.dataset.leaving = "";
    const done = () => {
      boot.dataset.done = "";
      delete root.dataset.starting;
    };
    const timers = calm
      ? [setTimeout(() => (done(), boot.remove()))]
      : [setTimeout(done, 380), setTimeout(() => boot.remove(), 540)];
    return () => timers.forEach(clearTimeout);
  }, []);
  return null;
};

const root = document.getElementById("root");
if (root) {
  // The loading screen stays until the words are there, rather than show English first.
  startLanguage().then(() =>
    createRoot(root).render(
      <>
        <CrashBoundary>
          <FilterProvider>
            <App />
          </FilterProvider>
        </CrashBoundary>
        <Started />
      </>,
    ),
  );
}
