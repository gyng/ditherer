import { useRef, useState, type KeyboardEvent, type MouseEvent } from "react";

/** The swatches between two, both included, whichever comes first. */
const between = (a: number, b: number) =>
  Array.from({ length: Math.abs(a - b) + 1 }, (_, step) => Math.min(a, b) + step);

const isToggle = (event: MouseEvent | KeyboardEvent) => event.ctrlKey || event.metaKey;

/**
 * Selection as in a file list: a click takes one, Ctrl or Cmd adds or drops one, and
 * Shift takes everything from the last one clicked.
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
  // A Mac turns Ctrl-click into a menu request, and some browsers add a click.
  const handledRef = useRef(false);
  // An undo can leave fewer colors than were selected.
  const selected = chosen.filter((index) => index < count);

  const toggle = (index: number) => {
    startRef.current = index;
    setChosen(
      selected.includes(index) ? selected.filter((one) => one !== index) : [...selected, index],
    );
  };

  const remove = (indices: number[]) => {
    setChosen([]);
    onRemove(indices);
  };

  const swatchProps = (index: number) => ({
    "aria-pressed": selected.includes(index),
    onPointerDown: () => {
      handledRef.current = false;
    },
    onContextMenu: (event: MouseEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      handledRef.current = true;
      toggle(index);
    },
    onClick: (event: MouseEvent) => {
      if (handledRef.current) {
        handledRef.current = false;
        return;
      }
      if (event.shiftKey) {
        const range = between(Math.min(startRef.current, count - 1), index);
        setChosen(isToggle(event) ? [...new Set([...selected, ...range])] : range);
      } else if (isToggle(event)) {
        toggle(index);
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
      } else if (event.key.toLowerCase() === "a" && isToggle(event)) {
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
