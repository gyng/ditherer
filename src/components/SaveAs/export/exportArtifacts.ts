import { zipSync } from "fflate";
import { encodeGif } from "./animatedGif";
import { normalizeGifFrames, type GifFrame } from "../helpers";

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

export const encodeGifBlob = async (frames: GifFrame[]) =>
  new Blob((await encodeGif(normalizeGifFrames(frames))) as BlobPart[], { type: "image/gif" });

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
