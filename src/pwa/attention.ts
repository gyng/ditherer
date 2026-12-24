import { useEffect } from "react";
import { isInstalled } from "./install";

/** Keeps the screen on while something runs that nobody touches. */
export const useStayAwake = (isBusy: boolean) => {
  useEffect(() => {
    if (!isBusy || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let isOver = false;
    // The browser lets go of it when the page is hidden.
    const ask = () => {
      if (document.visibilityState !== "visible" || (lock && !lock.released)) return;
      navigator.wakeLock.request("screen").then(
        (given) => {
          if (isOver) void given.release();
          else lock = given;
        },
        // Such as with little battery left. The work goes on anyway.
        () => {},
      );
    };
    ask();
    document.addEventListener("visibilitychange", ask);
    return () => {
      isOver = true;
      document.removeEventListener("visibilitychange", ask);
      void lock?.release();
    };
  }, [isBusy]);
};

/** A dot on the icon of the installed app, if something ended while people were elsewhere. */
export const markFinished = () => {
  if (!isInstalled() || document.hasFocus() || !navigator.setAppBadge) return;
  void navigator.setAppBadge().catch(() => {});
  window.addEventListener("focus", () => void navigator.clearAppBadge?.().catch(() => {}), {
    once: true,
  });
};
