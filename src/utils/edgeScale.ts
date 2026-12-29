// Integrate coverage over the destination footprint. On high-contrast
// boundaries bring back a little of the rarer extreme to retain fine lines.
export function edgeScale(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  width: number,
  height: number,
) {
  const out = new Uint8ClampedArray(width * height * 4);
  const sx = w / width,
    sy = h / height;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const left = x * sx,
        top = y * sy,
        right = Math.min(w, (x + 1) * sx),
        bottom = Math.min(h, (y + 1) * sy);
      let sum = 0,
        r = 0,
        g = 0,
        b = 0,
        lo = 256,
        hi = -1,
        dark = 0,
        light = 0;
      for (let j = Math.floor(top); j < bottom; j++)
        for (let i = Math.floor(left); i < right; i++) {
          const k = (j * w + i) * 4;
          const weight =
            (Math.min(right, i + 1) - Math.max(left, i)) *
            (Math.min(bottom, j + 1) - Math.max(top, j)) *
            data[k + 3];
          if (!weight) continue;
          sum += weight;
          r += weight * data[k];
          g += weight * data[k + 1];
          b += weight * data[k + 2];
          const l = (data[k] * 2 + data[k + 1] * 5 + data[k + 2]) / 8;
          if (l < lo) {
            lo = l;
            dark = k;
          }
          if (l > hi) {
            hi = l;
            light = k;
          }
        }
      if (!sum) continue;
      const dest = 4 * (y * width + x);
      const mean = (r * 2 + g * 5 + b) / (8 * sum);
      const shift = hi > lo ? (mean - lo) / (hi - lo) - 0.5 : 0;
      const ink = shift > 0 ? dark : light;
      const gain =
        (Math.min(0.38, Math.abs(shift) * 1.4) * Math.min(1, (hi - lo) / 100) * data[ink + 3]) /
        255;
      out[dest] = (r / sum) * (1 - gain) + data[ink] * gain;
      out[dest + 1] = (g / sum) * (1 - gain) + data[ink + 1] * gain;
      out[dest + 2] = (b / sum) * (1 - gain) + data[ink + 2] * gain;
      out[dest + 3] = sum / (sx * sy);
    }
  return out;
}
