import type { FilterCanvas } from "../filters/types";
import { releasePooledCanvas, takePooledCanvas } from "../utils/index";

/** The same bounds and aspect ratio on the GPU and the canvas fallback. */
export function previewDimensions(width: number, height: number, limit?: number) {
  if (!limit || !Number.isFinite(limit) || limit < 1) return;
  const scale = Math.min(1, Math.min(1024, limit) / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Resize the displayed result, after any working-resolution restoration. */
export function canvasPreview(
  source: FilterCanvas,
  limit?: number,
  create: (width: number, height: number) => FilterCanvas = takePooledCanvas,
) {
  const size = previewDimensions(source.width, source.height, limit);
  if (!size) return;
  const small = create(size.width, size.height);
  try {
    const ctx = small.getContext("2d", { willReadFrequently: true }) as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null;
    if (!ctx) return;
    ctx.imageSmoothingEnabled = true;
    ctx.clearRect(0, 0, size.width, size.height);
    ctx.drawImage(source, 0, 0, size.width, size.height);
    const { data } = ctx.getImageData(0, 0, size.width, size.height);
    return { ...size, imageData: data.buffer as ArrayBuffer };
  } finally {
    releasePooledCanvas(small);
  }
}
