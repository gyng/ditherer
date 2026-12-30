import { releasePooledCanvas, takePooledCanvas } from "./index";

// The page pool can contain both kinds of canvas, and both GPU- and CPU-
// backed contexts. They round clipped corners differently and can use
// different image kernels. Keep either renderer on the same kind of
// surface. The caller owns the context and releases its canvas to the pool.
export function takeReadbackContext(width: number, height: number) {
  const canvas = takePooledCanvas(width, height);
  if (typeof OffscreenCanvas === "undefined" || canvas instanceof OffscreenCanvas) {
    const ctx = canvas.getContext("2d", { willReadFrequently: true }) as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null;
    if (
      ctx &&
      (typeof OffscreenCanvas === "undefined" ||
        !("getContextAttributes" in ctx) ||
        ctx.getContextAttributes().willReadFrequently !== false)
    )
      return ctx;
  }
  releasePooledCanvas(canvas);
  if (typeof OffscreenCanvas === "undefined") return null;
  return new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
}
