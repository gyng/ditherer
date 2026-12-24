import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";
import { animate, createSpring, hasMotion } from "@src/ui/spring";
import { boxOf, objectAt, type Layer, type Stroke } from "utils/layers";
import { firstOf } from "utils/brushes";
import type { LayerTools, Tool } from "./useLayerTools";
import s from "./styles.module.css";

/** Closer points than this, in CSS pixels, add nothing that shows. */
const SPACING = 1.5;
/** Of an area where it is shown by itself, as in the list of layers. */
const AREA_COLOR = "#808080";
const IS_MAC = /Mac/.test(navigator.platform);
const round = (value: number) => Math.round(value * 1e5) / 1e5;
/** Lines between pixels show once those are this large on screen. */
const GRID_FROM = 7;

const press01 = ({ pressure }: { pressure: number }) =>
  Math.round(Math.max(0.05, pressure) * 100) / 100;

type Held = {
  pointerId: number;
  /** The layers as they are at this point, or null while there is nothing to keep. */
  next: Layer[] | null;
  targetId: string;
  move: (event: PointerEvent) => void;
};

/** Lies over the picture and takes the pointer while the tools are open. */
export const DrawSurface = ({
  tools,
  aspect,
  grid,
  cell,
  onPick,
}: {
  tools: LayerTools;
  aspect: number;
  /** How many pixels the picture is wide and high, and how large one is on screen. */
  grid: [number, number];
  cell: number;
  /** Takes the color of a place. */
  onPick: (x: number, y: number) => void;
}) => {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const cursorRef = useRef<HTMLSpanElement>(null);
  const heldRef = useRef<Held | null>(null);
  const frameRef = useRef(0);
  const { tool, layers, active, color, finish, brush, inPixels } = tools;
  const size = inPixels ? tools.pixels / grid[0] : tools.size;
  const blocked = tool === "area" && !tools.areaId && !tools.canAddArea;
  const paints = tool !== "move" && tool !== "text" && !blocked;

  // Escape, or another tool, can take the surface away in the middle of a stroke.
  const previewRef = useRef(tools.preview);
  previewRef.current = tools.preview;
  useEffect(
    () => () => {
      cancelAnimationFrame(frameRef.current);
      if (heldRef.current?.next) previewRef.current(null);
      heldRef.current = null;
    },
    [],
  );

  // Undo, or a new file, can change the layers under a stroke, which then has no place.
  useEffect(() => {
    const held = heldRef.current;
    if (!held) return;
    heldRef.current = null;
    cancelAnimationFrame(frameRef.current);
    if (held.next) previewRef.current(null);
  }, [layers]);

  // The ring around the brush gives when pressed, and swings back.
  const pressRef = useRef({
    spring: createSpring(1, { stiffness: 520, damping: 16 }),
    stop: () => {},
  });
  const press = (target: number) => {
    const cursor = cursorRef.current;
    const { spring } = pressRef.current;
    if (!cursor || !hasMotion(cursor)) return;
    spring.target = target;
    pressRef.current.stop();
    pressRef.current.stop = animate((seconds) => {
      const moving = spring.step(seconds);
      cursor.style.scale = String(spring.value);
      return moving;
    });
  };
  useEffect(() => () => pressRef.current.stop(), []);

  const placeOf = ({ clientX, clientY }: { clientX: number; clientY: number }) => {
    const box = surfaceRef.current!.getBoundingClientRect();
    return { x: (clientX - box.left) / box.width, y: (clientY - box.top) / box.height, box };
  };

  /** At most once for each frame the screen shows. */
  const show = () => {
    cancelAnimationFrame(frameRef.current);
    frameRef.current = requestAnimationFrame(() => {
      if (heldRef.current?.next) tools.preview(heldRef.current.next);
    });
  };
  const drop = () => {
    const held = heldRef.current;
    heldRef.current = null;
    cancelAnimationFrame(frameRef.current);
    press(1);
    return held;
  };

  /** Only what the tip in hand makes use of. */
  const tipOf = (kind: Stroke["kind"]): Partial<Stroke> => {
    if (kind === "eraser")
      return tools.eraserTip === "round" || tools.eraserTip === "pixel"
        ? {}
        : { tip: tools.eraserTip };
    if (kind !== "brush") return {};
    const { tip, opacity, load, mix, density } = brush;
    return {
      ...(tip === "round" ? {} : { tip }),
      ...(opacity < 1 ? { opacity } : {}),
      ...(tip === "oil" || tip === "gouache" || tip === "watercolor" ? { load, mix } : {}),
      ...(tip === "spray" || tip === "chalk" || tip === "charcoal" ? { density } : {}),
      ...(tip === "round" ? {} : { seed: Math.floor(Math.random() * 1e6) }),
    };
  };

  const startStroke = (event: PointerEvent, held: Exclude<Tool, "move" | "text">) => {
    const target = tools.paintTarget(held);
    const kind: Stroke["kind"] = held === "area" ? "brush" : held;
    if (!target) return;
    const { x, y, box } = placeOf(event);
    const sticker = kind === "sticker" || kind === "fill";
    const shape = kind === "line" || kind === "box";
    const look = {
      ...(finish && kind !== "eraser" && kind !== "fill" && target.kind === "paint"
        ? { finish }
        : {}),
      ...(target.kind === "paint" && !inPixels ? tipOf(kind) : {}),
      ...(target.kind === "paint" && inPixels ? { grid } : {}),
      ...(kind === "fill" ? { at: [target.x, target.y] as [number, number] } : {}),
      ...(kind === "sticker"
        ? { shape: tools.shape, turn: round((Math.random() - 0.5) * 0.7) }
        : {}),
    };
    const start = [round(x - target.x), round(y - target.y)];
    let points = shape ? [...start, ...start] : start;
    // A mouse has none, and gives the same number throughout.
    let pressure =
      event.pointerType === "pen" && !shape && !sticker && !inPixels ? [press01(event)] : null;
    let last = event as { clientX: number; clientY: number };
    const update = () => {
      if (heldRef.current)
        heldRef.current.next = tools.withStroke(target, {
          kind,
          color: target.kind === "area" ? AREA_COLOR : color,
          size,
          points,
          ...(pressure && target.kind === "paint" ? { pressure } : {}),
          ...look,
        });
      show();
    };
    heldRef.current = {
      pointerId: event.pointerId,
      next: null,
      targetId: target.id,
      move: (moved) => {
        const native = moved.nativeEvent;
        const steps = shape || sticker ? [native] : (native.getCoalescedEvents?.() ?? []);
        for (const step of steps.length > 0 ? steps : [native]) {
          if (
            !shape &&
            !inPixels &&
            Math.hypot(step.clientX - last.clientX, step.clientY - last.clientY) < SPACING
          )
            continue;
          last = step;
          const place = placeOf(step);
          let end = [place.x - target.x, place.y - target.y];
          const straightens = shape || (step.shiftKey && !sticker);
          if (straightens && step.shiftKey) {
            // A square, or a line that is level, upright or halfway between.
            const across = (end[0] - start[0]) * box.width;
            const down = (end[1] - start[1]) * box.height;
            const most = Math.max(Math.abs(across), Math.abs(down));
            const straight =
              kind !== "box" && Math.min(Math.abs(across), Math.abs(down)) < most * 0.41;
            const flat = straight && Math.abs(across) > Math.abs(down);
            end = [
              start[0] + (straight && !flat ? 0 : (Math.sign(across) * most) / box.width),
              start[1] + (flat ? 0 : (Math.sign(down) * most) / box.height),
            ];
          }
          // Until it is let go of, a sticker follows the pointer.
          if (sticker) points = end.map(round);
          else if (straightens) {
            points = [...start, ...end.map(round)];
            if (pressure) pressure = [pressure[0], press01(step)];
          } else {
            points = [...points, ...end.map(round)];
            if (pressure) pressure = [...pressure, press01(step)];
          }
        }
        update();
      },
    };
    if (!shape) update();
  };

  const startMove = (event: PointerEvent, layer: Layer) => {
    const from = placeOf(event);
    heldRef.current = {
      pointerId: event.pointerId,
      next: null,
      targetId: layer.id,
      move: (moved) => {
        const to = placeOf(moved);
        const x = round(layer.x + to.x - from.x);
        const y = round(layer.y + to.y - from.y);
        if (heldRef.current)
          heldRef.current.next = layers.map((one) =>
            one.id === layer.id ? { ...one, x, y } : one,
          );
        show();
      },
    };
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (heldRef.current) {
      // A second finger zooms or pans, so the first was not a stroke.
      if (drop()?.next) tools.preview(null);
      return;
    }
    if (event.button !== 0 || !event.isPrimary) return;
    // The first opens the right-click menu, and the second is the click that closes one.
    if (event.ctrlKey && IS_MAC) return;
    if (document.querySelector('[role="menu"][data-state="open"]')) return;
    const { x, y, box } = placeOf(event);
    if (event.altKey && paints) {
      onPick(x, y);
      return;
    }
    const object = objectAt(layers, x, y, box.width, box.height);
    if (blocked) return;
    if (paints) {
      press(0.8);
      startStroke(event, tool);
    } else if (object && (tool === "move" || object.kind === "text")) {
      tools.choose(object.id);
      startMove(event, object);
    } else if (tool === "text") {
      // Otherwise the press would take focus from the field that opens.
      event.preventDefault();
      tools.addText(round(x), round(y));
      return;
    } else if (active) {
      startMove(event, active);
    }
    if (heldRef.current) event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const onPointerEnd = (event: PointerEvent) => {
    if (event.pointerId !== heldRef.current?.pointerId) return;
    const held = drop();
    if (!held?.next) return;
    if (event.type === "pointercancel") tools.preview(null);
    else tools.commit(held.next, held.targetId);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      if (!heldRef.current) tools.setOpen(false);
      else if (drop()?.next) tools.preview(null);
      return;
    }
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
      event.key
    ];
    if (!step || !active || tool !== "move") return;
    event.preventDefault();
    event.stopPropagation();
    const by = event.shiftKey ? 0.05 : 0.01;
    tools.change(active.id, {
      x: round(active.x + step[0] * by),
      y: round(active.y + step[1] * by * aspect),
    });
  };

  // Any size gives the same shares.
  const chosen =
    (active?.kind === "text" || active?.kind === "image") && !active.hidden && !paints
      ? boxOf(active, 1000, 1000 / aspect)
      : null;
  return (
    <div
      ref={surfaceRef}
      className={s.draw}
      data-draws
      data-tool={tool}
      data-blocked={blocked}
      role="application"
      aria-label={
        tool === "move" ? "Picture. Arrow keys move the chosen layer." : "Picture to draw on"
      }
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={(event) => {
        const cursor = cursorRef.current;
        if (cursor && event.pointerType === "mouse") {
          const place = placeOf(event);
          // Over the squares that a press would color.
          const snap = (share: number, count: number) =>
            (firstOf(Math.floor(share * count), tools.pixels) + tools.pixels / 2) / count;
          const x = inPixels ? snap(place.x, grid[0]) : place.x;
          const y = inPixels ? snap(place.y, grid[1]) : place.y;
          cursor.style.left = `${x * 100}%`;
          cursor.style.top = `${y * 100}%`;
        }
        if (event.pointerId !== heldRef.current?.pointerId) return;
        // The release can be missed, such as over another window.
        if (event.buttons === 0) onPointerEnd(event);
        else heldRef.current.move(event);
      }}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onLostPointerCapture={onPointerEnd}
      onKeyDown={onKeyDown}
    >
      {inPixels && cell >= GRID_FROM ? (
        <span
          className={s.grid}
          style={{ backgroundSize: `${100 / grid[0]}% ${100 / grid[1]}%` }}
          aria-hidden="true"
        />
      ) : null}
      {tools.mirror.across && paints ? <span className={s.axis} data-axis="across" /> : null}
      {tools.mirror.down && paints ? <span className={s.axis} data-axis="down" /> : null}
      {chosen ? (
        <span
          className={s.chosen}
          style={{
            left: `${chosen.x * 100}%`,
            top: `${chosen.y * 100}%`,
            width: `${chosen.width * 100}%`,
            height: `${chosen.height * 100}%`,
          }}
        />
      ) : null}
      {paints ? (
        <span
          ref={cursorRef}
          className={s.cursor}
          data-square={inPixels || (tool === "brush" && brush.tip === "square")}
          style={{ width: `${(tool === "fill" ? 0 : size) * 100}%` }}
          aria-hidden="true"
        />
      ) : null}
    </div>
  );
};
