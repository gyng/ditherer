import { t } from "@src/i18n";
import { useEffect, useLayoutEffect, useRef } from "react";
import type { CSSProperties, KeyboardEvent, MouseEvent, PointerEvent } from "react";
import { leave } from "@src/ui/leave";
import { animate, createSpring, hasMotion } from "@src/ui/spring";
import { clearMark, moveMark, type Mark, type Marks } from "utils/marks";
import { formatTime } from "./formatTime";
import type { ShellApp } from "./types";
import s from "./SeekBar.module.css";

const NAMES = { start: "Start", end: "End" };

/** To a hundredth, which is less than a frame. */
const precise = (seconds: number) => {
  const hundredths = Math.floor(seconds * 100 + 0.001);
  return `${formatTime(hundredths / 100)}.${String(hundredths % 100).padStart(2, "0")}`;
};

/** Pixels per second at which a dragged mark leans the most. */
const FAST = 1200;
const MOST_LEAN = 28;

/** A held mark leans the way it is pulled, and swings upright again. */
const swing = (handle: HTMLElement, startX: number) => {
  if (!hasMotion(handle)) return { pull: () => {}, release: () => {}, stop: () => {} };
  const lean = createSpring(0, { stiffness: 420, damping: 13 });
  let x = startX;
  let seen = x;
  let held = true;
  const stop = () => {
    stopFrames();
    handle.style.removeProperty("--lean");
  };
  const stopFrames = animate((seconds) => {
    const speed = seconds > 0 ? (x - seen) / seconds : 0;
    seen = x;
    lean.target = held ? Math.max(-1, Math.min(1, speed / FAST)) : 0;
    const moving = lean.step(seconds);
    handle.style.setProperty("--lean", `${-lean.value * MOST_LEAN}deg`);
    if (held || moving) return true;
    stop();
    return false;
  });
  return {
    pull: (next: number) => {
      x = next;
    },
    release: () => {
      held = false;
    },
    stop,
  };
};

/** Shrinks away when the marks are cleared. */
const useLeaving = <T extends HTMLElement>() => {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    return () => leave(element, { scale: "1 0" });
  }, []);
  return ref;
};

const placeOf = (marks: Marks, duration: number) =>
  ({
    "--start": marks.start / duration,
    "--end": Math.min(1, marks.end / duration),
  }) as CSSProperties;

/** The line between the marks, which goes under the thumb. */
export const MarkedBand = ({ marks, duration }: { marks: Marks; duration: number }) => (
  <span
    ref={useLeaving<HTMLSpanElement>()}
    className={`${s.marked} ${s.band}`}
    data-part="seek-band"
    style={placeOf(marks, duration)}
  />
);

type SeekMarksProps = {
  video: ShellApp["video"];
  marks: Marks;
  duration: number;
  time: number;
  disabled?: boolean | undefined;
  /** The time under a place on the screen. */
  timeAt: (clientX: number) => number;
  onMenu: (event: MouseEvent, mark: Mark) => void;
};

/** The ends of the marked part, to drag. The picture follows them. */
export const SeekMarks = ({
  video,
  marks,
  duration,
  time,
  disabled,
  timeAt,
  onMenu,
}: SeekMarksProps) => {
  const { setMarks } = video;
  const ref = useLeaving<HTMLDivElement>();
  const letGoRef = useRef<(() => void) | null>(null);
  const stopSwingRef = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      letGoRef.current?.();
      stopSwingRef.current?.();
    },
    [],
  );

  const drag = (event: PointerEvent<HTMLElement>, mark: Mark) => {
    if (event.button !== 0 || event.ctrlKey || disabled) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const bar = ref.current?.parentElement;
    const { pointerId } = event;
    // The option is for the browsers that know it: a drag needs no ring.
    handle.focus({ preventScroll: true, focusVisible: false } as FocusOptions);
    // It is held a little off its middle, and must not jump there.
    const offset = marks[mark] - timeAt(event.clientX);
    stopSwingRef.current?.();
    const swinging = swing(handle, event.clientX);
    stopSwingRef.current = swinging.stop;
    let now = marks;
    let moved = false;
    const move = (next: globalThis.PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      if (!moved) video.scrub(true);
      moved = true;
      swinging.pull(next.clientX);
      now = moveMark(now, mark, timeAt(next.clientX) + offset, duration);
      setMarks(now);
      video.seek(now[mark]);
    };
    const ends = ["pointerup", "pointercancel", "blur", "contextmenu"] as const;
    const letGo = () => {
      letGoRef.current = null;
      window.removeEventListener("pointermove", move);
      for (const end of ends) window.removeEventListener(end, letGo);
      swinging.release();
      if (bar) delete bar.dataset.held;
      delete handle.dataset.held;
      if (!moved) return;
      // A video that plays goes on inside the part. A paused one stays at the mark.
      if (!video.paused) video.seek(time >= now.start && time < now.end ? time : now.start);
      video.scrub(false);
    };
    letGoRef.current?.();
    letGoRef.current = letGo;
    if (bar) bar.dataset.held = "";
    handle.dataset.held = "";
    window.addEventListener("pointermove", move);
    for (const end of ends) window.addEventListener(end, letGo);
  };

  const onKeyDown = (event: KeyboardEvent, mark: Mark) => {
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      setMarks(clearMark(marks, mark, duration));
      return;
    }
    const direction = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
    if (!direction) return;
    event.preventDefault();
    const step = direction * (event.shiftKey ? 1 : 0.1);
    setMarks(moveMark(marks, mark, marks[mark] + step, duration));
  };

  return (
    <div ref={ref} className={s.marked} data-part="seek-marks" style={placeOf(marks, duration)}>
      {(["start", "end"] as const).map((mark) => (
        <span
          key={mark}
          role="slider"
          tabIndex={disabled ? -1 : 0}
          className={s.mark}
          data-mark={mark}
          data-tip={`${t(NAMES[mark])} ${precise(marks[mark])}`}
          aria-label={t("{value} mark", { value: t(NAMES[mark]) })}
          aria-disabled={disabled || undefined}
          aria-valuemin={0}
          aria-valuemax={duration}
          aria-valuenow={marks[mark]}
          aria-valuetext={precise(marks[mark])}
          onPointerDown={(event) => drag(event, mark)}
          onKeyDown={(event) => !disabled && onKeyDown(event, mark)}
          onContextMenu={(event) => !disabled && onMenu(event, mark)}
        />
      ))}
    </div>
  );
};
