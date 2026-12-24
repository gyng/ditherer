import { useLayoutEffect, useRef } from "react";
import { hasMotion, springEasing } from "../spring";
import type { PaletteColor } from "./paletteHelpers";

const POP = springEasing({ stiffness: 520, damping: 22 });
const SLIDE = springEasing({ stiffness: 420, damping: 30 });
/** Between one swatch and the next, for as many as fit in a blink. */
const STAGGER_MS = 10;
const STAGGERED = 24;

const same = (a: PaletteColor | undefined, b: PaletteColor | undefined) => a?.join() === b?.join();

/** Where each color was before, if all that changed is that some were taken out. */
export const cameFrom = (before: PaletteColor[], after: PaletteColor[]): number[] | null => {
  if (after.length >= before.length) return null;
  const from: number[] = [];
  for (let old = 0; old < before.length && from.length < after.length; old += 1) {
    if (same(before[old], after[from.length])) from.push(old);
  }
  return from.length === after.length ? from : null;
};

/** New colors pop in, and the rest close up where one was removed. */
export const useSwatchMotion = (colors: PaletteColor[]) => {
  const listRef = useRef<HTMLDivElement>(null);
  const beforeRef = useRef(colors);
  useLayoutEffect(() => {
    const before = beforeRef.current;
    beforeRef.current = colors;
    const list = listRef.current;
    if (before === colors || !list || !hasMotion(list)) return;
    const swatches = [...list.children] as HTMLElement[];
    const from = cameFrom(before, colors);
    if (from) {
      const width = swatches[0]?.offsetWidth ?? 0;
      const columns = swatches.filter((one) => one.offsetTop === swatches[0].offsetTop).length;
      swatches.forEach((swatch, index) => {
        const moved = from[index] - index;
        // From the next row it would cross the whole palette.
        if (!moved || (index % columns) + moved >= columns) return;
        swatch.animate?.([{ translate: `${moved * width}px 0` }, { translate: "0 0" }], SLIDE);
      });
      return;
    }
    // One color that changes in place is being edited.
    const edited = before.length === colors.length;
    if (edited && colors.filter((color, index) => !same(before[index], color)).length < 2) return;
    let order = 0;
    swatches.forEach((swatch, index) => {
      if (same(before[index], colors[index])) return;
      swatch.animate?.([{ scale: 0.4 }, { scale: 1 }], {
        ...POP,
        delay: Math.min(order, STAGGERED) * STAGGER_MS,
        fill: "backwards",
      });
      order += 1;
    });
  }, [colors]);
  return listRef;
};
