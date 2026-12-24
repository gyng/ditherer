import { useCallback, useEffect, useRef, useState } from "react";

const FULLSCREEN_CURSOR_IDLE_MS = 1500;

/** Shows the result fullscreen, and hides the cursor there while it is idle. */
export const useOutputFullscreen = () => {
  const [outputFullscreen, setOutputFullscreen] = useState(false);

  const [outputFullscreenMode, setOutputFullscreenMode] = useState<"contain" | "cover">("contain");

  const [fullscreenCursorHidden, setFullscreenCursorHidden] = useState(false);

  const outputWindowRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const syncOutputFullscreen = () => {
      setOutputFullscreen(document.fullscreenElement === outputWindowRef.current);
    };

    syncOutputFullscreen();
    document.addEventListener("fullscreenchange", syncOutputFullscreen);

    return () => {
      document.removeEventListener("fullscreenchange", syncOutputFullscreen);
    };
  }, []);

  useEffect(() => {
    if (!outputFullscreen) {
      setFullscreenCursorHidden(false);
      return undefined;
    }

    let idleTimer: number | null = null;
    const resetIdleTimer = () => {
      setFullscreenCursorHidden(false);
      if (idleTimer != null) {
        window.clearTimeout(idleTimer);
      }
      idleTimer = window.setTimeout(() => {
        setFullscreenCursorHidden(true);
      }, FULLSCREEN_CURSOR_IDLE_MS);
    };

    resetIdleTimer();
    const events: Array<keyof WindowEventMap> = [
      "mousemove",
      "mousedown",
      "touchstart",
      "keydown",
      "wheel",
    ];
    for (const eventName of events) {
      window.addEventListener(eventName, resetIdleTimer, { passive: true });
    }

    return () => {
      if (idleTimer != null) {
        window.clearTimeout(idleTimer);
      }
      for (const eventName of events) {
        window.removeEventListener(eventName, resetIdleTimer);
      }
      setFullscreenCursorHidden(false);
    };
  }, [outputFullscreen]);

  const [fullscreenRefusals, setFullscreenRefusals] = useState(0);
  const requestFullscreen = async (element: HTMLElement) => {
    if (document.fullscreenElement === element) return true;
    try {
      // Missing on iPhones, despite the types.
      await element.requestFullscreen();
      return true;
    } catch {
      setFullscreenRefusals((count) => count + 1);
      return false;
    }
  };

  const toggleOutputFullscreen = useCallback(async (mode: "contain" | "cover") => {
    const outputWindow = outputWindowRef.current;
    if (!outputWindow) return;

    setOutputFullscreenMode(mode);
    await requestFullscreen(outputWindow);
  }, []);

  return {
    outputWindowRef,
    outputFullscreen,
    outputFullscreenMode,
    setOutputFullscreenMode,
    fullscreenCursorHidden,
    fullscreenRefusals,
    requestFullscreen,
    toggleOutputFullscreen,
  };
};
