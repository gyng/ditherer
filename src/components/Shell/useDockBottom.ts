import { useEffect, useRef } from "react";

/** Lets a docked dialog end where the column does, above the lines at the bottom. */
export const useDockBottom = <T extends HTMLElement>() => {
  const ref = useRef<T>(null);
  useEffect(() => {
    const column = ref.current;
    if (!column || typeof ResizeObserver === "undefined") return;
    const root = document.documentElement;
    const observer = new ResizeObserver(() => {
      const below = window.innerHeight - column.getBoundingClientRect().bottom;
      root.style.setProperty("--ui-dock-bottom", `${Math.max(0, below)}px`);
    });
    observer.observe(column);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--ui-dock-bottom");
    };
  }, []);
  return ref;
};
