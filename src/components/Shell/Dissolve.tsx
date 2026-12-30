import { useLayoutEffect, useRef, type CSSProperties } from "react";
import { fadeFilterChanges } from "@src/ui/editorSettings";
import type { ChainEntry } from "reducers/filters";
import { ENTRANCE_MS } from "utils/holdPlayback";
import s from "./Stage.module.css";

type Picture = {
  opened: number;
  /** Changes when the picture becomes a different one, and not when it is only adjusted. */
  look: string;
  /** The settings that produced this frame. Video frames share them until an edit. */
  chain: readonly ChainEntry[] | null;
};

type DissolveProps = Picture & {
  image: { width: number; height: number } | null;
  style: CSSProperties;
};

/** Size of a dither cell on screen, in CSS pixels. */
const CELL = 5;
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

const sameShape = (a: HTMLCanvasElement, b: { width: number; height: number }) =>
  a.height > 0 && Math.abs(a.width / a.height - b.width / b.height) < 0.01;

/** An ordered dither pattern that is solid in the cells of one level. */
const cellPattern = (ctx: CanvasRenderingContext2D, level: number, cell: number) => {
  const tile = document.createElement("canvas");
  tile.width = cell * 4;
  tile.height = cell * 4;
  const index = BAYER.indexOf(level);
  tile.getContext("2d")?.fillRect((index % 4) * cell, Math.floor(index / 4) * cell, cell, cell);
  return ctx.createPattern(tile, "repeat");
};

/** Covers the canvas before it, and dithers away the last picture when the look or file changes. */
export const Dissolve = ({ image, look, style, opened, chain }: DissolveProps) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const shownRef = useRef<Picture | null>(null);
  const frameRef = useRef(0);
  const fade = fadeFilterChanges.use();

  // App draws the new result in its own layout effect, which runs after this
  // one, so the output still holds the last picture here.
  useLayoutEffect(() => {
    const canvas = ref.current;
    const last = canvas?.previousElementSibling as HTMLCanvasElement | null;
    if (!canvas || !last || !image) return;
    const previous = shownRef.current;
    const sameFile = previous?.opened === opened;
    const sameLook = sameFile && previous.look === look;
    if (sameLook && previous.chain === chain) return;
    shownRef.current = { opened, look, chain };
    // An adjustment should be visible even if the previous fade is still running.
    if (canvas.width) {
      cancelAnimationFrame(frameRef.current);
      canvas.width = 0;
    }
    if (sameLook || (sameFile && !fade)) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const from = previous && sameShape(last, image) ? last : null;
    canvas.width = from?.width ?? image.width;
    canvas.height = from?.height ?? image.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    if (from) {
      ctx.drawImage(from, 0, 0);
    } else {
      // Nothing to fade from, so the picture develops out of the page.
      ctx.fillStyle = getComputedStyle(canvas).color;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    const shownWidth = canvas.getBoundingClientRect().width || canvas.width;
    const cell = Math.max(1, Math.round((canvas.width / shownWidth) * CELL));
    ctx.globalCompositeOperation = "destination-out";
    const start = performance.now();
    let level = 0;
    const step = (now: number) => {
      const due = Math.floor(((now - start) / ENTRANCE_MS) * BAYER.length);
      if (due >= BAYER.length) {
        canvas.width = 0;
        return;
      }
      for (; level < due; level += 1) {
        ctx.fillStyle = cellPattern(ctx, level, cell) ?? "#000";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      frameRef.current = requestAnimationFrame(step);
    };
    frameRef.current = requestAnimationFrame(step);
  }, [image, chain]);

  useLayoutEffect(() => () => cancelAnimationFrame(frameRef.current), []);

  return <canvas ref={ref} width={0} className={s.dissolve} style={style} aria-hidden="true" />;
};
