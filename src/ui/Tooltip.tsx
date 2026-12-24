import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cx } from "./cx";
import surface from "./surface.module.css";
import { usePortalContainer } from "./usePortalContainer";
import s from "./Tooltip.module.css";

const DELAY_MS = 450;
/** Moving on to a neighbor this soon after a tip shows the next one at once. */
const WARM_MS = 400;
const GAP = 6;
const EDGE = 8;
/** How often an open tip checks that it is still right. */
const CHECK_MS = 200;

const pictures = new WeakMap<Element, () => ReactNode>();

/** Something to show above the `data-tip` of an element. It is only there while the tip is. */
export const setTipPicture = (element: Element, render: () => ReactNode) => {
  pictures.set(element, render);
};

const clipped = (element: HTMLElement) =>
  [element, ...element.querySelectorAll<HTMLElement>("*")].some(
    (one) => one.scrollWidth > one.clientWidth + 1 && one.clientWidth > 0,
  );

const tipOf = (target: EventTarget | null) => {
  const element = target instanceof Element ? target.closest<HTMLElement>("[data-tip]") : null;
  const text = element?.dataset.tip;
  if (!element || !text) return null;
  // Repeating a name helps only where it is cut off.
  if (text === element.textContent && !clipped(element)) return null;
  return { element, text };
};

const TipText = ({ text }: { text: string }) => {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line.startsWith("- "));
  if (start < 0) return text;
  return (
    <>
      {lines.slice(0, start).join("\n")}
      <ul className={s.list}>
        {lines.slice(start).map((line, index) => {
          const [name, value] = line.replace(/^- /, "").split("\t");
          return (
            <li key={index}>
              <span className={s.row}>
                {name}
                {value ? <span className={s.value}> {value}</span> : null}
              </span>
            </li>
          );
        })}
      </ul>
    </>
  );
};

/**
 * Shows the `data-tip` of whatever is hovered or reached with the keyboard. Mount it once.
 * Lines that start with "- " are a list, with what follows a tab at its right.
 * `data-tip-side="left"` puts it beside instead of below.
 * It only adds to what is there: a control still needs its accessible name.
 */
export const TooltipLayer = () => {
  const container = usePortalContainer();
  const [tip, setTip] = useState<{ element: HTMLElement; text: string; key: number } | null>(null);
  const tipRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let timer = 0;
    let checks = 0;
    let key = 0;
    let current: HTMLElement | null = null;
    let hiddenAt = -Infinity;
    const hide = () => {
      window.clearTimeout(timer);
      window.clearInterval(checks);
      if (current) hiddenAt = performance.now();
      current = null;
      setTip(null);
    };
    const show = (next: ReturnType<typeof tipOf>, delay: number) => {
      window.clearTimeout(timer);
      if (!next) return;
      timer = window.setTimeout(() => {
        if (!next.element.isConnected) return;
        const { element } = next;
        current = element;
        key += 1;
        const opened = key;
        const update = (text: string) =>
          setTip((shown) =>
            shown?.key === opened && shown.text === text ? shown : { element, text, key: opened },
          );
        update(next.text);
        window.clearInterval(checks);
        checks = window.setInterval(() => {
          const text = element.isConnected && element.dataset.tip;
          if (text) update(text);
          else hide();
        }, CHECK_MS);
      }, delay);
    };
    const onOver = (event: PointerEvent) => {
      if (event.pointerType === "touch" || event.buttons) return;
      const next = tipOf(event.target);
      if (next && next.element === current) return;
      hide();
      show(next, performance.now() - hiddenAt < WARM_MS ? 0 : DELAY_MS);
    };
    const onFocus = (event: FocusEvent) => {
      if (event.target instanceof Element && event.target.matches(":focus-visible"))
        show(tipOf(event.target), DELAY_MS);
    };
    const options = { capture: true, passive: true };
    const leaving = ["pointerdown", "keydown", "wheel", "scroll", "blur"];
    document.addEventListener("pointerover", onOver, options);
    document.documentElement.addEventListener("pointerleave", hide);
    document.addEventListener("focusin", onFocus);
    for (const name of leaving) document.addEventListener(name, hide, options);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(checks);
      document.removeEventListener("pointerover", onOver, options);
      document.documentElement.removeEventListener("pointerleave", hide);
      document.removeEventListener("focusin", onFocus);
      for (const name of leaving) document.removeEventListener(name, hide, options);
    };
  }, []);

  useLayoutEffect(() => {
    const box = tipRef.current;
    if (!tip || !box) return;
    const place = () => {
      const at = tip.element.getBoundingClientRect();
      const beside = at.left - GAP - box.offsetWidth;
      if (tip.element.dataset.tipSide === "left" && beside >= EDGE) {
        box.style.left = `${beside}px`;
        box.style.top = `${Math.max(EDGE, at.top + (at.height - box.offsetHeight) / 2)}px`;
        box.style.transformOrigin = "right";
        return;
      }
      const above = at.bottom + GAP + box.offsetHeight + EDGE > window.innerHeight;
      const left = at.left + at.width / 2 - box.offsetWidth / 2;
      const top = above ? at.top - GAP - box.offsetHeight : at.bottom + GAP;
      box.style.left = `${Math.max(EDGE, Math.min(left, window.innerWidth - box.offsetWidth - EDGE))}px`;
      box.style.top = `${Math.max(EDGE, top)}px`;
      box.style.transformOrigin = above ? "bottom" : "top";
    };
    place();
    // A picture in it can come later.
    const observer = new ResizeObserver(place);
    observer.observe(box);
    return () => observer.disconnect();
  }, [tip]);

  return tip && container
    ? createPortal(
        <div
          // Afresh for each element, so that each one pops.
          key={tip.key}
          ref={tipRef}
          role="tooltip"
          data-part="surface"
          data-state="open"
          className={cx(surface.surface, s.tip)}
        >
          {pictures.get(tip.element)?.()}
          <TipText text={tip.text} />
        </div>,
        container,
      )
    : null;
};
