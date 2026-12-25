/** Turns rows into columns, in blocks that fit the cache of the processor. */
export const transpose = (
  from: Uint32Array,
  to: Uint32Array,
  w: number,
  h: number,
): Uint32Array => {
  const block = 32;
  for (let top = 0; top < h; top += block) {
    const bottom = Math.min(top + block, h);
    for (let left = 0; left < w; left += block) {
      const right = Math.min(left + block, w);
      for (let y = top; y < bottom; y += 1) {
        for (let x = left; x < right; x += 1) to[x * h + y] = from[y * w + x];
      }
    }
  }
  return to;
};
