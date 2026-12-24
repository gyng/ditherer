import { zipSync } from "fflate";
import { normalizeGifFrames, toGifBuffer, type GifFrame } from "../helpers";

export const revokeObjectUrl = (url: string | null) => {
  if (url) {
    URL.revokeObjectURL(url);
  }
};

export const replaceObjectUrl = (previousUrl: string | null, blob: Blob | null) => {
  revokeObjectUrl(previousUrl);
  return blob ? URL.createObjectURL(blob) : null;
};

export const canvasToBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob | null>((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });

export const encodeGifBlob = async (frames: GifFrame[]) => {
  const normalizedFrames = normalizeGifFrames(frames);
  const { encode } = await import("modern-gif");
  const output = await encode({
    width: normalizedFrames[0].width,
    height: normalizedFrames[0].height,
    frames: normalizedFrames.map((frame) => ({
      data: toGifBuffer(frame.data),
      delay: frame.delay,
    })),
  });

  return new Blob([output], { type: "image/gif" });
};

/** The images are packed already, so the archive only holds them. */
export const zipFrames = async (images: Blob[]) => {
  const files: Record<string, Uint8Array> = {};
  for (const [index, image] of images.entries()) {
    files[`ditherer-seq-${String(index).padStart(4, "0")}.png`] = new Uint8Array(
      await image.arrayBuffer(),
    );
  }
  const zipped = zipSync(files, { level: 0 });
  return new Blob([new Uint8Array(zipped)], { type: "application/zip" });
};
