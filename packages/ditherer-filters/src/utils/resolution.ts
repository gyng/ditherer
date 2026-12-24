import type { FilterCanvas, FilterOptionValues } from "../filters/types";
import { paletteIsIdentity } from "../palettes/backend";
import { takePooledCanvas } from "./index";

/** A share of the full size, or 1 for anything that is not one. */
export const validResolution = (value: unknown): number =>
  typeof value === "number" && value > 0 && value < 1 ? value : 1;

const redraw = (source: FilterCanvas, width: number, height: number, smooth: boolean) => {
  const canvas = takePooledCanvas(width, height);
  const context = canvas.getContext("2d", { willReadFrequently: true }) as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null;
  if (!context) throw new Error("Failed to resize a filter's canvas");
  context.imageSmoothingEnabled = smooth;
  context.drawImage(source as CanvasImageSource, 0, 0, width, height);
  return canvas as FilterCanvas;
};

/** The picture at the size a filter works at. The same canvas at full resolution. */
export const shrinkForFilter = (canvas: FilterCanvas, resolution: number): FilterCanvas => {
  if (resolution >= 1) return canvas;
  const width = Math.max(1, Math.round(canvas.width * resolution));
  const height = Math.max(1, Math.round(canvas.height * resolution));
  return redraw(canvas, width, height, true);
};

/**
 * Brings a result back to the size the next filter expects. Colors that were cut down
 * to a palette stay as they are; anything else is smoothed.
 */
export const restoreFromFilter = (
  output: FilterCanvas,
  worked: FilterCanvas,
  full: FilterCanvas,
  options: FilterOptionValues,
): FilterCanvas => {
  if (worked === full) return output;
  // It left the picture alone.
  if (output === worked) return full;
  const crisp = !paletteIsIdentity(options.palette as Parameters<typeof paletteIsIdentity>[0]);
  // Some filters change the size, which keeps its proportion.
  const width = Math.max(1, Math.round(output.width * (full.width / worked.width)));
  const height = Math.max(1, Math.round(output.height * (full.height / worked.height)));
  return redraw(output, width, height, !crisp);
};

/** Pixels kept from another size are of no use to a filter. */
export const ofSize = <Pixels extends Uint8ClampedArray | Float32Array>(
  pixels: Pixels | null | undefined,
  { width, height }: { width: number; height: number },
): Pixels | null => (pixels && pixels.length === width * height * 4 ? pixels : null);
