import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { setValues } from "components/ChainColumn/setValues";
import { useFilter } from "context/useFilter";
import { cameraEntry, turnCamera } from "utils/camera";
import { optionsAt, videoTimeOf } from "utils/keyframes";

const DRAG_DISTANCE = 4;
/** Windows asks for a menu as the button comes up, right after the drag. */
const MENU_MS = 100;

/**
 * Turns the camera of a 3D filter with the right button. A press that does not move still opens the
 * menu, but only as the button comes up: macOS and Linux ask for it on the way down.
 */
export const useCameraDrag = (
  stage: HTMLElement | null,
  picture: RefObject<HTMLElement | null>,
  enabled: boolean,
) => {
  const { state, actions } = useFilter();
  const [turning, setTurning] = useState(false);
  const latest = { state, actions, enabled };
  const latestRef = useRef(latest);
  latestRef.current = latest;

  useEffect(() => {
    if (!stage) return;
    let stop = () => {};
    /** What a press does with the menu that the browser asks for. */
    let hold: { moved: boolean; asked: boolean } | null = null;
    let turnedAt = -Infinity;
    const onMenu = (event: MouseEvent) => {
      const after = event.timeStamp - turnedAt < MENU_MS;
      if (!hold && !after) return;
      event.preventDefault();
      event.stopPropagation();
      if (hold) hold.asked = true;
    };
    const onDown = (down: PointerEvent) => {
      const { state, enabled } = latestRef.current;
      if (!enabled || down.button !== 2 || down.pointerType === "touch") return;
      const found = cameraEntry(state.chain, state.activeIndex);
      const box = picture.current?.getBoundingClientRect();
      if (!found || !box?.width || !box.height) return;
      const { entry, index } = found;
      const { id, filter } = entry;
      const from = optionsAt(entry, videoTimeOf(state)) ?? {};
      // Kept for the whole drag, so that over a playing video it sets one keyframe.
      const time = videoTimeOf(state) === null ? null : (state.video?.currentTime ?? 0);
      stop();
      const held = { moved: false, asked: false };
      hold = held;
      const move = (event: PointerEvent) => {
        if (event.pointerId !== down.pointerId) return;
        // The release can be missed, such as over another window.
        if (!(event.buttons & 2)) return stop();
        const x = event.clientX - down.clientX,
          y = event.clientY - down.clientY;
        if (!held.moved && Math.hypot(x, y) < DRAG_DISTANCE) return;
        held.moved = true;
        setTurning(true);
        const { state, actions } = latestRef.current;
        const at = state.chain[index]?.id === id ? index : -1;
        const now = state.chain[at];
        if (!now) return stop();
        const values = turnCamera(filter, from, x / box.width, y / box.height);
        setValues(actions, now, now.filter.options ?? {}, values, time, at);
      };
      const up = (event: PointerEvent) => {
        if (event.pointerId !== down.pointerId) return;
        const { moved, asked } = held;
        stop();
        if (moved) turnedAt = event.timeStamp;
        else if (asked && event.type === "pointerup")
          down.target?.dispatchEvent(
            new MouseEvent("contextmenu", {
              bubbles: true,
              cancelable: true,
              button: 2,
              clientX: down.clientX,
              clientY: down.clientY,
            }),
          );
      };
      const lose = () => stop();
      stop = () => {
        hold = null;
        stop = () => {};
        setTurning(false);
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        window.removeEventListener("blur", lose);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
      window.addEventListener("blur", lose);
    };
    stage.addEventListener("pointerdown", onDown);
    stage.addEventListener("contextmenu", onMenu, true);
    return () => {
      stop();
      stage.removeEventListener("pointerdown", onDown);
      stage.removeEventListener("contextmenu", onMenu, true);
    };
  }, [stage, picture]);

  return turning;
};
