import type { WorkerChainEntry } from "../workers/types";
import { deserializeOptions } from "../workers/options";

// A parallel diffusion scan can move dots. Check legal output colors and
// alpha everywhere, and compare local tone and texture at the same scale
// regardless of resolution. Avoid a second full-frame scratch buffer.
function inkTest(entry: WorkerChainEntry) {
  const palette = deserializeOptions(entry.options).palette as
    | { name?: string; options?: { colors?: number[][]; levels?: number } }
    | undefined;
  const colors = palette?.options?.colors;
  if (colors) {
    const inks = new Set(colors.map(([r, g, b]) => r | (g << 8) | (b << 16)));
    return (pixel: number) => inks.has(pixel & 0xffffff);
  }
  const scale = (palette?.options?.levels ?? 2) - 1;
  if (!(scale >= 1 && scale <= 255)) return () => false;
  if (scale === 1) return "binary" as const;
  const legal = new Uint8Array(256);
  for (let i = 0; i <= scale; i++) {
    // Both adjacent bytes represent an exact half step under f32 rounding.
    const value = (i * 255) / scale;
    legal[Math.round(value)] = 1;
    if (value % 1 === 0.5) legal[Math.floor(value)] = 1;
  }
  return (pixel: number) =>
    !!(legal[pixel & 255] && legal[(pixel >>> 8) & 255] && legal[(pixel >>> 16) & 255]);
}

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
  const allowed = ink && inkTest(ink);
  if (allowed === "binary") {
    // Expand the low bit in each RGB byte to its full channel. A valid
    // binary pixel is unchanged. Keep the alpha comparison independent.
    let invalid = 0;
    for (let i = 0; i < x.length; i++) {
      const v = x[i];
      invalid |= ((v ^ y[i]) & 0xff000000) | ((v & 0xffffff) ^ ((v & 0x010101) * 255));
    }
    if (invalid) return false;
  } else {
    for (let i = 0; i < x.length; i++) {
      if (x[i] >>> 24 !== y[i] >>> 24 || (allowed && !allowed(x[i]))) return false;
    }
  }
  // A full 4K neighbourhood comparison can delay the next frame. Spread
  // at most 512 blocks across a playback trial with a fixed jitter so the
  // sample does not lock onto repeating rows. Offline checks use them all.
  let total = 0,
    large = 0,
    dx = 0,
    dy = 0,
    n = 0;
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
        if (i > start)
          dx +=
            Math.abs(((v >>> 8) & 255) - ((x[i - 1] >>> 8) & 255)) -
            Math.abs(((u >>> 8) & 255) - ((y[i - 1] >>> 8) & 255));
        if (sy > row)
          dy +=
            Math.abs(((v >>> 8) & 255) - ((x[i - width] >>> 8) & 255)) -
            Math.abs(((u >>> 8) & 255) - ((y[i - width] >>> 8) & 255));
      }
    }
    const diff = Math.abs(r) + Math.abs(g) + Math.abs(blue);
    total += diff;
    if (diff > 3 * 14 * w * h) large += w * h;
  }
  return (
    total <= 3 * 5 * n &&
    large <= 0.04 * n &&
    Math.max(Math.abs(dx), Math.abs(dy)) <= n * 23 * scale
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
