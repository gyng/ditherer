/** Runs with an element that has loaded, and lets go of the file after it. */
const withUrl = async <T>(blob: Blob, use: (url: string) => Promise<T>) => {
  const url = URL.createObjectURL(blob);
  try {
    return await use(url);
  } finally {
    URL.revokeObjectURL(url);
  }
};

/** A picture on a canvas, also from an SVG file, which `createImageBitmap` refuses. */
export const decodePicture = (blob: Blob): Promise<HTMLCanvasElement> =>
  withUrl(blob, async (url) => {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    // A drawing without a size of its own gets that of a browser.
    canvas.width = image.naturalWidth || 300;
    canvas.height = image.naturalHeight || 150;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No canvas");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  });

/** The size of a picture or video. Throws if this browser cannot show it. */
export const mediaSize = (blob: Blob): Promise<{ width: number; height: number }> =>
  blob.type.startsWith("video/")
    ? withUrl(
        blob,
        (url) =>
          new Promise((resolve, reject) => {
            const video = document.createElement("video");
            video.muted = true;
            video.preload = "metadata";
            video.onloadedmetadata = () => {
              const { videoWidth: width, videoHeight: height } = video;
              video.removeAttribute("src");
              if (width && height) resolve({ width, height });
              else reject(new Error("It has no picture"));
            };
            video.onerror = () => reject(new Error("It cannot be played"));
            video.src = url;
          }),
      )
    : decodePicture(blob).then(({ width, height }) => ({ width, height }));
