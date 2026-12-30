import type { WorkerChainEntry } from "../workers/types";
import { deserializeOptions } from "../workers/options";

// Each swatch has one bit. A pixel must match the same swatch in all three
// channels. Intersecting three masks keeps the full-frame check inexpensive
// even for ordered ink lists with many shared channel values.
function paletteDots(colors: number[][], dots: Uint32Array, source: Uint32Array) {
  const stride = 3 * 256;
  const inks = new Uint32Array(Math.ceil(colors.length / 32) * stride);
  for (let i = 0; i < colors.length; i++) {
    const [r, g, b] = colors[i];
    const base = (i >>> 5) * stride;
    const bit = 1 << (i & 31);
    inks[base + r] |= bit;
    inks[base + 256 + g] |= bit;
    inks[base + 512 + b] |= bit;
  }
  pixels: for (let i = 0; i < dots.length; i++) {
    const v = dots[i];
    if ((v ^ source[i]) & 0xff000000) return false;
    const r = v & 255,
      g = 256 + ((v >>> 8) & 255),
      b = 512 + ((v >>> 16) & 255);
    for (let j = 0; j < inks.length; j += stride)
      if (inks[j + r] & inks[j + g] & inks[j + b]) continue pixels;
    return false;
  }
  return true;
}

export function legalDots(ink: WorkerChainEntry | undefined, x: Uint32Array, y: Uint32Array) {
  if (x.length !== y.length) return false;
  if (!ink) {
    for (let i = 0; i < x.length; i++) if ((x[i] ^ y[i]) & 0xff000000) return false;
    return true;
  }
  const palette = deserializeOptions(ink.options).palette?.options as
    | { colors?: number[][]; levels?: number }
    | undefined;
  if (palette?.colors) return paletteDots(palette.colors, x, y);
  const steps = (palette?.levels ?? 2) - 1;
  if (!(steps >= 1 && steps <= 255)) return false;
  if (steps === 1) {
    // Expand the low bit in each RGB byte to its full channel. A valid
    // binary pixel is unchanged. Keep the alpha comparison independent.
    for (let i = 0; i < x.length; i++) {
      const v = x[i];
      if (v >>> 24 !== y[i] >>> 24 || (v & 0xffffff) !== (v & 0x010101) * 255) return false;
    }
  } else {
    const legal = new Uint8Array(256);
    for (let i = 0; i <= steps; i++) legal[Math.round((i * 255) / steps)] = 1;
    for (let i = 0; i < x.length; i++) {
      const v = x[i];
      if (
        v >>> 24 !== y[i] >>> 24 ||
        !(legal[v & 255] && legal[(v >>> 8) & 255] && legal[(v >>> 16) & 255])
      )
        return false;
    }
  }
  return true;
}

// A parallel diffusion scan can move dots. Compare local tone and texture
// at the same scale regardless of resolution. Don't allocate a full frame.
export function similarDots(
  ink: WorkerChainEntry | undefined,
  width: number,
  height: number,
  a: ArrayBuffer,
  b: ArrayBuffer,
  playbackCheck = false,
) {
  const x = new Uint32Array(a),
    y = new Uint32Array(b);
  if (!legalDots(ink, x, y)) return false;
  // A full 4K neighbourhood comparison can delay the next frame. Spread
  // at most 512 blocks across a playback trial with a fixed jitter so the
  // sample does not lock onto repeating rows. Offline checks use them all.
  let total = 0,
    large = 0,
    n = 0;
  const dx = [0, 0, 0],
    dy = [0, 0, 0];
  // When the canvas was restored from a smaller grid, each dot occupies
  // several pixels. Compare the same 16-by-16 neighborhood in working
  // pixels. Fewer edges remain per displayed pixel at that scale.
  const scale = Math.max(0.25, Math.min(1, ink?.resolution ?? 1));
  const block = Math.round(16 / scale);
  const across = Math.ceil(width / block);
  const count = across * Math.ceil(height / block);
  const samples = playbackCheck ? Math.min(count, Math.ceil(512 * scale)) : count;
  for (let k = 0; k < samples; k++) {
    const jitter = (Math.imul(k, 2654435761) >>> 0) / 4294967296;
    const tile = samples === count ? k : Math.floor(((k + jitter) * count) / samples);
    const row = Math.floor(tile / across) * block,
      col = (tile % across) * block;
    const w = Math.min(width - col, block),
      h = Math.min(height - row, block);
    n += w * h;
    let r = 0,
      g = 0,
      blue = 0;
    for (let sy = row; sy < row + h; sy++) {
      const start = sy * width + col;
      for (let i = start; i < start + w; i++) {
        const v = x[i],
          u = y[i];
        r += (v & 255) - (u & 255);
        g += ((v >>> 8) & 255) - ((u >>> 8) & 255);
        blue += ((v >>> 16) & 255) - ((u >>> 16) & 255);
        for (let c = 0; c < 3; c++) {
          const shift = c * 8;
          const left = (v >>> shift) & 255,
            right = (u >>> shift) & 255;
          if (i > start)
            dx[c] +=
              Math.abs(left - ((x[i - 1] >>> shift) & 255)) -
              Math.abs(right - ((y[i - 1] >>> shift) & 255));
          if (sy > row)
            dy[c] +=
              Math.abs(left - ((x[i - width] >>> shift) & 255)) -
              Math.abs(right - ((y[i - width] >>> shift) & 255));
        }
      }
    }
    const diff = Math.abs(r) + Math.abs(g) + Math.abs(blue);
    total += diff;
    if (diff > 3 * 14 * w * h) large += w * h;
  }
  return (
    total <= 3 * 5 * n &&
    large <= 0.04 * n &&
    dx.every((d) => Math.abs(d) <= n * 23 * scale) &&
    dy.every((d) => Math.abs(d) <= n * 23 * scale)
  );
}

// When a tiny sample offset lands on another side of a texture edge,
// the worst channel alone overstates the change. Bound both the frequency
// and energy of such differences. Never trade opacity for speed.
export function similarTexture(
  a: ArrayBuffer,
  b: ArrayBuffer,
  limit = 255,
  outlierFraction = 0.003,
) {
  const x = new Uint8Array(a),
    y = new Uint8Array(b);
  let total = 0,
    energy = 0,
    large = 0;
  for (let i = 0; i < x.length; i += 4) {
    if (x[i + 3] !== y[i + 3]) return false;
    const r = x[i] - y[i],
      g = x[i + 1] - y[i + 1],
      blue = x[i + 2] - y[i + 2];
    total += Math.abs(r) + Math.abs(g) + Math.abs(blue);
    energy += r * r + g * g + blue * blue;
    const peak = Math.max(Math.abs(r), Math.abs(g), Math.abs(blue));
    if (peak > limit) return false;
    if (peak > 3) large++;
  }
  const n = x.length / 4;
  return total <= 3 * 0.35 * n && energy <= 3 * 4 * n && large <= outlierFraction * n;
}

// Flow tracing uses nearest samples of a changing tangent field. A tied
// sample can move a stroke edge and change nearby cleanup decisions.
// Require the same ink within the maximum three-pixel cleanup radius.
// Flat fields, colours, alpha and the rest of the line stay exact.
export function adjacentInk(a: ArrayBuffer, b: ArrayBuffer, w: number) {
  const x = new Uint32Array(a),
    y = new Uint32Array(b);
  let changed = 0;
  for (let i = 0; i < x.length; i++) {
    if (x[i] === y[i]) continue;
    if (++changed * 1000 > x.length || x[i] >>> 24 !== y[i] >>> 24) return false;
    const px = i % w;
    let matched = false;
    for (let j = i - 3 * w; j <= i + 3 * w && !matched; j += w) {
      if (j < 0 || j >= x.length) continue;
      for (let k = -Math.min(px, 3); k <= Math.min(w - 1 - px, 3); k++) {
        if (y[j + k] === x[i]) {
          matched = true;
          break;
        }
      }
    }
    if (!matched) return false;
  }
  return true;
}

// Lloyd refinement can put an equidistant pixel in a neighboring cluster.
// Require every ink to occur on both sides, including its exact alpha.
export function sameClusters(a: ArrayBuffer, b: ArrayBuffer) {
  const x = new Uint32Array(a),
    y = new Uint32Array(b);
  const seen = new Set<number>(),
    left = new Set<number>(),
    right = new Set<number>();
  let moved = 0;
  for (let i = 0; i < x.length; i++) {
    if (x[i] === y[i]) {
      seen.add(x[i]);
      if (seen.size > 32) return false;
      continue;
    }
    if (x[i] >>> 24 !== y[i] >>> 24 || ++moved * 2000 > x.length) return false;
    left.add(x[i]);
    right.add(y[i]);
    if (left.size > 32 || right.size > 32) return false;
  }
  for (const ink of left) if (!seen.has(ink) && !right.has(ink)) return false;
  for (const ink of right) if (!seen.has(ink) && !left.has(ink)) return false;
  return true;
}
