const HOLD_MS = 450;
const STILL = 8;

/** The click that ends a drag must not do what a tap does. That of a new press must. */
export const swallowClick = () => {
  const swallow = (click: MouseEvent) => {
    click.preventDefault();
    click.stopPropagation();
    stop();
  };
  const stop = () => {
    window.clearTimeout(timer);
    window.removeEventListener("click", swallow, true);
    window.removeEventListener("pointerdown", stop, true);
  };
  const timer = window.setTimeout(stop, 50);
  window.addEventListener("click", swallow, true);
  window.addEventListener("pointerdown", stop, true);
};

/**
 * On touch, a long press inside `[data-long-press]` opens the menu that a right click does. Some
 * browsers send that event for it and some do not, so it is always made here.
 */
export const watchLongPress = () => {
  let stop = () => {};
  const isInside = (target: EventTarget | null): target is Element =>
    target instanceof Element &&
    Boolean(target.closest("[data-long-press]")) &&
    // The picture has another use for it while someone draws.
    !target.closest("[data-draws]");
  const onDown = (down: PointerEvent) => {
    stop();
    const { target } = down;
    // A second finger ends the press of the first.
    if (down.pointerType !== "touch" || !down.isPrimary || !isInside(target)) return;
    let opened = false;
    // A click and mouse events follow a touch. They would play the video, and take the focus from
    // the menu, which closes it.
    const onLift = (event: Event) => {
      if (opened && event.cancelable) event.preventDefault();
    };
    const timer = window.setTimeout(() => {
      opened = true;
      navigator.vibrate?.(8);
      target.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: down.clientX,
          clientY: down.clientY,
        }),
      );
    }, HOLD_MS);
    // These stay with the element that was touched, and come after the pointer events.
    target.addEventListener("touchend", onLift, { once: true, passive: false });
    const onMove = (event: PointerEvent) => {
      if (Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) > STILL)
        window.clearTimeout(timer);
    };
    const onEnd = () => stop();
    stop = () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      stop = () => {};
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
  };
  const onMenu = (event: MouseEvent) => {
    if ((event as PointerEvent).pointerType === "touch" && isInside(event.target)) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  document.addEventListener("pointerdown", onDown, true);
  document.addEventListener("contextmenu", onMenu, true);
  return () => {
    stop();
    document.removeEventListener("pointerdown", onDown, true);
    document.removeEventListener("contextmenu", onMenu, true);
  };
};
