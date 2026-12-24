import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import { useCalmFilter } from "context/useFilter";
import { keyTimes, moveKeys } from "utils/keyframes";
import { formatTime } from "./formatTime";
import type { ShellApp } from "./types";
import s from "./SeekBar.module.css";

type SeekKeysProps = {
  video: ShellApp["video"];
  duration: number;
  /** The time under a place on the screen. */
  timeAt: (clientX: number) => number;
};

/** The keyframes of the open filter, to go to, drag or delete. */
export const SeekKeys = ({ video, duration, timeAt }: SeekKeysProps) => {
  const { state, actions } = useCalmFilter();
  const entry = state.chain[state.activeIndex];
  const keys = entry?.keys;
  const [held, setHeld] = useState<number | null>(null);
  const letGoRef = useRef<(() => void) | null>(null);
  useEffect(() => () => letGoRef.current?.(), []);
  if (!entry || !keys) return null;

  const move = (from: number, to: number | null) =>
    actions.chainSetKeys(entry.id, moveKeys(keys, from, to));

  const drag = (event: PointerEvent<HTMLElement>, from: number) => {
    if (event.button !== 0 || event.ctrlKey) return;
    event.preventDefault();
    const { pointerId, clientX: startX } = event;
    event.currentTarget.focus({ preventScroll: true, focusVisible: false } as FocusOptions);
    let to: number | null = null;
    const follow = (next: globalThis.PointerEvent) => {
      if (next.pointerId !== pointerId || (to === null && Math.abs(next.clientX - startX) < 3))
        return;
      to = timeAt(next.clientX);
      // From where they were each time, so that passing another does not take it along.
      actions.chainSetKeys(entry.id, moveKeys(keys, from, to));
      setHeld(to);
    };
    const ends = ["pointerup", "pointercancel", "blur"] as const;
    const letGo = () => {
      letGoRef.current = null;
      window.removeEventListener("pointermove", follow);
      for (const end of ends) window.removeEventListener(end, letGo);
      setHeld(null);
      video.seek(to ?? from);
    };
    letGoRef.current?.();
    letGoRef.current = letGo;
    window.addEventListener("pointermove", follow);
    for (const end of ends) window.addEventListener(end, letGo);
  };

  const onKeyDown = (event: KeyboardEvent, time: number) => {
    const direction = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (event.key === "Enter" || event.key === " ") video.seek(time);
    else if (event.key === "Delete" || event.key === "Backspace") move(time, null);
    else if (direction) {
      const step = direction * (event.shiftKey ? 1 : 0.1);
      move(time, Math.max(0, Math.min(duration, time + step)));
    } else return;
    event.preventDefault();
  };

  return (
    <div className={s.keys} role="group" aria-label={`${entry.displayName} keyframes`}>
      {keyTimes(keys)
        // Times are rounded, so the last can be just past the end. Others are of a longer video.
        .filter((time) => time < duration + 0.01)
        .map((time, index) => (
          <button
            // By place, so that one keeps focus while it moves.
            key={index}
            type="button"
            className={s.keyframe}
            data-held={held !== null && Math.abs(held - time) < 0.02 ? "" : undefined}
            style={{ left: `${Math.min(1, time / duration) * 100}%` }}
            aria-label={`Keyframe at ${formatTime(time)}`}
            data-tip={formatTime(time)}
            onPointerDown={(event) => drag(event, time)}
            onKeyDown={(event) => onKeyDown(event, time)}
          />
        ))}
    </div>
  );
};
