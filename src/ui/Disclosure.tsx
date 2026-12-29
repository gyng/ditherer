import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Caret } from "./Caret";
import { hasMotion, springEasing } from "./spring";
import s from "./Disclosure.module.css";

const OPEN = springEasing({ stiffness: 520, damping: 34 });
const CLOSE = { duration: 120, easing: "ease-out" };

/** Settings most people can leave alone, opened in place. */
export const Disclosure = ({
  label,
  summary,
  remember,
  keepMounted = false,
  children,
}: {
  label: string;
  remember?: string | undefined;
  /** Preserve local form drafts when collapsed. */
  keepMounted?: boolean;
  /** What is set in it, shown while it is closed. */
  summary?: string | undefined;
  children: ReactNode;
}) => {
  const [open, setOpen] = useState(() => {
    try {
      return !!remember && localStorage.getItem(remember) === "open";
    } catch {
      return false;
    }
  });
  /** Stays a moment longer than `open`, to close in sight. */
  const [present, setPresent] = useState(open);
  const id = useId();
  const clipRef = useRef<HTMLDivElement>(null);
  const wasOpenRef = useRef(open);

  useLayoutEffect(() => {
    const clip = clipRef.current;
    if (!clip || wasOpenRef.current === open) return;
    wasOpenRef.current = open;
    // From where it is, as it can be turned around halfway.
    const from = open && !clip.getAnimations?.().length ? 0 : clip.offsetHeight;
    for (const animation of clip.getAnimations?.() ?? []) animation.cancel();
    if (typeof clip.animate !== "function" || !hasMotion(clip)) {
      if (!open) setPresent(false);
      return;
    }
    const to = open ? clip.offsetHeight : 0;
    const animation = clip.animate(
      [
        { height: `${from}px`, opacity: open ? 0 : 1 },
        { height: `${to}px`, opacity: open ? 1 : 0 },
      ],
      { ...(open ? OPEN : CLOSE), fill: open ? "none" : "forwards" },
    );
    if (!open) animation.onfinish = () => setPresent(false);
  }, [open, present]);

  return (
    <div>
      <button
        type="button"
        data-part="disclosure"
        className={s.trigger}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => {
          setOpen(!open);
          if (remember)
            try {
              localStorage.setItem(remember, open ? "closed" : "open");
            } catch {
              /* Storage is optional. */
            }
          if (!open) setPresent(true);
        }}
      >
        {label}
        <Caret />
        {summary && !open ? <span className={s.summary}>{summary}</span> : null}
      </button>
      {present || keepMounted ? (
        <div ref={clipRef} className={s.clip} hidden={!present} inert={!open}>
          <div id={id} role="group" aria-label={label} className={s.content}>
            {children}
          </div>
        </div>
      ) : null}
    </div>
  );
};
