import { useCallback, useLayoutEffect, useRef, type PointerEvent } from "react";
import { flushSync } from "react-dom";
import { createSpring, hasMotion, rubberBand } from "./spring";
import s from "./sortable.module.css";

const DRAG_DISTANCE = 4;
/** Touch scrolls the list, so a finger holds still to lift a row. */
const HOLD_MS = 300;
const HOLD_SLOP = 8;
/** Matches the transition in sortable.module.css. */
const SETTLE_MS = 160;
const EDGE = 32;
/** How far a lifted row can be pulled past the ends of the list. */
const OVERSHOOT = 14;
/** The tilt of a lifted row in degrees: at rest, and at most from its speed. */
const TILT = -0.8;
const LEAN = 2.2;

type Box = { top: number; height: number };

/**
 * Where a lifted row lands. A row gives way once the lifted one covers half of it,
 * and `top` is the lifted row's own top edge.
 */
export const landingIndex = (boxes: Box[], from: number, top: number) => {
  const bottom = top + boxes[from].height;
  const middle = (box: Box) => box.top + box.height / 2;
  const above = boxes.findIndex((box, index) => index < from && top < middle(box));
  if (above >= 0) return above;
  let below = from;
  while (below + 1 < boxes.length && bottom > middle(boxes[below + 1])) below += 1;
  return below;
};

const scrollerOf = (element: HTMLElement) => {
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (
      node.scrollHeight > node.clientHeight &&
      /auto|scroll/.test(getComputedStyle(node).overflowY)
    )
      return node;
  }
  return element.scrollHeight > element.clientHeight ? element : null;
};

/**
 * Reorders a list by dragging its rows: the row lifts, the others make room, and it
 * settles where it lands. Moves elements directly, so nothing renders until the drop.
 * Give each direct child of the list `itemClassName` and spread `handleProps(index)`
 * on the part that starts a drag, which should hold no small buttons, since a shaky
 * press on one would lift the row. Offer buttons or keys that do the same.
 */
export const useSortable = (
  ids: string[],
  onMove: (from: number, to: number) => void,
  onLift?: () => void,
) => {
  const currentListRef = useRef<HTMLOListElement>(null);
  const abortRef = useRef<(() => void) | null>(null);
  const handlersRef = useRef({ onMove, onLift });
  useLayoutEffect(() => {
    handlersRef.current = { onMove, onLift };
  });

  // The rows can change under a drag, or go away with their panel.
  const order = ids.join();
  useLayoutEffect(() => () => abortRef.current?.(), [order]);

  // A finger that lifted a row must not scroll the page as well.
  const heldRef = useRef(false);
  const listRef = useCallback((list: HTMLOListElement | null) => {
    currentListRef.current = list;
    const block = (event: Event) => {
      if (heldRef.current) event.preventDefault();
    };
    list?.addEventListener("touchmove", block, { passive: false });
    list?.addEventListener("contextmenu", block);
    return () => {
      currentListRef.current = null;
      list?.removeEventListener("touchmove", block);
      list?.removeEventListener("contextmenu", block);
    };
  }, []);

  const onPointerDown = (event: PointerEvent<HTMLElement>, from: number) => {
    const list = currentListRef.current;
    if (!list || ids.length < 2 || abortRef.current) return;
    // On a Mac, Control and a click open the context menu, which can keep the release.
    if (event.button !== 0 || event.ctrlKey) return;
    // A press that opened a menu, or one inside it: its events arrive here through React.
    if (event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return;
    const touch = event.pointerType === "touch";
    const { pointerId, clientX: startX, clientY: startY, currentTarget: handle } = event;
    const items = [...list.children] as HTMLElement[];
    const item = items[from];
    let y = startY;
    let grab = 0;
    let to = from;
    let boxes: Box[] = [];
    let scroller: HTMLElement | null = null;
    let scrollStart = 0;
    let scrolled = 0;
    let phase: "waiting" | "dragging" | "settling" = "waiting";
    let hold = 0;
    let settle = 0;
    let frame = 0;
    let lean: ReturnType<typeof createSpring> | null = null;
    let last = { time: 0, y: startY };

    const cleanUp = () => {
      abortRef.current = null;
      heldRef.current = false;
      window.clearTimeout(hold);
      window.clearTimeout(settle);
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", putBack);
      list.style.marginTop = "";
      list.style.minHeight = "";
      delete list.dataset.sorting;
      delete item.dataset.lifted;
      item.style.rotate = "";
      for (const element of items) element.style.transform = "";
    };

    /** The rows around a landed one give way for a moment. */
    const bump = () => {
      if (!hasMotion(list)) return;
      for (const [index, by] of [
        [to - 1, -2],
        [to + 1, 2],
      ])
        list.children[index]?.animate?.(
          [{ translate: "0 0" }, { translate: `0 ${by}px`, offset: 0.3 }, { translate: "0 0" }],
          { duration: 220, easing: "ease-out" },
        );
    };

    const place = () => {
      const top = y - grab - list.getBoundingClientRect().top + list.scrollTop;
      const end = boxes[boxes.length - 1];
      const inside = Math.min(
        Math.max(top, boxes[0].top),
        end.top + end.height - boxes[from].height,
      );
      const kept = inside + rubberBand(top - inside, OVERSHOOT);
      to = landingIndex(boxes, from, kept);
      item.style.transform = `translateY(${kept - boxes[from].top}px)`;
      items.forEach((element, index) => {
        if (index === from) return;
        const shift = index > from && index <= to ? -1 : index < from && index >= to ? 1 : 0;
        element.style.transform = shift ? `translateY(${shift * boxes[from].height}px)` : "";
      });
    };

    const swing = (now: number) => {
      const seconds = (now - last.time) / 1000;
      if (lean && last.time && seconds > 0) {
        const speed = (y - last.y) / seconds;
        lean.target = TILT + Math.max(-1, Math.min(1, speed / 900)) * LEAN;
        lean.step(seconds);
        item.style.rotate = `${lean.value}deg`;
      }
      last = { time: now, y };
    };

    const autoScroll = (now: number) => {
      swing(now);
      if (scroller) {
        const { top, bottom } = scroller.getBoundingClientRect();
        const push = y < top + EDGE ? y - top - EDGE : y > bottom - EDGE ? y - bottom + EDGE : 0;
        if (push) scroller.scrollTop += Math.max(-12, Math.min(12, push / 3));
        // The wheel scrolls it as well.
        if (scroller.scrollTop !== scrolled) place();
        scrolled = scroller.scrollTop;
      }
      frame = requestAnimationFrame(autoScroll);
    };

    const lift = () => {
      phase = "dragging";
      heldRef.current = touch;
      handlersRef.current.onLift?.();
      scroller = scrollerOf(item);
      scrollStart = scroller?.scrollTop ?? 0;
      const { top } = item.getBoundingClientRect();
      const { offsetHeight } = list;
      grab = startY - top;
      // A list may hide parts of its rows while it is sorted. Give that space back
      // above it, so the row stays under the pointer and nothing below it moves.
      list.dataset.sorting = "true";
      list.style.minHeight = `${offsetHeight}px`;
      const gap = top - item.getBoundingClientRect().top;
      if (gap > 0) {
        list.style.marginTop = `${gap}px`;
        list.style.minHeight = `${offsetHeight - gap}px`;
      }
      item.dataset.lifted = "true";
      if (hasMotion(item)) lean = createSpring(0, { stiffness: 260, damping: 13 });
      handle.setPointerCapture(pointerId);
      const origin = list.getBoundingClientRect().top - list.scrollTop;
      boxes = items.map((element) => {
        const box = element.getBoundingClientRect();
        return { top: box.top - origin, height: box.height };
      });
      scrolled = scroller?.scrollTop ?? 0;
      if (touch) navigator.vibrate?.(10);
      place();
      frame = requestAnimationFrame(autoScroll);
    };

    const finish = (target: number) => {
      phase = "settling";
      to = target;
      cancelAnimationFrame(frame);
      const slot =
        to > from ? boxes[to].top + boxes[to].height - boxes[from].height : boxes[to].top;
      item.dataset.lifted = "settling";
      item.style.rotate = "";
      item.style.transform = `translateY(${slot - boxes[from].top}px)`;
      if (to === from)
        for (const element of items) if (element !== item) element.style.transform = "";
      // The click that ends a drag must not press the row.
      const swallow = (click: MouseEvent) => {
        click.preventDefault();
        click.stopPropagation();
      };
      window.addEventListener("click", swallow, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener("click", swallow, true));
      const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      settle = window.setTimeout(
        () => {
          abortRef.current = null;
          // Rendered in the same frame as the reset, so the rows do not jump.
          if (to !== from) flushSync(() => handlersRef.current.onMove(from, to));
          cleanUp();
          bump();
          if (to !== from) item.scrollIntoView({ block: "nearest" });
          else if (scroller) scroller.scrollTop = scrollStart;
        },
        still ? 0 : SETTLE_MS,
      );
    };

    const move = (next: globalThis.PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      // Released where no event could say so, such as in a system menu.
      if (next.buttons === 0) return putBack();
      const distance = Math.hypot(next.clientX - startX, next.clientY - startY);
      y = next.clientY;
      if (phase === "dragging") place();
      else if (phase === "waiting" && touch && distance > HOLD_SLOP) cleanUp();
      else if (phase === "waiting" && !touch && distance > DRAG_DISTANCE) lift();
    };
    const end = (next: globalThis.PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      if (phase === "waiting") cleanUp();
      else if (phase === "dragging") finish(to);
    };
    const putBack = () => {
      if (phase === "waiting") cleanUp();
      else if (phase === "dragging") finish(from);
    };
    const cancel = (next: globalThis.PointerEvent) => {
      if (next.pointerId === pointerId) putBack();
    };
    const onKeyDown = (key: KeyboardEvent) => {
      if (key.key !== "Escape" || phase === "waiting") return;
      // On the window, to act before a panel closes on the same key.
      key.preventDefault();
      key.stopPropagation();
      if (phase === "dragging") finish(from);
    };

    abortRef.current = cleanUp;
    if (touch) hold = window.setTimeout(lift, HOLD_MS);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", putBack);
  };

  return {
    listRef,
    itemClassName: s.item,
    handleProps: (index: number) => ({
      "data-sortable": ids.length > 1 || undefined,
      onPointerDown: (event: PointerEvent<HTMLElement>) => onPointerDown(event, index),
    }),
  };
};
