import { releasePooledCanvas, takePooledCanvas } from "./index";
import type { FilterCanvas } from "../filters/types";

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Samples taken along each side of the image. Enough for a dense trace at any size. */
const SAMPLE_SIDE = 288;

/** Rec. 709 colour difference, each about -0.5 to 0.5. */
export const chroma = (r: number, g: number, b: number): { cb: number; cr: number } => {
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return { cb: (b - y) / 1.8556 / 255, cr: (r - y) / 1.5748 / 255 };
};

/** Slightly more than full-strength magenta and green reach, the furthest out. */
const FULL_SCALE = 0.62;

/** Where a colour lands, as a fraction of the scope's radius. Up is towards red. */
export const scopePoint = (r: number, g: number, b: number): { x: number; y: number } => {
  const { cb, cr } = chroma(r, g, b);
  return { x: cb / FULL_SCALE, y: -cr / FULL_SCALE };
};

export const SCOPE_TARGETS = [
  { label: "R", rgb: [255, 0, 0] },
  { label: "Mg", rgb: [255, 0, 255] },
  { label: "B", rgb: [0, 0, 255] },
  { label: "Cy", rgb: [0, 255, 255] },
  { label: "G", rgb: [0, 255, 0] },
  { label: "Yl", rgb: [255, 255, 0] },
] as const;

/** Compass degrees, clockwise from the top. */
export const bearing = (x: number, y: number): number =>
  ((Math.atan2(x, -y) * 180) / Math.PI + 360) % 360;

export type ScopeReading = {
  /** Bearing of the average colour, or null for a neutral image. */
  hue: number | null;
  /** Distance of the average pixel from the centre, 0 to 1. */
  saturation: number;
  luminance: number;
  clipped: number;
};

/** Reads an even grid of pixels, never blended ones: blending would invent colours. */
export const sampleImage = (input: FilterCanvas): Uint8ClampedArray => {
  const width = Math.min(SAMPLE_SIDE, input.width);
  const height = Math.min(SAMPLE_SIDE, input.height);
  const small = takePooledCanvas(width, height);
  const context = small.getContext("2d", { willReadFrequently: true }) as Context;
  context.clearRect(0, 0, width, height);
  context.imageSmoothingEnabled = false;
  context.drawImage(input, 0, 0, width, height);
  const pixels = context.getImageData(0, 0, width, height).data;
  releasePooledCanvas(small);
  return pixels;
};

export const readScope = (pixels: Uint8ClampedArray): ScopeReading => {
  let count = 0;
  let sumX = 0;
  let sumY = 0;
  let reach = 0;
  let light = 0;
  let clipped = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] === 0) continue;
    const r = pixels[i];
    const g = pixels[i + 1];
    const b = pixels[i + 2];
    const { x, y } = scopePoint(r, g, b);
    count += 1;
    sumX += x;
    sumY += y;
    reach += Math.hypot(x, y);
    light += (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    if (Math.max(r, g, b) === 255 || Math.max(r, g, b) === 0) clipped += 1;
  }
  if (count === 0) return { hue: null, saturation: 0, luminance: 0, clipped: 0 };
  const x = sumX / count;
  const y = sumY / count;
  return {
    hue: Math.hypot(x, y) < 0.005 ? null : bearing(x, y),
    saturation: Math.min(1, reach / count),
    luminance: light / count,
    clipped: clipped / count,
  };
};

/**
 * Adds the trace to `context`, centred on (cx, cy). `tint` is the beam colour;
 * without one, each point glows in the colour it stands for.
 */
export const drawTrace = (
  context: Context,
  pixels: Uint8ClampedArray,
  { cx, cy, radius }: { cx: number; cy: number; radius: number },
  { zoom, intensity, tint }: { zoom: number; intensity: number; tint: readonly number[] | null },
) => {
  // The beam is at least a pixel wide, so the trace needs no more detail than this.
  const side = Math.max(8, Math.min(512, Math.round(radius * 2)));
  const half = side / 2;
  const hits = new Float32Array(side * side * 4);
  let count = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] === 0) continue;
    count += 1;
    const point = scopePoint(pixels[i], pixels[i + 1], pixels[i + 2]);
    const x = Math.floor(half + point.x * zoom * half);
    const y = Math.floor(half + point.y * zoom * half);
    if ((x + 0.5 - half) ** 2 + (y + 0.5 - half) ** 2 > half * half) continue;
    const at = (y * side + x) * 4;
    hits[at] += pixels[i];
    hits[at + 1] += pixels[i + 1];
    hits[at + 2] += pixels[i + 2];
    hits[at + 3] += 1;
  }
  if (count === 0) return;

  const trace = takePooledCanvas(side, side);
  const traceContext = trace.getContext("2d", { willReadFrequently: true }) as Context;
  const image = traceContext.createImageData(side, side);
  // One pixel in this many lights a point halfway, whatever the image or scope size.
  const gain = (intensity * side * side * 0.02) / count;
  for (let at = 0; at < hits.length; at += 4) {
    const weight = hits[at + 3];
    if (weight === 0) continue;
    const peak = Math.max(hits[at], hits[at + 1], hits[at + 2], 1);
    for (let channel = 0; channel < 3; channel += 1) {
      image.data[at + channel] = tint ? tint[channel] : 60 + (195 * hits[at + channel]) / peak;
    }
    image.data[at + 3] = 255 * (1 - Math.exp(-weight * gain - 0.12));
  }
  traceContext.putImageData(image, 0, 0);

  context.save();
  context.globalCompositeOperation = "lighter";
  context.imageSmoothingEnabled = true;
  context.drawImage(trace, cx - radius, cy - radius, radius * 2, radius * 2);
  // A faint halo, as from a bright beam.
  context.globalAlpha = 0.18;
  const halo = Math.max(1, radius / 160);
  for (const [dx, dy] of [
    [-halo, 0],
    [halo, 0],
    [0, -halo],
    [0, halo],
  ]) {
    context.drawImage(trace, cx - radius + dx, cy - radius + dy, radius * 2, radius * 2);
  }
  context.restore();
  releasePooledCanvas(trace);
};
