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
export const zipImages = async (images: { name: string; blob: Blob }[]) => {
  const files: Record<string, Uint8Array> = {};
  for (const { name, blob } of images) files[name] = new Uint8Array(await blob.arrayBuffer());
  const zipped = zipSync(files, { level: 0 });
  return new Blob([new Uint8Array(zipped)], { type: "application/zip" });
};

export const zipFrames = (images: Blob[]) =>
  zipImages(
    images.map((blob, index) => ({
      name: `ditherer-seq-${String(index).padStart(4, "0")}.png`,
      blob,
    })),
  );
