/** The same bounds and aspect ratio on the GPU and the canvas fallback. */
export function previewDimensions(width: number, height: number, limit?: number) {
  if (!limit || !Number.isFinite(limit) || limit < 1) return;
  const scale = Math.min(1, Math.min(1024, limit) / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}
