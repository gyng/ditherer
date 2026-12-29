import { PANELS } from "./panels";
import type { LiveSession } from "@src/live/session";
import { useEffect, useRef } from "react";
import { comboOf, findShortcut } from "utils/shortcuts";
import type { Command } from "./commands";

const TEXT_INPUTS = /^(text|search|number|email|url|tel|password|date|time)$/;
export const isTyping = (target: HTMLElement | null) =>
  target instanceof HTMLTextAreaElement ||
  target instanceof HTMLSelectElement ||
  (target instanceof HTMLInputElement && TEXT_INPUTS.test(target.type)) ||
  Boolean(target?.isContentEditable);

/** The others switch something on and off, or open a window. */
const REPEATS =
  /^(undo|redo|zoom-in|zoom-out|brush-smaller|brush-larger|frame-previous|frame-next)$/;

/** Lists use letters to find an item. */
const LISTS = '[role="menu"], [role="listbox"], [role="combobox"], [cmdk-root]';

/** The one place that listens for shortcuts. Each runs the command with its id. */
export const useShortcutKeys = (commands: Command[], live: LiveSession) => {
  const latestRef = useRef(commands);
  latestRef.current = commands;
  useEffect(() => {
    let heldKey = "",
      release: (() => void) | undefined;
    const stop = () => {
      release?.();
      release = undefined;
      heldKey = "";
    };
    const onUp = (e: KeyboardEvent) => {
      if ((e.code || e.key) === heldKey) stop();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      const combo = event.defaultPrevented ? null : comboOf(event);
      const shortcut = combo ? findShortcut(combo) : undefined;
      if (!combo || !shortcut) return;
      const held = /^(Mod|Alt)\+/.test(combo);
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (isTyping(target) && !(held && shortcut.typing)) return;
      if (!held && target?.closest(LISTS)) return;
      // Copying text comes before copying the picture.
      if (combo === "Mod+C" && window.getSelection()?.toString()) return;
      const inDialog = Boolean(document.querySelector('[data-part="dialog"][aria-modal="true"]'));
      const command = latestRef.current.find(({ id }) => id === shortcut.id);
      // Even when it cannot run, the browser must not save or open the page instead.
      if (shortcut.id.startsWith("live-pad-") && !live.active()) return;
      if (held && combo !== "Mod+C") event.preventDefault();
      const safety = /^live-(blackout|safe|freeze|takeover)$/.test(shortcut.id);
      const inLive =
        (shortcut.id.startsWith("live-") ||
          shortcut.id === "toggle-panel" ||
          PANELS.some(({ command }) => command === shortcut.id) ||
          shortcut.id === "audio-filter") &&
        target
          ?.closest("[data-part=dialog]")
          ?.querySelector("[data-live-panel], [data-mixer-panel]");
      if ((inDialog && !safety && !inLive) || !command?.run || command.disabled) return;
      if (
        live.output?.where === "here" &&
        !safety &&
        !shortcut.id.startsWith("live-pad-") &&
        !shortcut.id.startsWith("live-section-") &&
        !["live-fullscreen", "live-close", "live-tap"].includes(shortcut.id)
      )
        return;
      event.preventDefault();
      if (event.repeat && !REPEATS.test(shortcut.id)) return;
      if (command.hold) {
        stop();
        heldKey = event.code || event.key;
        release = command.hold();
      } else command.run();
    };
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", stop);
    window.addEventListener("keydown", onKeyDown);
    live.forward = onKeyDown;
    return () => {
      stop();
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", stop);
      window.removeEventListener("keydown", onKeyDown);
      live.forward = () => {};
    };
  }, [live]);
};
