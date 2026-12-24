import { useEffect, useRef, useState } from "react";
import { swallowClick } from "@src/ui/longPress";
import type { ZoomControl } from "./useZoom";

const DRAG_DISTANCE = 4;
const TAP_DISTANCE = 12;
const TAP_MS = 350;
/** For so long after a pen, a touch is that of the hand that holds it. */
const PEN_MS = 500;
const TYPING = "input:not([type='range']), textarea, select, [contenteditable]";
const CONTROLS =
  "button, input, textarea, select, a, [role='slider'], [contenteditable], [data-draws]";

/** Safari's own events for a pinch on a touchpad. */
type GestureEvent = UIEvent & { scale: number; clientX: number; clientY: number };

/**
 * Browsers do not say what turned. A touchpad reports the distance the fingers moved,
 * which older `wheelDelta` gives in thirds; a mouse wheel reports notches.
 */
export const isTouchpad = (event: WheelEvent) => {
  const { wheelDeltaX = 0, wheelDeltaY = 0 } = event as WheelEvent & {
    wheelDeltaX?: number;
    wheelDeltaY?: number;
  };
  if (event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL) return false;
  // `wheelDelta` is whole, and the distance may not be.
  if (wheelDeltaY) return Math.abs(wheelDeltaY + event.deltaY * 3) < 3;
  if (wheelDeltaX) return Math.abs(wheelDeltaX + event.deltaX * 3) < 3;
  return true;
};

/** The speed of a pointer over its last moments, in pixels per second. */
const trackSpeed = () => {
  const WINDOW = 80;
  let seen: { time: number; x: number; y: number }[] = [];
  return {
    add: ({ timeStamp: time, clientX: x, clientY: y }: PointerEvent) => {
      seen = [...seen.filter((point) => time - point.time < WINDOW), { time, x, y }];
    },
    at: ({ timeStamp }: Event) => {
      const [first] = seen;
      const last = seen[seen.length - 1];
      // One that rested before it was let go of was put there.
      if (!first || last.time - first.time < 8 || timeStamp - last.time > 90) return { x: 0, y: 0 };
      const seconds = (last.time - first.time) / 1000;
      return { x: (last.x - first.x) / seconds, y: (last.y - first.y) / seconds };
    },
  };
};

/**
 * Pinch or turn the wheel to zoom at the pointer. Scroll with two fingers, drag, or hold
 * Space and drag to pan. `centerOf` gives the middle of the picture under an event.
 */
export const useZoomGestures = (
  stage: HTMLElement | null,
  control: ZoomControl,
  enabled: boolean,
  centerOf: (target: EventTarget | null) => { x: number; y: number },
  /** Two or more fingers that touched and left, without moving. */
  onTap?: (fingers: number) => void,
) => {
  const [space, setSpace] = useState(false);
  const [panning, setPanning] = useState(false);
  const latest = { control, enabled, centerOf, space, onTap };
  const latestRef = useRef(latest);
  latestRef.current = latest;

  useEffect(() => {
    if (!stage) return;
    const pointOf = (event: { clientX: number; clientY: number; target: EventTarget | null }) => {
      const center = latestRef.current.centerOf(event.target);
      return { x: event.clientX - center.x, y: event.clientY - center.y };
    };
    const onWheel = (event: WheelEvent) => {
      const { control, enabled } = latestRef.current;
      if (!enabled) return;
      event.preventDefault();
      const pinch = event.ctrlKey || event.metaKey;
      if (!pinch && isTouchpad(event)) {
        control.pan(-event.deltaX, -event.deltaY);
        return;
      }
      const lines =
        event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? event.deltaY : event.deltaY * 33;
      // A pinch sends small numbers, and a notch of a wheel around a hundred.
      const fine = pinch && Math.abs(lines) < 50;
      const step = fine ? lines / 100 : Math.sign(lines) * 0.18;
      control.by(Math.exp(-step), pointOf(event), fine ? "pinch" : "step");
    };

    let pinched = 1;
    const onGestureStart = (event: Event) => {
      event.preventDefault();
      pinched = 1;
    };
    const onGestureChange = (event: Event) => {
      event.preventDefault();
      const { scale } = event as GestureEvent;
      if (latestRef.current.enabled)
        latestRef.current.control.by(scale / pinched, pointOf(event as GestureEvent), "pinch");
      pinched = scale;
    };

    const touches = new Map<number, { x: number; y: number }>();
    let touched = false;
    /** Of a tap: when it began, with how many fingers, and where they were. */
    let tap = { time: 0, fingers: 0, places: new Map<number, { x: number; y: number }>() };
    let flick = trackSpeed();
    /** When a pen was last on the screen or just above it. */
    let penAt = -Infinity;
    let penDown = false;
    const onPen = (event: PointerEvent) => {
      if (event.pointerType !== "pen") return;
      penAt = event.timeStamp;
      // The release can be missed, such as over another window.
      penDown = event.buttons > 0;
      if (event.type !== "pointerdown") return;
      // What touches by now is the hand that holds it.
      if (touches.size > 0) latestRef.current.control.release({ x: 0, y: 0 });
      touches.clear();
    };
    const onTouchDown = (event: PointerEvent) => {
      if (penDown || event.timeStamp - penAt < PEN_MS) return;
      if (event.pointerType !== "touch" || !latestRef.current.enabled) return;
      if (touches.size === 0) {
        touched = false;
        tap = { time: event.timeStamp, fingers: 0, places: new Map() };
        latestRef.current.control.hold();
      }
      flick = trackSpeed();
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      tap.fingers = Math.max(tap.fingers, touches.size);
      tap.places.set(event.pointerId, { x: event.clientX, y: event.clientY });
    };
    /** One finger pans, and two also zoom. The divider keeps a single finger. */
    const onTouchMove = (event: PointerEvent) => {
      const from = touches.get(event.pointerId);
      if (!from) return;
      const to = { x: event.clientX, y: event.clientY };
      const began = tap.places.get(event.pointerId);
      if (!began || Math.hypot(to.x - began.x, to.y - began.y) > TAP_DISTANCE) tap.fingers = 0;
      const { control } = latestRef.current;
      const other = [...touches].find(([id]) => id !== event.pointerId)?.[1];
      if (!other) {
        const under = event.target instanceof Element && event.target.closest(CONTROLS);
        // While a pen draws, the picture is there for a finger to move, but not for a mouse.
        if (under && !under.matches("[data-pans]")) return;
        if (!touched && Math.hypot(to.x - from.x, to.y - from.y) < DRAG_DISTANCE) return;
        control.drag(to.x - from.x, to.y - from.y);
        flick.add(event);
      } else {
        const spread = (point: { x: number; y: number }) =>
          Math.max(1, Math.hypot(point.x - other.x, point.y - other.y));
        const middle = { clientX: (to.x + other.x) / 2, clientY: (to.y + other.y) / 2 };
        control.pan((to.x - from.x) / 2, (to.y - from.y) / 2);
        control.by(
          spread(to) / spread(from),
          pointOf({ ...middle, target: event.target }),
          "pinch",
        );
      }
      touched = true;
      touches.set(event.pointerId, to);
    };
    const onTouchEnd = (event: PointerEvent) => {
      if (!touches.delete(event.pointerId) || touches.size > 0) return;
      if (
        event.type === "pointerup" &&
        tap.fingers > 1 &&
        event.timeStamp - tap.time < TAP_MS &&
        latestRef.current.onTap
      ) {
        latestRef.current.control.release({ x: 0, y: 0 });
        swallowClick();
        latestRef.current.onTap(tap.fingers);
        return;
      }
      if (!touched) return;
      latestRef.current.control.release(flick.at(event));
      swallowClick();
    };

    let stop = () => {};
    const onPointerDown = (down: PointerEvent) => {
      const { enabled, space } = latestRef.current;
      const target = down.target as Element;
      if (!enabled || down.pointerType === "touch" || (down.button !== 0 && down.button !== 1))
        return;
      // The divider and buttons have drags and clicks of their own.
      if (!space && down.button === 0 && target.closest(CONTROLS)) return;
      // Keeps the middle button from scrolling. Otherwise focus moves as it always does.
      if (down.button === 1) down.preventDefault();
      let last = { x: down.clientX, y: down.clientY };
      let moved = false;
      const speed = trackSpeed();
      latestRef.current.control.hold();
      const move = (event: PointerEvent) => {
        if (event.pointerId !== down.pointerId) return;
        if (
          !moved &&
          Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) < DRAG_DISTANCE
        )
          return;
        moved = true;
        setPanning(true);
        latestRef.current.control.drag(event.clientX - last.x, event.clientY - last.y);
        speed.add(event);
        last = { x: event.clientX, y: event.clientY };
      };
      const end = (event: Event) => {
        stop();
        if (!moved) return;
        latestRef.current.control.release(speed.at(event));
        swallowClick();
      };
      stop = () => {
        setPanning(false);
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", end);
        window.removeEventListener("pointercancel", end);
        window.removeEventListener("blur", end);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", end);
      window.addEventListener("pointercancel", end);
      window.addEventListener("blur", end);
    };

    /** What a click left the focus on. Browsers show that as from the keyboard once a key is pressed. */
    let clicked: Element | null = null;
    const onPointerUp = () => {
      clicked = document.activeElement;
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Tab") clicked = null;
      if (event.key !== " " || event.ctrlKey || event.metaKey || event.altKey) return;
      if (latestRef.current.space) {
        event.preventDefault();
        return;
      }
      const { target } = event;
      const control = target instanceof Element && target.closest(CONTROLS);
      // Someone on the keyboard uses Space for the control. One left focused by a click does not count.
      if (
        target instanceof Element &&
        (target.closest(TYPING) ||
          (control &&
            !control.matches("[data-draws]") &&
            target !== clicked &&
            target.matches(":focus-visible")))
      )
        return;
      if (!stage.matches(":hover")) return;
      event.preventDefault();
      setSpace(true);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key !== " " || !latestRef.current.space) return;
      // Some browsers click a focused button as the key comes up.
      event.preventDefault();
      setSpace(false);
    };
    const onBlur = () => setSpace(false);

    stage.addEventListener("wheel", onWheel, { passive: false });
    stage.addEventListener("gesturestart", onGestureStart);
    stage.addEventListener("gesturechange", onGestureChange);
    stage.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointerdown", onPen, true);
    window.addEventListener("pointermove", onPen, true);
    window.addEventListener("pointerup", onPen, true);
    window.addEventListener("pointercancel", onPen, true);
    stage.addEventListener("pointerdown", onTouchDown);
    window.addEventListener("pointermove", onTouchMove);
    window.addEventListener("pointerup", onTouchEnd);
    window.addEventListener("pointercancel", onTouchEnd);
    window.addEventListener("pointerup", onPointerUp, true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      stop();
      stage.removeEventListener("wheel", onWheel);
      stage.removeEventListener("gesturestart", onGestureStart);
      stage.removeEventListener("gesturechange", onGestureChange);
      stage.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerdown", onPen, true);
      window.removeEventListener("pointermove", onPen, true);
      window.removeEventListener("pointerup", onPen, true);
      window.removeEventListener("pointercancel", onPen, true);
      stage.removeEventListener("pointerdown", onTouchDown);
      window.removeEventListener("pointermove", onTouchMove);
      window.removeEventListener("pointerup", onTouchEnd);
      window.removeEventListener("pointercancel", onTouchEnd);
      window.removeEventListener("pointerup", onPointerUp, true);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [stage]);

  return { space, panning };
};
