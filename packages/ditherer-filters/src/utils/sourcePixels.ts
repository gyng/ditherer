import type { FilterCanvas } from "../filters/types";
import { cloneCanvas, releasePooledCanvas } from "./index";

// A WebGL or bitmap renderer canvas is drawable but cannot also create
// a 2D context. Reuse the blank destination when a filter already has one.
export function sourcePixels(input: FilterCanvas, destination?: FilterCanvas) {
  const { width, height } = input;
  const direct = input.getContext("2d");
  if (direct) return direct.getImageData(0, 0, width, height).data;
  const copy = destination ?? cloneCanvas(input, false);
  try {
    const ctx = copy.getContext("2d");
    if (!ctx) return undefined;
    ctx.drawImage(input, 0, 0);
    return ctx.getImageData(0, 0, width, height).data;
  } finally {
    if (!destination) releasePooledCanvas(copy);
  }
}
