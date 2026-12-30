export type PictureColors = {
  /** Every different color once, as 0xrrggbb, in the order in which they appear. */
  colors: Uint32Array;
  /** The sum of the alphas of the pixels of each color, a whole number. */
  weights: Float64Array;
  /** For each visible pixel looked at, the place of its color in `colors`. */
  samples: Uint32Array;
  sampleAlphas: Uint8Array;
};

// A worker can compare two matchers on the same frame. Retain only
// swatches or the bounded K-means samples for the duration of this trial.
export const paletteTrial = Symbol("palette trial");
export type PaletteTrial = {
  colors?: number[][];
  initial?: NonNullable<ReturnType<typeof import("../filters/kmeans").seedKMeans>>;
  ms: number;
};
export function trialOf(options: object) {
  return (options as { [paletteTrial]?: PaletteTrial })[paletteTrial];
}
export function choosePalette(options: object, read: () => number[][]) {
  const trial = trialOf(options);
  if (!trial) return read();
  const start = performance.now();
  trial.colors = read();
  trial.ms = performance.now() - start;
  return trial.colors;
}

/**
 * The colors of the visible pixels, looking at every `step`th one across and down. Filters that
 * choose a palette work on these, as a picture has far fewer colors than pixels.
 */
export const pictureColors = (
  buf: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  step = 1,
): PictureColors => {
  const most = Math.ceil(width / step) * Math.ceil(height / step);
  const bits = Math.max(4, Math.ceil(Math.log2(most * 2 + 1)));
  // Where the place of each color is kept, plus one. A taken slot leads to the one after it.
  const slots = new Uint32Array(1 << bits);
  const colors = new Uint32Array(most);
  const weights = new Float64Array(most);
  const samples = new Uint32Array(most);
  const sampleAlphas = new Uint8Array(most);
  let count = 0;
  let sampled = 0;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const at = (y * width + x) * 4;
      const alpha = buf[at + 3];
      if (alpha === 0) continue;
      const color = (buf[at] << 16) | (buf[at + 1] << 8) | buf[at + 2];
      let slot = Math.imul(color, 0x9e3779b1) >>> (32 - bits);
      while (slots[slot] > 0 && colors[slots[slot] - 1] !== color) {
        slot = (slot + 1) & (slots.length - 1);
      }
      if (slots[slot] === 0) {
        colors[count] = color;
        slots[slot] = ++count;
      }
      const place = slots[slot] - 1;
      weights[place] += alpha;
      samples[sampled] = place;
      sampleAlphas[sampled] = alpha;
      sampled += 1;
    }
  }
  return {
    colors: colors.subarray(0, count),
    weights: weights.subarray(0, count),
    samples: samples.subarray(0, sampled),
    sampleAlphas: sampleAlphas.subarray(0, sampled),
  };
};
