type Picture = CanvasImageSource & { width: number; height: number };

/** The whole picture in another size. */
export const scaled = (picture: Picture, width: number, height: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) return canvas;
  // Pixel art keeps its squares when it is made larger.
  context.imageSmoothingEnabled =
    Math.max(picture.width, picture.height) > 128 || width < picture.width;
  context.imageSmoothingQuality = "high";
  context.drawImage(picture, 0, 0, width, height);
  return canvas;
};
