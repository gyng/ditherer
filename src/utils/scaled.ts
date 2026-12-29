import { edgeScale } from "./edgeScale";
type Picture = CanvasImageSource & { width: number; height: number };

/** The whole picture in another size. */
export const scaled = (picture: Picture, width: number, height: number, edges = false) => {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) return canvas;
  if (
    edges &&
    width <= picture.width &&
    height <= picture.height &&
    (width < picture.width || height < picture.height)
  ) {
    const source = document.createElement("canvas");
    source.width = picture.width;
    source.height = picture.height;
    const ctx = source.getContext("2d");
    if (ctx) {
      ctx.drawImage(picture, 0, 0, source.width, source.height);
      const data = ctx.getImageData(0, 0, source.width, source.height).data;
      context.putImageData(
        new ImageData(edgeScale(data, source.width, source.height, width, height), width, height),
        0,
        0,
      );
      return canvas;
    }
  }
  // Pixel art keeps its squares when it is made larger.
  context.imageSmoothingEnabled =
    Math.max(picture.width, picture.height) > 128 || width < picture.width;
  context.imageSmoothingQuality = "high";
  context.drawImage(picture, 0, 0, width, height);
  return canvas;
};
