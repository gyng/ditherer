import { t } from "@src/i18n";
import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";
import { animate, createSpring, hasMotion } from "@src/ui/spring";
import {
  boxOf,
  objectAt,
  type ImageLayer,
  type Layer,
  type Stroke,
  type TextLayer,
} from "utils/layers";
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

type Handle = "turn" | [number, number];
const HANDLES: { handle: Handle; x: string; y: string }[] = [
  { handle: [-1, -1], x: "0%", y: "0%" },
  { handle: [1, -1], x: "100%", y: "0%" },
  { handle: [1, 1], x: "100%", y: "100%" },
  { handle: [-1, 1], x: "0%", y: "100%" },
  { handle: [0, -1], x: "50%", y: "0%" },
  { handle: [1, 0], x: "100%", y: "50%" },
  { handle: [0, 1], x: "50%", y: "100%" },
  { handle: [-1, 0], x: "0%", y: "50%" },
  { handle: "turn", x: "50%", y: "-28px" },
];

/** Text has no width of its own to stretch, and does not turn. */
const CORNERS = HANDLES.slice(0, 4);

const isInside = (points: number[], x: number, y: number) => {
  let inside = false;
  for (let index = 0; index < points.length; index += 2) {
    const before = (index || points.length) - 2;
    const [ax, ay, bx, by] = [points[index], points[index + 1], points[before], points[before + 1]];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
};
/** Less than a pixel is a click that slipped. */
const isTiny = (points: number[] | null, [columns, rows]: [number, number]) => {
  if (!points) return true;
  if (points.length < 6) return true;
  const across = points.filter((_, index) => index % 2 === 0);
  const down = points.filter((_, index) => index % 2 === 1);
  return (
    (Math.max(...across) - Math.min(...across)) * columns < 0.9 ||
    (Math.max(...down) - Math.min(...down)) * rows < 0.9
  );
};

const SMALL_SIDE = 40;
const PICK_MS = 600;
const PICK_STILL = 6;

const press01 = ({ pressure }: { pressure: number }) =>
  Math.round(Math.max(0.05, pressure) * 100) / 100;

/** Whether a place is over the middle of a layer whose handles leave no room between them. */
const isOnSmall = (
  layer: Layer,
  x: number,
  y: number,
  { width, height }: { width: number; height: number },
) => {
  if (layer.kind !== "image" && layer.kind !== "text") return false;
  const box = boxOf(layer, width, height);
  if (Math.min(box.width * width, box.height * height) > SMALL_SIDE) return false;
  return (
    Math.abs(x - box.x - box.width / 2) * width <= Math.max(5, (box.width * width) / 2 - 3) &&
    Math.abs(y - box.y - box.height / 2) * height <= Math.max(5, (box.height * height) / 2 - 3)
  );
};

type Held = {
  /** For a press that acts once it is over. */
  onTap?: () => void;
  pointerId: number;
  /** The layers as they are at this point, or null while there is nothing to keep. */
  next: Layer[] | null;
  targetId: string;
  /** The outline of a new selection. */
  around?: number[];
  move: (event: PointerEvent) => void;
};

/** Lies over the picture and takes the pointer while the tools are open. */
export const DrawSurface = ({
  tools,
  aspect,
  grid,
  cell,
  colorAt,
}: {
  tools: LayerTools;
  aspect: number;
  /** How many pixels the picture is wide and high, and how large one is on screen. */
  grid: [number, number];
  cell: number;
  /** What a place shows, or null where nothing is. */
  colorAt: (x: number, y: number) => string | null;
}) => {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const cursorRef = useRef<HTMLSpanElement>(null);
  const heldRef = useRef<Held | null>(null);
  const frameRef = useRef(0);
  const { tool, layers, active, color, finish, brush, inPixels } = tools;
  const size = inPixels ? tools.pixels / grid[0] : tools.size;
  const blocked = tool === "area" && !tools.areaId && !tools.canAddArea;
  const paints = tool !== "move" && tool !== "text" && tool !== "select";
  /** Of a finger that has not moved, which then takes the color below it. */
  const holdRef = useRef(0);
  const startRef = useRef([0, 0]);
  const letGo = () => window.clearTimeout(holdRef.current);
  const pick = (color: string | null) => color && tools.setColor(color);
  useEffect(() => letGo, []);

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
  /** The kind of pointer that holds it. */
  const heldByRef = useRef("");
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
      ...(tip === "smudge" ? { mix } : {}),
      ...(tip === "spray" || tip === "chalk" || tip === "charcoal" ? { density } : {}),
      ...(tip === "round" ? {} : { seed: Math.floor(Math.random() * 1e6) }),
    };
  };

  const startStroke = (event: PointerEvent, held: Exclude<Tool, "move" | "text" | "select">) => {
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
      ...(kind === "pencil" && tools.pattern
        ? { dither: { pattern: tools.pattern, amount: tools.shade } }
        : {}),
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

  /** Draws around what is wanted. */
  const startSelection = (event: PointerEvent) => {
    const from = placeOf(event);
    const near = ({ x, y }: { x: number; y: number }) =>
      [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))] as const;
    const [fromX, fromY] = near(from);
    let points = [fromX, fromY];
    tools.setSelection(null);
    heldRef.current = {
      pointerId: event.pointerId,
      next: null,
      targetId: "",
      move: (moved) => {
        const [x, y] = near(placeOf(moved));
        if (tools.selectShape === "lasso") points = [...points, x, y];
        else {
          // On whole pixels, all that are touched.
          const [columns, rows] = grid;
          const left = Math.floor(Math.min(fromX, x) * columns + 0.001) / columns;
          const right = Math.ceil(Math.max(fromX, x) * columns - 0.001) / columns;
          const top = Math.floor(Math.min(fromY, y) * rows + 0.001) / rows;
          const bottom = Math.ceil(Math.max(fromY, y) * rows - 0.001) / rows;
          points = [left, top, right, top, right, bottom, left, bottom];
        }
        // The release can come before this has been drawn, so it is kept here as well.
        if (heldRef.current) heldRef.current.around = points;
        tools.setSelection(points.length >= 6 ? points : null);
      },
    };
  };

  /** Text scales by a corner, whose opposite stays. */
  const startTextSize = (event: PointerEvent, layer: TextLayer, handle: Handle) => {
    if (handle === "turn") return;
    const { box } = placeOf(event);
    const bounds = boxOf(layer, box.width, box.height);
    const [signX, signY] = handle;
    const [wide, high] = [bounds.width * box.width, bounds.height * box.height];
    const fixed = {
      x: bounds.x + (signX < 0 ? bounds.width : 0),
      y: bounds.y + (signY < 0 ? bounds.height : 0),
    };
    heldRef.current = {
      pointerId: event.pointerId,
      next: null,
      targetId: layer.id,
      move: (moved) => {
        const to = placeOf(moved);
        const across = (to.x - fixed.x) * box.width * signX;
        const down = (to.y - fixed.y) * box.height * signY;
        const grown = (across * wide + down * high) / (wide * wide + high * high);
        const size = Math.min(0.5, Math.max(0.01, layer.size * grown));
        const by = size / layer.size;
        const changed = {
          size,
          x: round(fixed.x - (signX < 0 ? bounds.width * by : 0)),
          y: round(fixed.y - (signY < 0 ? bounds.height * by : 0)),
        };
        if (heldRef.current)
          heldRef.current.next = layers.map((one) =>
            one.id === layer.id ? { ...layer, ...changed } : one,
          );
        show();
      },
    };
  };

  /**
   * Scales by a corner or a side, whose opposite stays, or turns around the middle. A corner keeps
   * the proportions unless Shift is held, and Alt scales from the middle.
   */
  const startTransform = (event: PointerEvent, layer: ImageLayer, handle: Handle) => {
    const { box } = placeOf(event);
    const turn = layer.turn ?? 0;
    const wide = layer.size * box.width;
    const high = wide * layer.ratio;
    const middle = { x: layer.x * box.width + wide / 2, y: layer.y * box.height + high / 2 };
    const rotate = (x: number, y: number, by: number) => [
      x * Math.cos(by) - y * Math.sin(by),
      x * Math.sin(by) + y * Math.cos(by),
    ];
    const at = (moved: { clientX: number; clientY: number }) =>
      [moved.clientX - box.left, moved.clientY - box.top] as const;
    const [startX, startY] = at(event);
    const startAngle = Math.atan2(startY - middle.y, startX - middle.x);
    heldRef.current = {
      pointerId: event.pointerId,
      next: null,
      targetId: layer.id,
      move: (moved) => {
        const [x, y] = at(moved);
        let changed: Partial<ImageLayer>;
        if (handle === "turn") {
          let next = turn + Math.atan2(y - middle.y, x - middle.x) - startAngle;
          if (moved.shiftKey) next = Math.round(next / (Math.PI / 12)) * (Math.PI / 12);
          next = Math.atan2(Math.sin(next), Math.cos(next));
          changed = { turn: Math.abs(next) < 0.01 ? 0 : round(next) };
        } else {
          const [signX, signY] = handle;
          const [awayX, awayY] = rotate((-signX * wide) / 2, (-signY * high) / 2, turn);
          const both = moved.altKey;
          const fixed = both ? middle : { x: middle.x + awayX, y: middle.y + awayY };
          const [across, down] = rotate(x - fixed.x, y - fixed.y, -turn);
          const reach = both ? 2 : 1;
          let growX = signX === 0 ? 1 : (across * signX * reach) / wide;
          let growY = signY === 0 ? 1 : (down * signY * reach) / high;
          if (!moved.shiftKey && signX !== 0 && signY !== 0)
            growX = growY =
              ((across * signX * wide + down * signY * high) * reach) / (wide * wide + high * high);
          // Pixel art stays in whole pixels as long as it is upright.
          const whole = (size: number, count: number, room: number) =>
            layer.sharp && turn === 0
              ? (Math.max(1, Math.round((size / room) * count)) / count) * room
              : size;
          const newWide = whole(Math.max(2, wide * growX), grid[0], box.width);
          const newHigh = whole(Math.max(2, high * growY), grid[1], box.height);
          const [backX, backY] = both
            ? [0, 0]
            : rotate((signX * newWide) / 2, (signY * newHigh) / 2, turn);
          changed = {
            x: round((fixed.x + backX - newWide / 2) / box.width),
            y: round((fixed.y + backY - newHigh / 2) / box.height),
            size: newWide / box.width,
            ratio: newHigh / newWide,
          };
        }
        if (heldRef.current)
          heldRef.current.next = layers.map((one) =>
            one.id === layer.id ? ({ ...layer, ...changed } as Layer) : one,
          );
        show();
      },
    };
  };

  const startMove = (event: PointerEvent, layer: Layer, all = layers) => {
    const from = placeOf(event);
    heldRef.current = {
      pointerId: event.pointerId,
      next: null,
      targetId: layer.id,
      move: (moved) => {
        const to = placeOf(moved);
        // Layers are laid on whole pixels, and strokes have to land where they show.
        const x = Math.round((layer.x + to.x - from.x) * grid[0]) / grid[0];
        const y = Math.round((layer.y + to.y - from.y) * grid[1]) / grid[1];
        if (heldRef.current)
          heldRef.current.next = all.map((one) => (one.id === layer.id ? { ...one, x, y } : one));
        show();
      },
    };
  };

  const moveHeld = (event: PointerEvent) => heldRef.current?.move(event);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const isPen = event.pointerType === "pen";
    if (isPen) tools.notePen();
    // A hand that comes down beside the pen changes nothing.
    else if (heldRef.current && heldByRef.current === "pen") return;
    letGo();
    if (heldRef.current) {
      // A second finger zooms or pans, so the first was not a stroke. Nor was a hand before a pen.
      if (drop()?.next) tools.preview(null);
      if (!isPen) return;
    }
    if (event.button !== 0 || !event.isPrimary) return;
    // The first opens the right-click menu, and the second is the click that closes one.
    if (event.ctrlKey && IS_MAC) return;
    if (document.querySelector('[role="menu"][data-state="open"]')) return;
    // The hand rests on the picture while the pen draws. One finger moves it then.
    if (event.pointerType === "touch" && tools.fingersPan) return;
    const { x, y, box } = placeOf(event);
    if (event.altKey && paints) {
      pick(colorAt(x, y));
      return;
    }
    const object = objectAt(tools.visible, x, y, box.width, box.height);
    if (blocked) return;
    const grabbed = event.target instanceof HTMLElement ? event.target.dataset.handle : undefined;
    // On a small piece they meet in the middle, which is there to move it.
    const handle = active && grabbed && isOnSmall(active, x, y, box) ? undefined : grabbed;
    if (handle && active?.kind === "image")
      startTransform(event, active, HANDLES[Number(handle)].handle);
    else if (handle && active?.kind === "text")
      startTextSize(event, active, HANDLES[Number(handle)].handle);
    else if (tool === "select") {
      if (
        active?.kind === "image" &&
        (object?.id === active.id || (grabbed && handle === undefined))
      )
        startMove(event, active);
      else if (tools.selection && isInside(tools.selection, x, y)) {
        const lifted = tools.lift(event.altKey);
        if (lifted) {
          tools.setSelection(null);
          startMove(event, lifted.piece, lifted.layers);
          // Where it is counts as well, for a press without a move.
          moveHeld(event);
        }
      } else if (tools.piece) {
        tools.putDown();
        return;
      } else startSelection(event);
    } else if (paints) {
      // Before the stroke covers it.
      const below = event.pointerType === "touch" && tool !== "eraser" ? colorAt(x, y) : null;
      press(0.8);
      startStroke(event, tool);
      if (below) {
        const { clientX, clientY } = event;
        const held = heldRef.current;
        holdRef.current = window.setTimeout(() => {
          if (!held || heldRef.current !== held) return;
          drop();
          tools.preview(null);
          pick(below);
          navigator.vibrate?.(8);
        }, PICK_MS);
        startRef.current = [clientX, clientY];
      }
    } else if (object && (tool === "move" || object.kind === "text")) {
      tools.choose(object.id);
      startMove(event, object);
    } else if (tool === "text") {
      // Otherwise the press would take focus from the field that opens.
      event.preventDefault();
      const write = () => tools.addText(round(x), round(y));
      if (event.pointerType !== "touch") {
        write();
        return;
      }
      // Once the finger lifts, as a second one may follow, to zoom or undo.
      heldRef.current = {
        pointerId: event.pointerId,
        next: null,
        targetId: "",
        move: () => {},
        onTap: write,
      };
    } else if (active) {
      startMove(event, active);
    }
    if (!heldRef.current) return;
    heldByRef.current = event.pointerType;
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const onPointerEnd = (event: PointerEvent) => {
    letGo();
    if (event.pointerId !== heldRef.current?.pointerId) return;
    const held = drop();
    if (held?.onTap) {
      if (event.type === "pointerup") held.onTap();
      return;
    }
    if (!held?.next) {
      // A click takes the selection away.
      if (held && tool === "select" && isTiny(held.around ?? null, grid)) tools.setSelection(null);
      return;
    }
    if (event.type === "pointercancel") tools.preview(null);
    else tools.commit(held.next, held.targetId);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      if (!heldRef.current && (tools.selection || tools.piece)) tools.putDown();
      else if (!heldRef.current) tools.setOpen(false);
      else if (drop()?.next) tools.preview(null);
      return;
    }
    if (event.key === "Enter" && tools.piece) {
      event.preventDefault();
      tools.putDown();
      return;
    }
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
      event.key
    ];
    if (!step || !active || !(tool === "move" || tools.piece)) return;
    event.preventDefault();
    event.stopPropagation();
    const by = Math.max(1, Math.round(grid[0] * (event.shiftKey ? 0.05 : 0.01)));
    tools.change(active.id, {
      x: Math.round(active.x * grid[0] + step[0] * by) / grid[0],
      y: Math.round(active.y * grid[1] + step[1] * by) / grid[1],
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
      data-pans={tools.fingersPan || undefined}
      data-tool={tool}
      data-blocked={blocked}
      role="application"
      aria-label={
        tool === "move" ? t("Picture. Arrow keys move the chosen layer.") : t("Picture to draw on")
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
        const [startX, startY] = startRef.current;
        if (Math.hypot(event.clientX - startX, event.clientY - startY) > PICK_STILL) letGo();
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
      {tools.mirror.turns > 1 && paints ? (
        <svg className={s.spokes} aria-hidden="true">
          {Array.from({ length: tools.mirror.turns }, (_, index) => (
            <line
              key={index}
              x1="50%"
              y1="50%"
              x2="50%"
              y2="-200%"
              style={{ rotate: `${(index * 360) / tools.mirror.turns}deg` }}
            />
          ))}
        </svg>
      ) : null}
      {tools.selection ? (
        <svg className={s.ants} viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
          {["below", "above"].map((side) => (
            <polygon key={side} data-side={side} points={tools.selection?.join(" ")} />
          ))}
        </svg>
      ) : null}
      {chosen ? (
        <span
          className={s.chosen}
          data-turns={active?.kind === "image"}
          style={{
            left: `${chosen.x * 100}%`,
            top: `${chosen.y * 100}%`,
            width: `${chosen.width * 100}%`,
            height: `${chosen.height * 100}%`,
            ...(active?.kind === "image" && active.turn ? { rotate: `${active.turn}rad` } : {}),
          }}
        >
          {(active?.kind === "image" ? HANDLES : CORNERS).map(({ handle, x, y }, index) => (
            <i
              key={`${x} ${y}`}
              data-handle={index}
              data-turn={handle === "turn"}
              style={{ left: x, top: y }}
            />
          ))}
        </span>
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
