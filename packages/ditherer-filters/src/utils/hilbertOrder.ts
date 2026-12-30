// Pixel index in the padded n by n square, where n is a power of two.
export function hilbertPoint(d: number, n: number) {
  let x = 0;
  let y = 0;
  let t = d;
  for (let s = 1; s < n; s *= 2) {
    const rx = 1 & (t >> 1);
    const ry = 1 & (t ^ rx);
    if (ry === 0) {
      if (rx === 1) {
        x = s - 1 - x;
        y = s - 1 - y;
      }
      const tmp = x;
      x = y;
      y = tmp;
    }
    x += s * rx;
    y += s * ry;
    t >>= 2;
  }
  return y * n + x;
}

// The inverse mapping lets a short quality check start partway through
// the original scan without generating a full image's worth of indices.
export function hilbertDistance(x: number, y: number, n: number) {
  let d = 0;
  for (let s = n / 2; s >= 1; s /= 2) {
    const rx = x & s ? 1 : 0,
      ry = y & s ? 1 : 0;
    d += s * s * ((3 * rx) ^ ry);
    if (!ry) {
      if (rx) {
        x = s - 1 - x;
        y = s - 1 - y;
      }
      const temp = x;
      x = y;
      y = temp;
    }
  }
  return d;
}

// Hilbert space-filling curve. Pad image to next power-of-2 for the curve,
// then drop out-of-bounds points. Adapted from the standard d2xy mapping.
export const hilbertOrder = (W: number, H: number): Uint32Array => {
  let n = 1;
  while (n < W || n < H) n *= 2;
  const order = new Uint32Array(W * H);
  let idx = 0;
  for (let d = 0; d < n * n;) {
    const point = hilbertPoint(d, n),
      x = point % n,
      y = Math.floor(point / n);
    if (x < W && y < H) {
      order[idx++] = y * W + x;
      d++;
      continue;
    }
    // An aligned Hilbert square is one contiguous interval. Skip the
    // largest square here that's wholly outside a thin or cropped image.
    let side = 1;
    while (side < n && (x - (x % (2 * side)) >= W || y - (y % (2 * side)) >= H)) side *= 2;
    const area = side * side;
    d += area - (d % area);
  }
  return order;
};
