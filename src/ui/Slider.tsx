import { useEffect, useLayoutEffect, useRef, type PointerEvent, type ReactNode } from "react";
import * as RadixSlider from "@radix-ui/react-slider";
import { useFieldDescription } from "./Field";
import { animate, createSpring, hasMotion, rubberBand, wantsStill } from "./spring";
import s from "./Slider.module.css";

type Moving = {
  now: () => number;
  perSecond: number;
  /** Where it goes on from after its end, when that is not the start. */
  from?: number | undefined;
};

export type SliderProps = {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number | undefined;
  onChange: (value: number) => void;
  disabled?: boolean | undefined;
  /** Drawn on the track, under the thumb. */
  onTrack?: ReactNode;
  /** The pointer took hold of the slider, or let go. */
  onHold?: ((held: boolean) => void) | undefined;
  /** For a value that moves by itself: the thumb glides on between the updates. */
  moving?: Moving | undefined;
};

/** Pixels per second at which the thumb is stretched the most. */
const FAST = 1600;
/** To a place the thumb was not dragged to: a click on the track, or Reset. */
const GLIDE = { duration: 180, easing: "cubic-bezier(0.2, 0.9, 0.3, 1)" };
/** How far a moving thumb may be off before it is put right, in seconds of its own movement. */
const DRIFT = 0.12;

/**
 * Gives the thumb some weight: it stretches with speed, gives a little past the ends,
 * and swings back when let go. Only for the eye; the value does not depend on it.
 */
const useThumbPhysics = (ratio: number, moving: Moving | undefined) => {
  const thumbRef = useRef<HTMLSpanElement>(null);
  const glideRef = useRef<Animation | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  /** The pointer has moved since it was pressed, so the thumb is on it. */
  const draggingRef = useRef(false);
  const ratioRef = useRef(ratio);
  const perSecond = moving?.perSecond ?? 0;
  const runSpeedRef = useRef(0);

  const place = () => {
    const before = ratioRef.current;
    ratioRef.current = ratio;
    const thumb = thumbRef.current;
    const root = thumb?.closest<HTMLElement>('[data-part="slider"]');
    if (!thumb || !root) return;
    const running = runSpeedRef.current > 0;
    const endRun = () => {
      runSpeedRef.current = 0;
      root.removeAttribute("data-moving");
      glideRef.current?.cancel();
      glideRef.current = null;
    };
    // The skin is only read for a start, as this comes with every frame of a video.
    if ((running ? wantsStill() : !hasMotion(thumb)) || typeof thumb.animate !== "function") {
      endRun();
      return;
    }
    const travel = root.offsetWidth - thumb.offsetWidth;
    const half = thumb.offsetWidth / 2;
    const offset = Number.parseFloat(getComputedStyle(thumb).translate) || 0;
    /** Where the eye sees it, from 0 to 1. */
    const shown = running ? (offset - half) / travel : before + offset / travel;

    if (moving && !draggingRef.current) {
      // One even run to the end, which the browser keeps up while the page is busy. New values
      // leave it alone, as putting it right by a pixel each time is what the eye sees as jerks.
      const now = moving.now();
      const off = now - shown;
      const allowed = Math.max(perSecond * DRIFT, 1.5 / travel);
      if (runSpeedRef.current === perSecond && Math.abs(off) < allowed) return;
      const start = moving.from ?? 0;
      const looped = off < -allowed && Math.abs(now - start) < Math.max(perSecond / 4, 0.02);
      const from = looped ? start : shown;
      const behind = now - from;
      // A little off, it hurries or dawdles until they meet, and never goes back.
      const join =
        Math.abs(behind) > perSecond
          ? GLIDE.duration
          : ((behind > 0 ? behind : -2 * behind) / perSecond) * 1000;
      const meets = Math.min(1, now + (perSecond * join) / 1000);
      const rest = ((1 - meets) / perSecond) * 1000;
      const at = (part: number) => `${half + part * travel}px 0`;
      endRun();
      runSpeedRef.current = perSecond;
      root.setAttribute("data-moving", "");
      glideRef.current = thumb.animate(
        [
          { translate: at(from) },
          { translate: at(meets), offset: join / Math.max(1, join + rest) },
          { translate: at(1) },
        ],
        { duration: Math.max(1, join + rest), fill: "forwards" },
      );
      glideRef.current.startTime = document.timeline.currentTime;
      return;
    }

    if (running) endRun();
    // Under the pointer it stays, and small steps, such as arrow keys, are smooth as they are.
    if (draggingRef.current || (!running && !(Math.abs(before - ratio) > 0.03))) return;
    glideRef.current?.cancel();
    glideRef.current = thumb.animate(
      [{ translate: `${(shown - ratio) * travel}px 0` }, { translate: "0px 0" }],
      GLIDE,
    );
  };
  const placeRef = useRef(place);
  placeRef.current = place;
  useLayoutEffect(() => placeRef.current(), [ratio, perSecond]);
  useEffect(() => {
    if (!perSecond) return;
    // In case the value stops coming, as when a video has to load.
    const timer = window.setInterval(() => placeRef.current(), 1000);
    return () => window.clearInterval(timer);
  }, [perSecond]);
  useEffect(() => () => stopRef.current?.(), []);

  return {
    thumbRef,
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      const thumb = thumbRef.current;
      draggingRef.current = false;
      stopRef.current?.();
      if (!thumb || !hasMotion(thumb)) return;
      const { pointerId } = event;
      const { left, right } = event.currentTarget.getBoundingClientRect();
      const stretch = createSpring(0, { stiffness: 380, damping: 15 });
      const pull = createSpring(0, { stiffness: 520, damping: 20 });
      let x = event.clientX;
      let seen = x;
      let held = true;
      const stopFrames = animate((seconds) => {
        const speed = seconds > 0 ? Math.abs(x - seen) / seconds : 0;
        seen = x;
        stretch.target = held ? Math.min(1, speed / FAST) : 0;
        pull.target = held ? rubberBand(x - Math.min(right, Math.max(left, x)), 7) : 0;
        const moving = [stretch.step(seconds), pull.step(seconds)].some(Boolean);
        const wide = 1 + stretch.value * 0.45;
        thumb.style.transform = `translateX(${pull.value}px) scale(${wide}, ${1 / wide})`;
        if (held || moving) return true;
        stop();
        return false;
      });
      const move = (next: globalThis.PointerEvent) => {
        if (next.pointerId !== pointerId) return;
        draggingRef.current = true;
        x = next.clientX;
      };
      const letGo = (next: globalThis.PointerEvent) => {
        if (next.pointerId !== pointerId) return;
        held = false;
        draggingRef.current = false;
      };
      const stop = () => {
        stopRef.current = null;
        stopFrames();
        thumb.style.transform = "";
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", letGo);
        window.removeEventListener("pointercancel", letGo);
      };
      stopRef.current = stop;
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", letGo);
      window.addEventListener("pointercancel", letGo);
    },
  };
};

/** On a Mac, a click with Control held is a right click. */
const opensMenu = (event: PointerEvent) =>
  event.button !== 0 || (event.ctrlKey && /Mac/.test(navigator.platform));

export const Slider = ({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  disabled,
  onTrack,
  onHold,
  moving,
}: SliderProps) => {
  const description = useFieldDescription();
  const valueAtPress = useRef(value);
  const onHoldRef = useRef(onHold);
  onHoldRef.current = onHold;
  const letGoRef = useRef<(() => void) | null>(null);
  useEffect(() => () => letGoRef.current?.(), []);
  // Heard on the window, as the release can be anywhere, or never come if the window loses it.
  const hold = () => {
    if (letGoRef.current) return;
    const ends = ["pointerup", "pointercancel", "blur"] as const;
    const letGo = () => {
      letGoRef.current = null;
      for (const end of ends) window.removeEventListener(end, letGo);
      onHoldRef.current?.(false);
    };
    letGoRef.current = letGo;
    for (const end of ends) window.addEventListener(end, letGo);
    onHoldRef.current?.(true);
  };
  const range = max > min ? max - min : Infinity;
  const { thumbRef, onPointerDown } = useThumbPhysics(
    (value - min) / range,
    moving && {
      now: () => (moving.now() - min) / range,
      perSecond: moving.perSecond / range,
      from: moving.from === undefined ? undefined : (moving.from - min) / range,
    },
  );
  return (
    <RadixSlider.Root
      data-part="slider"
      className={s.root}
      value={[value]}
      min={min}
      max={max}
      step={step}
      disabled={disabled ?? false}
      onValueChange={([next]) => onChange(next)}
      onPointerDownCapture={(event) => {
        // Radix would drag with any button, and a menu swallows the release of the one that opens it.
        if (opensMenu(event)) {
          event.stopPropagation();
          return;
        }
        valueAtPress.current = value;
        if (disabled) return;
        hold();
        onPointerDown(event);
      }}
      onPointerCancel={() => {
        // The browser took the touch over to scroll, so it was not meant for the slider.
        if (valueAtPress.current !== value) onChange(valueAtPress.current);
      }}
    >
      <RadixSlider.Track data-part="slider-track" className={s.track} />
      {onTrack}
      <RadixSlider.Thumb
        ref={thumbRef}
        data-part="slider-thumb"
        className={s.thumb}
        aria-label={label}
        aria-describedby={description}
      />
    </RadixSlider.Root>
  );
};
