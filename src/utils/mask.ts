/**
 * The inside of a shape in black, and where it begins. With `whole`, each pixel is in or out by
 * its middle, so that what is cut and what is taken fit together without a seam.
 */
export const maskOf = (points: number[], width: number, height: number, whole: boolean) => {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let index = 0; index < points.length; index += 2) {
    left = Math.min(left, points[index] * width);
    right = Math.max(right, points[index] * width);
    top = Math.min(top, points[index + 1] * height);
    bottom = Math.max(bottom, points[index + 1] * height);
  }
  // A little is left out for rounding, or a box on whole pixels would take one more.
  left = Math.floor(left + 0.001);
  top = Math.floor(top + 0.001);
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(right - 0.001) - left;
  canvas.height = Math.ceil(bottom - 0.001) - top;
  const ctx = canvas.getContext("2d");
  if (!ctx || canvas.width < 1 || canvas.height < 1) return null;
  ctx.beginPath();
  for (let index = 0; index < points.length; index += 2)
    ctx.lineTo(points[index] * width - left, points[index + 1] * height - top);
  ctx.fill();
  if (whole) {
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    for (let at = 3; at < image.data.length; at += 4)
      image.data[at] = image.data[at] >= 128 ? 255 : 0;
    ctx.putImageData(image, 0, 0);
  }
  return { canvas, left, top };
};
