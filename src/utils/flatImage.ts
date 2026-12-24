const SAMPLE_SIZE = 32;
/** Channel spread, out of 255, under which a picture reads as a blank. */
const FLAT_SPREAD = 6;

/** Whether RGBA pixels are close to a single colour. */
export const isFlat = (pixels: ArrayLike<number>): boolean => {
  const count = pixels.length / 4;
  for (let channel = 0; channel < 3; channel += 1) {
    let sum = 0;
    let squares = 0;
    for (let i = channel; i < pixels.length; i += 4) {
      const value = (pixels[i] * pixels[i - channel + 3]) / 255;
      sum += value;
      squares += value * value;
    }
    const mean = sum / count;
    if (squares / count - mean * mean >= FLAT_SPREAD ** 2) return false;
  }
  return true;
};

let sampler: CanvasRenderingContext2D | null = null;

/** Whether an image has nothing to see in it. */
export const isFlatImage = (image: CanvasImageSource): boolean => {
  if (!sampler) {
    const canvas = document.createElement("canvas");
    canvas.width = SAMPLE_SIZE;
    canvas.height = SAMPLE_SIZE;
    sampler = canvas.getContext("2d", { willReadFrequently: true });
  }
  if (!sampler) return false;
  sampler.clearRect(0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
  sampler.drawImage(image, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
  return isFlat(sampler.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data);
};
