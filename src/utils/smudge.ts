import type { Sample } from "./brushes";

/**
 * Drags what lies on a layer along with the brush. It changes the pixels in place, which start at
 * `left` and `top` of where the samples are.
 */
export const smudge = (
  { data, width, height }: ImageData,
  samples: Sample[],
  radius: number,
  /** From 0 to 1: how much of what it carries it leaves at each step. */
  strength: number,
  left: number,
  top: number,
) => {
  const reach = Math.max(1, Math.ceil(radius));
  const across = reach * 2 + 1;
  // Of the color as far as it covers, or what is clear would darken it.
  const carried = new Float32Array(across * across * 4);
  const shape = new Float32Array(across * across);
  for (let row = 0; row < across; row += 1)
    for (let column = 0; column < across; column += 1) {
      const away = Math.hypot(column - reach, row - reach) / Math.max(0.5, radius);
      // Flat in the middle, and soft at the edge.
      shape[row * across + column] = Math.min(1, Math.max(0, (1 - away) * 2.5));
    }
  const keeps = 0.5 + 0.5 * strength;
  samples.forEach(({ x, y, pressure }, index) => {
    const startX = Math.round(x - left) - reach;
    const startY = Math.round(y - top) - reach;
    for (let row = 0; row < across; row += 1) {
      const toY = startY + row;
      if (toY < 0 || toY >= height) continue;
      for (let column = 0; column < across; column += 1) {
        const toX = startX + column;
        const cell = row * across + column;
        if (toX < 0 || toX >= width || shape[cell] === 0) continue;
        const at = (toY * width + toX) * 4;
        const from = cell * 4;
        const cover = data[at + 3] / 255;
        const here = [data[at] * cover, data[at + 1] * cover, data[at + 2] * cover, data[at + 3]];
        if (index === 0) {
          for (let part = 0; part < 4; part += 1) carried[from + part] = here[part];
          continue;
        }
        const amount = shape[cell] * keeps * pressure;
        for (let part = 0; part < 4; part += 1) {
          here[part] += (carried[from + part] - here[part]) * amount;
          carried[from + part] = here[part];
        }
        const shown = here[3] / 255;
        for (let part = 0; part < 3; part += 1)
          data[at + part] = shown > 0 ? here[part] / shown : 0;
        data[at + 3] = here[3];
      }
    }
  });
};
