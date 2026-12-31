import { t } from "@src/i18n";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import { useCalmFilter } from "context/useFilter";
import { keyTimes, moveKeys, type Keyframes } from "utils/keyframes";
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
  const groupRef = useRef<HTMLDivElement>(null);
  /** What the arrow keys are moving, and how all were before it. */
  const nudgeRef = useRef<{ from: number; at: number; before: Keyframes; after: string } | null>(
    null,
  );
  const focusAtRef = useRef<number | null>(null);
  // Its place in the list changes when it passes another, so focus goes along.
  useLayoutEffect(() => {
    const at = focusAtRef.current;
    focusAtRef.current = null;
    if (at === null || !groupRef.current?.contains(document.activeElement)) return;
    [...groupRef.current.querySelectorAll<HTMLElement>("button")]
      .find((button) => Math.abs(Number(button.dataset.time) - at) < 0.02)
      ?.focus();
  }, [keys]);
  if (!entry || !keys) return null;

  const nudge = (time: number, by: number) => {
    const last = nudgeRef.current;
    const goesOn =
      last && Math.abs(last.at - time) < 0.02 && last.after === JSON.stringify(entry.keys);
    // From where they were at first, so that passing another does not take it along.
    const { from, before } = goesOn ? last : { from: time, before: keys };
    const at = Math.max(0, Math.min(duration, (goesOn ? last.at : time) + by));
    const next = moveKeys(before, from, at);
    nudgeRef.current = { from, at, before, after: JSON.stringify(next) };
    focusAtRef.current = at;
    actions.chainSetKeys(entry.id, next);
  };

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
    else if (event.key === "Delete" || event.key === "Backspace")
      actions.chainSetKeys(entry.id, moveKeys(keys, time, null));
    else if (direction) nudge(time, direction * (event.shiftKey ? 1 : 0.1));
    else return;
    event.preventDefault();
  };

  return (
    <div
      ref={groupRef}
      className={s.keys}
      role="group"
      aria-label={t("{displayName} keyframes", { displayName: entry.displayName })}
    >
      {keyTimes(keys)
        // Times are rounded, so the last can be just past the end. Others are of a longer video.
        .filter((time) => time < duration + 0.01)
        .map((time, index) => (
          <button
            key={index}
            data-time={time}
            type="button"
            className={s.keyframe}
            data-held={held !== null && Math.abs(held - time) < 0.02 ? "" : undefined}
            style={{ left: `${Math.min(1, time / duration) * 100}%` }}
            aria-label={t("Keyframe at {formatTime}", { formatTime: formatTime(time) })}
            data-tip={formatTime(time)}
            onPointerDown={(event) => drag(event, time)}
            onKeyDown={(event) => onKeyDown(event, time)}
          />
        ))}
    </div>
  );
};
