/** Whether a packed RGBA8 input can bypass canvas alpha conversion. */
export function opaqueRGBA(imageData: ArrayBuffer) {
  const pixels = new Uint8Array(imageData);
  for (let i = 3; i < pixels.length; i += 4) if (pixels[i] !== 255) return false;
  return true;
}
