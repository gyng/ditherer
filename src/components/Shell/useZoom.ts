import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { animate, createSpring, hasMotion, rubberBand } from "@src/ui/spring";
import type { Size } from "./fit";

export type Zoom = { factor: number; x: number; y: number };
type Point = { x: number; y: number };

const FIT: Zoom = { factor: 1, x: 0, y: 0 };
/** Of the size that fits. A small picture can go lower, to its own size. */
const SMALLEST = 0.25;
const LARGEST = 64;

/** This much of the picture stays in view, or half of a smaller one, so that none gets lost. */
const KEPT = 96;

/**
 * Zooming may move the picture as far as staying under the pointer takes, and back at the size
 * that fits it is in the middle. `anywhere` is for one that was moved: only a part of it has to
 * stay in view.
 */
export const clampZoom = (
  { factor, x, y }: Zoom,
  fit: Size,
  space: Size,
  anywhere = false,
): Zoom => {
  const limit = (at: number, size: number, room: number) => {
    // The size that fits is never larger than the room, so this lets no edge come further in.
    const shown = size * factor;
    const most = anywhere
      ? (shown + room) / 2 - Math.min(KEPT, shown / 2)
      : Math.max(0, (shown - Math.min(size, room)) / 2);
    return Math.max(-most, Math.min(most, at)) || 0;
  };
  return {
    factor,
    x: limit(x, fit.width, space.width),
    y: limit(y, fit.height, space.height),
  };
};

/** Zooms so that what is under `point`, measured from the middle, stays there. */
export const zoomAt = (zoom: Zoom, factor: number, point: Point, smallest = SMALLEST): Zoom => {
  const next = Math.max(Math.min(SMALLEST, smallest), Math.min(LARGEST, factor));
  const ratio = next / zoom.factor;
  return {
    factor: next,
    x: point.x - (point.x - zoom.x) * ratio,
    y: point.y - (point.y - zoom.y) * ratio,
  };
};

/** Closes this much of the gap each second, as a power of e. A pinch must stay with the fingers. */
const GLIDE = { step: 14, pinch: 38 };
export type Glide = keyof typeof GLIDE;

/** Moves toward `target`, and lands on it once the rest is too little to see. */
export const glideZoom = (
  zoom: Zoom,
  target: number,
  point: Point,
  share: number,
  smallest?: number,
): Zoom => {
  const left = Math.log(target / zoom.factor);
  const factor = Math.abs(left) < 0.001 ? target : zoom.factor * Math.exp(left * share);
  return zoomAt(zoom, factor, point, smallest);
};

/** How quickly a picture that was let go of slows down, as a power of e in a second. */
const FRICTION = 5;
/** It gives this many pixels at most past where it can go. */
const GIVE = 56;
/** How often what shows the size is brought up to date while it changes. */
const FOLLOW_MS = 200;
const STILL: Point = { x: 0, y: 0 };

/** How the result is shown: a factor of the size that fits, and an offset. Exports ignore it. */
export const useZoom = () => {
  // Each step of a move or zoom is painted on the picture itself, or it would draw the whole app
  // again. `zoom` only follows now and then, and when it is done.
  const [zoom, setZoom] = useState(FIT);
  const paintRef = useRef(() => {});
  const followedRef = useRef(0);
  const follow = useCallback(() => {
    followedRef.current = performance.now();
    setZoom(zoomRef.current);
  }, []);
  const zoomRef = useRef(FIT);
  const boundsRef = useRef({
    fit: { width: 0, height: 0 },
    space: { width: 0, height: 0 },
    actual: 1,
  });
  const glideRef = useRef<{
    target: number;
    point: Point;
    rate: number;
    /** To the middle as well. */
    home: boolean;
    stop: () => void;
  } | null>(null);

  /** How far past its limits it was pulled: by the hand, and as shown. */
  const pulledRef = useRef(STILL);
  const giveRef = useRef(STILL);
  const coastRef = useRef<(() => void) | null>(null);
  const showGive = useCallback((next: Point) => {
    if (giveRef.current.x === next.x && giveRef.current.y === next.y) return;
    giveRef.current = next;
    paintRef.current();
  }, []);
  const stopCoast = useCallback(() => {
    coastRef.current?.();
    coastRef.current = null;
    pulledRef.current = STILL;
    showGive(STILL);
  }, [showGive]);

  const change = useCallback(
    (next: Zoom, moved = false) => {
      const { fit, space } = boundsRef.current;
      const current = zoomRef.current;
      const kept = clampZoom(current, fit, space);
      // Once it was moved, zooming does not pull it back.
      const anywhere = moved || Math.hypot(kept.x - current.x, kept.y - current.y) > 1;
      const settled = clampZoom(next, fit, space, anywhere);
      if (settled.factor === current.factor && settled.x === current.x && settled.y === current.y)
        return;
      zoomRef.current = settled;
      paintRef.current();
      if (settled.factor === current.factor) return;
      if (!glideRef.current || performance.now() - followedRef.current > FOLLOW_MS) follow();
    },
    [follow],
  );

  const stop = useCallback(() => {
    if (!glideRef.current) return;
    glideRef.current.stop();
    glideRef.current = null;
    follow();
  }, [follow]);
  useEffect(() => stop, [stop]);
  useEffect(() => () => coastRef.current?.(), []);

  /** Eases to a size. More input on the way only moves the target. */
  const glide = useCallback(
    (wanted: (from: number) => number, point: Point, kind: Glide, home = false) => {
      stopCoast();
      const { actual } = boundsRef.current;
      const from = glideRef.current?.target ?? zoomRef.current.factor;
      const target = zoomAt({ factor: from, x: 0, y: 0 }, wanted(from), point, actual).factor;
      if (!hasMotion(document.documentElement)) {
        change(home ? FIT : zoomAt(zoomRef.current, target, point, actual));
        return;
      }
      if (glideRef.current) {
        Object.assign(glideRef.current, { target, point, rate: GLIDE[kind], home });
        return;
      }
      glideRef.current = {
        target,
        point,
        rate: GLIDE[kind],
        home,
        stop: animate((seconds) => {
          const going = glideRef.current;
          if (!going) return false;
          // The first frame has no time behind it yet.
          const share = 1 - Math.exp(-going.rate * (seconds || 1 / 120));
          const next = glideZoom(
            zoomRef.current,
            going.target,
            going.point,
            share,
            boundsRef.current.actual,
          );
          if (going.home) {
            const left = Math.hypot(next.x, next.y) < 0.5 ? 0 : 1 - share;
            next.x *= left;
            next.y *= left;
          }
          change(next);
          const { factor, x, y } = zoomRef.current;
          if (factor !== going.target || (going.home && (x || y))) return true;
          glideRef.current = null;
          follow();
          return false;
        }),
      };
    },
    [change, stopCoast, follow],
  );

  /** Moves it, and returns how much of that was past where it can go. */
  const move = useCallback(
    (x: number, y: number): Point => {
      if (glideRef.current) glideRef.current.home = false;
      const { factor, x: atX, y: atY } = zoomRef.current;
      change({ factor, x: atX + x, y: atY + y }, true);
      return { x: atX + x - zoomRef.current.x, y: atY + y - zoomRef.current.y };
    },
    [change],
  );

  /** Follows the hand, which has to pull harder past the limits. */
  const drag = useCallback(
    (x: number, y: number) => {
      if (coastRef.current) stopCoast();
      const past = move(x + pulledRef.current.x, y + pulledRef.current.y);
      if (!hasMotion(document.documentElement)) return;
      pulledRef.current = past;
      showGive({ x: rubberBand(past.x, GIVE), y: rubberBand(past.y, GIVE) });
    },
    [move, showGive, stopCoast],
  );

  /** Lets go of it at a speed in pixels per second. It rolls out, and swings back from a limit. */
  const release = useCallback(
    (speed: Point) => {
      const { x, y } = pulledRef.current;
      pulledRef.current = STILL;
      if (!hasMotion(document.documentElement)) return;
      const axes = [
        {
          speed: speed.x,
          pull: createSpring(rubberBand(x, GIVE), { stiffness: 260, damping: 26 }),
        },
        {
          speed: speed.y,
          pull: createSpring(rubberBand(y, GIVE), { stiffness: 260, damping: 26 }),
        },
      ];
      for (const { pull } of axes) pull.target = 0;
      coastRef.current?.();
      coastRef.current = animate((seconds) => {
        const time = Math.min(seconds, 0.064);
        const [byX, byY] = axes.map((axis) => {
          axis.speed *= Math.exp(-FRICTION * time);
          return axis.speed * time;
        });
        const past = move(byX, byY);
        [past.x, past.y].forEach((over, i) => {
          if (Math.abs(over) < 0.01) return;
          // What is left of the speed goes into the give.
          axes[i].pull.velocity += axes[i].speed * 0.5;
          axes[i].speed = 0;
        });
        const swinging = axes.map(({ pull }) => pull.step(time)).some(Boolean);
        const rolling = axes.some((axis) => Math.abs(axis.speed) > 6);
        const on = swinging || rolling;
        showGive(on ? { x: axes[0].pull.value, y: axes[1].pull.value } : STILL);
        if (!on) coastRef.current = null;
        return on;
      });
    },
    [move, showGive],
  );

  /** At once. Stable, so that it can run when the picture changes. */
  const reset = useCallback(() => {
    stop();
    stopCoast();
    zoomRef.current = FIT;
    setZoom(FIT);
    paintRef.current();
  }, [stop, stopCoast]);

  return useMemo(() => {
    const middle = { x: 0, y: 0 };
    return {
      zoom,
      boundsRef,
      by: (ratio: number, point: Point = middle, kind: Glide = "step") =>
        glide((from) => from * ratio, point, kind),
      to: (factor: number) => glide(() => factor, middle, "step"),
      /** Past its limits by this much, while it is pulled there. */
      giveRef,
      /** Where it is now, which `zoom` follows. */
      zoomRef,
      paintRef,
      /** By exactly this much, as for a touchpad, which slows down by itself. */
      pan: (x: number, y: number) => {
        if (coastRef.current) stopCoast();
        move(x, y);
      },
      drag,
      release,
      /** A press catches a picture that still rolls. */
      hold: stopCoast,
      fit: () => glide(() => FIT.factor, middle, "step", true),
      reset,
    };
  }, [zoom, move, drag, release, stopCoast, glide, reset]);
};

export type ZoomControl = ReturnType<typeof useZoom>;
