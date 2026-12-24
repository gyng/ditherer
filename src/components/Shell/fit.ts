export type Size = { width: number; height: number };

/**
 * Display size for a canvas inside the space available. Dither patterns break
 * up at fractional zoom, so crisp canvases only grow in whole device pixels.
 */
export const fitCanvas = (canvas: Size, space: Size, pixelRatio: number, crisp: boolean): Size => {
  if (!canvas.width || !canvas.height || !space.width || !space.height)
    return { width: 0, height: 0 };
  const zoom =
    Math.min(space.width / canvas.width, space.height / canvas.height) * Math.max(pixelRatio, 1);
  const applied = (crisp && zoom > 1 ? Math.floor(zoom) : zoom) / Math.max(pixelRatio, 1);
  return { width: canvas.width * applied, height: canvas.height * applied };
};

/** How large something is shown next to its own width, as a whole percent. */
export const zoomPercent = (shownWidth: number, sourceWidth: number) => {
  const percent = Math.round((shownWidth / sourceWidth) * 100);
  return percent < 1 ? "<1%" : `${percent}%`;
};
