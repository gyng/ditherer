import {
  useEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type CSSProperties,
} from "react";

import { cx } from "./cx";
import s from "./glitch.module.css";

/**
 * Text that breaks up letter by letter while the mouse is over the control or heading it is in,
 * as the app's title does. It is plain text the rest of the time.
 */
export const Glitch = ({
  children,
  className,
  ...props
}: ComponentPropsWithoutRef<"span"> & { children: string }) => {
  const textRef = useRef<HTMLSpanElement>(null);
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    const text = textRef.current;
    const area = text?.closest("button, a, h1, h2, h3");
    if (!text || !area) return;
    const start = (event: Event) => {
      if ((event as PointerEvent).pointerType !== "mouse") return;
      // Skins with other fonts have no time for it.
      const time = Number.parseFloat(getComputedStyle(text).getPropertyValue("--ui-glitch"));
      const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      if (time > 0 && !calm) setBroken(true);
    };
    const stop = () => setBroken(false);
    area.addEventListener("pointerenter", start);
    area.addEventListener("pointerleave", stop);
    return () => {
      area.removeEventListener("pointerenter", start);
      area.removeEventListener("pointerleave", stop);
    };
  }, []);

  return (
    <span {...props} ref={textRef} className={cx(s.text, className)}>
      {broken
        ? [...children].map((letter, index) => (
            <span key={index} className={s.letter} style={{ "--i": index } as CSSProperties}>
              {letter}
            </span>
          ))
        : children}
    </span>
  );
};
