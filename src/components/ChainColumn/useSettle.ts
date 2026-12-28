import { useCallback, useLayoutEffect, useRef } from "react";
import { hasMotion, springEasing } from "@src/ui/spring";

/** Less than this is not worth a movement. */
const SMALLEST = 4;
/** For a filter whose own options come and go. */
const SPRING = springEasing({ stiffness: 700, damping: 40 });
/** For opening, adding or removing a filter, which should feel immediate. */
const SWITCH = { easing: "ease-out", duration: 80 };

/**
 * Springs rows to their new places when a row grows, shrinks, comes or goes. The page
 * takes its new layout at once, so scrolling is not disturbed; only what is drawn lags.
 * `rows` is anything that changes when a row is added, moved, opened or closed.
 */
export const useSettle = (rows: string) => {
  const columnRef = useRef<HTMLDivElement>(null);
  const boxes = useRef(new Map<Element, { top: number; height: number }>());
  const running = useRef(new Map<Element, Animation[]>());

  const settle = useCallback((timing: KeyframeAnimationOptions) => {
    const column = columnRef.current;
    const list = column?.querySelector("ol");
    if (!column) return;
    // A drag moves the rows itself. Start afresh once it is over.
    if (column.dataset.compact || list?.dataset.sorting) {
      for (const group of running.current.values())
        for (const animation of group) animation.cancel();
      running.current.clear();
      boxes.current.clear();
      return;
    }
    const elements = [...(list?.children ?? []), ...column.children].filter(
      (element): element is HTMLElement => element instanceof HTMLElement && element !== list,
    );
    const before = boxes.current;
    const top = column.getBoundingClientRect().top;
    const moves = hasMotion(column);
    boxes.current = new Map();
    for (const row of elements) {
      const lag = Number.parseFloat(getComputedStyle(row).translate.split(" ")[1]) || 0;
      const box = {
        top: row.getBoundingClientRect().top - top - lag,
        height: row.offsetHeight,
      };
      boxes.current.set(row, box);
      const old = before.get(row);
      if (!old || !moves || !row.animate) continue;
      const by = old.top - box.top;
      const grown = box.height - old.height;
      if (Math.abs(by) < SMALLEST && grown < SMALLEST) continue;
      for (const animation of running.current.get(row) ?? []) animation.cancel();
      const animations: Animation[] = [];
      if (Math.abs(by) >= SMALLEST)
        animations.push(
          row.animate([{ translate: `0 ${by + lag}px` }, { translate: "0 0px" }], timing),
        );
      // What is new shows as the rows below uncover it.
      if (grown >= SMALLEST)
        animations.push(
          row.animate(
            [{ clipPath: `inset(-8px -24px ${grown}px)` }, { clipPath: "inset(-8px -24px 0px)" }],
            timing,
          ),
        );
      running.current.set(row, animations);
    }
    for (const row of running.current.keys())
      if (!boxes.current.has(row)) running.current.delete(row);
  }, []);

  useLayoutEffect(() => {
    settle(SWITCH);
    const observer = new ResizeObserver(() => settle(SPRING));
    for (const row of columnRef.current?.querySelectorAll("ol > li") ?? []) observer.observe(row);
    // The first look after a drag, which may end without any row changing its size.
    const frame = requestAnimationFrame(() => {
      if (boxes.current.size === 0) settle(SWITCH);
    });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [rows, settle]);

  return columnRef;
};
