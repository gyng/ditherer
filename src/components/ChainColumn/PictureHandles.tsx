import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, PointerEvent } from "react";
import { createPortal } from "react-dom";
import type { FilterDefinition, FilterOptionValues } from "@gyng/ditherer-filters";
import { useFilter } from "context/useFilter";
import type { ChainEntry } from "reducers/filters";
import { visibleOptionEntries } from "@src/ui/controls/helpers";
import { optionsAt, setKey, videoTimeOf, withKeys, type Keyframes } from "utils/keyframes";
import s from "./PictureHandles.module.css";

/** The element over the picture that takes the handles. Null while nothing can be moved there. */
export const HandleLayerContext = createContext<HTMLElement | null>(null);

type Range = { range?: number[]; step?: number; label?: string };
type Pair = { x: string; y: string; ranges: [Range, Range]; color: string; label: string };

/** Less is a press, in pixels. */
const DRAG_DISTANCE = 4;

/** From one side of the picture to the other, or a little further. Offsets and sizes are not. */
const isPlace = (option: Range | undefined): option is Range => {
  const [from, to] = option?.range ?? [];
  return from >= -0.5 && from <= 0.1 && to >= 0.9 && to <= 1.5;
};

/** The settings that together are a place in the picture, such as `lightX` and `lightY`. */
export const placesOf = (filter: FilterDefinition, options: FilterOptionValues): Pair[] => {
  const shown = Object.fromEntries(
    visibleOptionEntries(filter.optionTypes ?? {}, options),
  ) as Record<string, Range | undefined>;
  return Object.keys(shown).flatMap((x) => {
    const y = x === "x" ? "y" : x.endsWith("X") ? `${x.slice(0, -1)}Y` : "";
    const ranges = [shown[x], shown[y]];
    if (!isPlace(ranges[0]) || !isPlace(ranges[1])) return [];
    const name = x === "x" ? "" : x.slice(0, -1);
    const tint = options[`${name}Color`];
    const [r, g, b] = Array.isArray(tint) ? (tint as number[]) : [255, 255, 255];
    const word = `${name.charAt(0).toUpperCase()}${name.slice(1)}`;
    const label =
      !name || name === "position" ? "Position" : name === "center" ? word : `${word} position`;
    return [{ x, y, ranges: [ranges[0], ranges[1]], color: `rgb(${r} ${g} ${b})`, label }];
  });
};

const clampTo = ({ range = [0, 1], step = 0.01 }: Range, value: number) => {
  const [from, to] = range;
  const stepped = from + Math.round((value - from) / step) * step;
  return Number(Math.min(to, Math.max(from, stepped)).toFixed(4));
};

/** Dots over the picture that move what a filter places in it, such as a light. */
export const PictureHandles = ({ entry }: { entry: ChainEntry }) => {
  const layer = useContext(HandleLayerContext);
  const { state, actions } = useFilter();
  /** Where the pointer has it, which its settings only reach in steps. */
  const [held, setHeld] = useState<{ x: string; at: number[] } | null>(null);
  const holdRef = useRef({
    dx: 0,
    dy: 0,
    time: 0,
    x: 0,
    y: 0,
    from: [0, 0] as [number, number],
    keys: entry.keys,
    moved: false,
  });
  const cancelRef = useRef(() => {});
  const isHolding = held !== null;
  // A second finger makes it a pinch, which must leave everything where it was.
  useEffect(() => {
    if (!isHolding) return;
    const onSecond = (event: globalThis.PointerEvent) => {
      if (!event.isPrimary) cancelRef.current();
    };
    window.addEventListener("pointerdown", onSecond, true);
    return () => window.removeEventListener("pointerdown", onSecond, true);
  }, [isHolding]);
  if (!layer) return null;

  const { filter, keys, id } = entry;
  const options = optionsAt(entry, videoTimeOf(state)) ?? {};
  const move = ({ x, y, ranges }: Pair, to: [number, number], time: number) => {
    let next: Keyframes | null = keys ?? null;
    for (const [i, name] of [x, y].entries()) {
      const value = clampTo(ranges[i], to[i]);
      const own = keys?.[name];
      if (own) next = withKeys(next ?? undefined, name, setKey(own, time, value));
      else if (value !== options[name]) actions.setFilterOption(name, value);
    }
    if (next !== (keys ?? null)) actions.chainSetKeys(id, next);
  };
  const now = () => state.video?.currentTime ?? 0;

  return createPortal(
    placesOf(filter, options).map((pair) => {
      const at: [number, number] = [Number(options[pair.x]), Number(options[pair.y])];
      const placeOf = (event: PointerEvent) => {
        const box = layer.getBoundingClientRect();
        return [(event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height];
      };
      const drop = () => setHeld(null);
      // What lies beside the picture is reached from its edge.
      const isHeld = held?.x === pair.x;
      if (isHeld)
        cancelRef.current = () => {
          const { from, time, moved, keys: before } = holdRef.current;
          if (moved) {
            move(pair, from, time);
            // Without the key that the drag has set.
            if (before) actions.chainSetKeys(id, before);
          }
          drop();
        };
      const shownAt = (isHeld ? held.at : at).map((value) => Math.min(1, Math.max(0, value)));
      return (
        <button
          key={pair.x}
          type="button"
          className={s.handle}
          data-held={isHeld}
          data-beside={at.some((value) => value < 0 || value > 1)}
          style={
            {
              left: `${shownAt[0] * 100}%`,
              top: `${shownAt[1] * 100}%`,
              "--handle": pair.color,
            } as CSSProperties
          }
          aria-label={pair.label}
          aria-description="Drag it, or use the arrow keys"
          onPointerDown={(event) => {
            // With Space held, a drag moves the picture.
            if (event.button !== 0 || layer.closest('[data-space="true"]')) return;
            const [x, y] = placeOf(event);
            holdRef.current = {
              dx: shownAt[0] - x,
              dy: shownAt[1] - y,
              time: now(),
              x: event.clientX,
              y: event.clientY,
              from: at,
              keys,
              moved: false,
            };
            event.currentTarget.setPointerCapture(event.pointerId);
            setHeld({ x: pair.x, at: shownAt });
          }}
          onPointerMove={(event) => {
            if (!isHeld) return;
            const hold = holdRef.current;
            const far = Math.hypot(event.clientX - hold.x, event.clientY - hold.y);
            if (!hold.moved && far < DRAG_DISTANCE) return;
            hold.moved = true;
            const [x, y] = placeOf(event);
            const { dx, dy, time } = hold;
            setHeld({ x: pair.x, at: [x + dx, y + dy] });
            move(pair, [x + dx, y + dy], time);
          }}
          onPointerUp={drop}
          onClick={(event) => {
            // A press that moves nothing is one on the picture, such as to pause a video.
            // While comparing, such a press is for the divider.
            const compares = layer.parentElement?.querySelector("input[type='range']");
            if (event.detail === 0 || holdRef.current.moved || compares) return;
            const { clientX, clientY } = event;
            layer.parentElement
              ?.querySelector("canvas")
              ?.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX, clientY }));
          }}
          onPointerCancel={drop}
          onLostPointerCapture={drop}
          onKeyDown={(event: KeyboardEvent) => {
            const by = event.shiftKey ? 0.1 : 0.01;
            const step = {
              ArrowLeft: [-by, 0],
              ArrowRight: [by, 0],
              ArrowUp: [0, -by],
              ArrowDown: [0, by],
            }[event.key];
            if (!step) return;
            event.preventDefault();
            event.stopPropagation();
            move(pair, [at[0] + step[0], at[1] + step[1]], now());
          }}
        />
      );
    }),
    layer,
  );
};
