import { useRef, useState, type KeyboardEvent, type MouseEvent } from "react";

/** The swatches between two, both included, whichever comes first. */
const between = (a: number, b: number) =>
  Array.from({ length: Math.abs(a - b) + 1 }, (_, step) => Math.min(a, b) + step);

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
export const COMMAND_KEY = isMac ? "⌘" : "Ctrl";
const withCommand = (event: MouseEvent | KeyboardEvent) => (isMac ? event.metaKey : event.ctrlKey);

/**
 * A click takes one, and Shift takes everything from the last one clicked. With Ctrl, or Cmd on
 * a Mac, a click removes, as for a point in a curve editor.
 */
export const useSwatchSelection = ({
  count,
  onOpen,
  onRemove,
}: {
  count: number;
  /** A plain click, with the swatch that was clicked. */
  onOpen: (index: number) => void;
  onRemove: (indices: number[]) => void;
}) => {
  const [chosen, setChosen] = useState<number[]>([]);
  const startRef = useRef(0);
  // An undo can leave fewer colors than were selected.
  const selected = chosen.filter((index) => index < count);

  const remove = (indices: number[]) => {
    setChosen([]);
    onRemove(indices);
  };

  const swatchProps = (index: number) => ({
    "aria-pressed": selected.includes(index),
    onClick: (event: MouseEvent) => {
      // It asks for the menu, but some browsers add a click.
      if (isMac && event.ctrlKey) return;
      if (event.shiftKey) {
        setChosen(between(Math.min(startRef.current, count - 1), index));
      } else if (withCommand(event)) {
        remove([index]);
      } else {
        startRef.current = index;
        setChosen([index]);
        onOpen(index);
      }
    },
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        remove(selected.includes(index) ? selected : [index]);
      } else if (event.key.toLowerCase() === "a" && withCommand(event)) {
        event.preventDefault();
        setChosen(between(0, count - 1));
      } else if (event.key === "Escape" && selected.length > 0) {
        // The first press only clears, so that a dialog around it stays.
        event.preventDefault();
        event.stopPropagation();
        setChosen([]);
      }
    },
  });

  return { selected, clear: () => setChosen([]), remove, swatchProps };
};
