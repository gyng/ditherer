import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";
import type { ChainEntry } from "reducers/filters";
import { hasMotion, springEasing } from "@src/ui/spring";

const POP = springEasing({ stiffness: 480, damping: 17 });
/** From one stop to the next, in milliseconds. All of a long chain take no longer than a short one. */
const APART = 45;
const LONGEST = 360;
const later = (count: number) => Math.min(APART, LONGEST / Math.max(1, count));

type Stop = { animate: (frames: Keyframe[], timing: KeyframeAnimationOptions) => void };

/** The dot of a row, or the picture that is in its place. */
const stopOf = (row: Element): Stop | null => {
  const rail = row.querySelector<HTMLElement>('[data-part="rail"]');
  if (!rail?.animate) return null;
  const picture = rail.querySelector("canvas");
  return {
    animate: (frames, timing) =>
      void (picture
        ? picture.animate(frames, timing)
        : rail.animate(frames, { ...timing, pseudoElement: "::after" })),
  };
};

/**
 * Lets the line show what happens to it: new stops pop up one after the other, a new branch draws
 * itself, and a signal runs through what was copied.
 */
export const useLineMotion = (
  columnRef: RefObject<HTMLElement | null>,
  chain: readonly ChainEntry[],
  pictures: boolean,
) => {
  const known = useRef<{
    area: string | undefined;
    stops: Set<string>;
    branches: Set<string>;
    pictures: boolean;
  } | null>(null);
  const listOf = () => columnRef.current?.querySelector("ol");
  const rowsOf = (ids: ReadonlySet<string>) =>
    chain.flatMap(({ id }, index) => {
      const row = ids.has(id) ? listOf()?.children[index] : undefined;
      return row instanceof HTMLElement ? [row] : [];
    });

  // Of an area or the whole picture. To look at the other is not to add its filters.
  const area = chain[0]?.area;
  const stops = chain.map(({ id }) => id);
  const branches = chain.flatMap(({ branch }) => (branch ? [branch.id] : []));
  useLayoutEffect(() => {
    const before = known.current;
    known.current = { area, stops: new Set(stops), branches: new Set(branches), pictures };
    const list = listOf();
    if (!before || before.area !== area || !list || !hasMotion(list)) return;
    const changed =
      before.pictures === pictures ? stops.filter((id) => !before.stops.has(id)) : stops;
    const rows = rowsOf(new Set(changed));
    const apart = later(rows.length);
    rows.forEach((row, index) =>
      stopOf(row)?.animate([{ scale: 0, offset: 0 }], {
        ...POP,
        delay: index * apart,
        fill: "backwards",
      }),
    );
    // From the top down, one row at a time.
    for (const id of new Set(branches)) {
      if (before.branches.has(id)) continue;
      const tracks = [...list.querySelectorAll<HTMLElement>(`[data-branch="${CSS.escape(id)}"]`)];
      const each = Math.max(60, 260 / Math.max(1, tracks.length));
      tracks.forEach((track, index) =>
        track.animate?.(
          [{ clipPath: "inset(-2px -2px 100% -2px)" }, { clipPath: "inset(-2px -2px -2px -2px)" }],
          {
            duration: each,
            delay: index * each,
            easing: index === tracks.length - 1 ? "ease-out" : "linear",
            fill: "backwards",
          },
        ),
      );
    }
  }, [area, stops.join(), branches.join(), pictures]);

  /** A ring goes out from each stop, down the line. */
  const signal = useCallback(
    (ids: readonly string[]) => {
      const list = listOf();
      if (!list || !hasMotion(list)) return;
      const rows = rowsOf(new Set(ids));
      const apart = later(rows.length);
      rows.forEach((row, index) => {
        const stop = stopOf(row);
        const timing = { delay: index * apart, duration: 460, easing: "ease-out" };
        stop?.animate(
          [
            { boxShadow: "0 0 0 0 var(--ui-accent)" },
            { boxShadow: "0 0 0 9px color-mix(in srgb, var(--ui-accent) 0%, transparent)" },
          ],
          timing,
        );
        stop?.animate([{ scale: 1.7, offset: 0 }], { ...POP, delay: index * apart });
      });
    },
    [chain],
  );
  return signal;
};
