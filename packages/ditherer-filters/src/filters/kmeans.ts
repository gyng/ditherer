import { ENUM, RANGE, PALETTE } from "../constants/controlTypes";
import { nearest } from "../palettes/index";
import {
  cloneCanvas,
  fillBufferPixel,
  getBufferIndex,
  laba2rgba,
  logFilterBackend,
  rgba2laba,
  srgbPaletteGetColor,
} from "../utils/index";
import { LAB_NEAREST, RGB_NEAREST } from "../constants/color";
import { renderColorsGL } from "../palettes/paletteGL";
import { pictureColors, trialOf } from "../utils/pictureColors";
import { defineFilter } from "./types";

export const COLOR_SPACE = {
  LAB: "LAB",
  RGB: "RGB",
} as const;

export const optionTypes = {
  k: { type: RANGE, range: [2, 32], step: 1, default: 8, desc: "Number of color clusters" },
  iterations: {
    type: RANGE,
    range: [1, 30],
    step: 1,
    default: 10,
    desc: "Clustering iterations for convergence",
  },
  sampleRate: {
    type: RANGE,
    range: [1, 20],
    step: 1,
    default: 4,
    desc: "Sample every Nth pixel for speed",
  },
  colorSpace: {
    type: ENUM,
    options: [
      {
        name: "Perceptual CIE Lab",
        value: COLOR_SPACE.LAB,
        desc: "Groups colors as people see them.",
      },
      {
        name: "Legacy RGB",
        value: COLOR_SPACE.RGB,
        desc: "Groups by RGB values, as older versions did.",
      },
    ],
    default: COLOR_SPACE.LAB,
    desc: "Space used for centroid averaging and nearest-cluster distance",
  },
  seed: {
    type: RANGE,
    range: [0, 9999],
    step: 1,
    default: 2718,
    desc: "Deterministic k-means++ initialization seed",
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette and quantization" },
};

export const defaults = {
  k: optionTypes.k.default,
  iterations: optionTypes.iterations.default,
  sampleRate: optionTypes.sampleRate.default,
  colorSpace: optionTypes.colorSpace.default,
  seed: optionTypes.seed.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

type ColorPoint = [number, number, number];

const distSq = (a: ColorPoint, b: ColorPoint) =>
  (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

const nearestCentroid = (pixel: ColorPoint, centroids: readonly ColorPoint[]): number => {
  let best = 0;
  let bestDist = Infinity;
  for (let c = 0; c < centroids.length; c += 1) {
    const d = distSq(pixel, centroids[c]);
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return best;
};

const mulberry32 = (seed: number) => {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
};

const toWorkingColor = (r: number, g: number, b: number, colorSpace: string): ColorPoint => {
  if (colorSpace === COLOR_SPACE.RGB) return [r, g, b];
  const lab = rgba2laba([r, g, b, 255]);
  return [lab[0], lab[1], lab[2]];
};

const toSrgbColor = (color: ColorPoint, colorSpace: string): ColorPoint => {
  if (colorSpace === COLOR_SPACE.RGB) {
    return [Math.round(color[0]), Math.round(color[1]), Math.round(color[2])];
  }
  const rgb = laba2rgba([color[0], color[1], color[2], 255]);
  return [rgb[0], rgb[1], rgb[2]];
};

// Both dispatchers use the same seeded k-means++ order and alpha
// weights. The full-resolution matching pass runs separately.
type ClusterOptions = Omit<Partial<typeof defaults>, "colorSpace"> & {
  colorSpace?: (typeof COLOR_SPACE)[keyof typeof COLOR_SPACE];
};
export const seedKMeans = (
  buf: Uint8ClampedArray | Uint8Array,
  W: number,
  H: number,
  options: ClusterOptions = defaults,
) => {
  const requestedK = Number.isFinite(options.k) ? Math.round(Number(options.k)) : defaults.k;
  const iterations = Number.isFinite(options.iterations)
    ? Math.max(1, Math.min(30, Math.round(Number(options.iterations))))
    : defaults.iterations;
  const sampleRate = Number.isFinite(options.sampleRate)
    ? Math.max(1, Math.min(20, Math.round(Number(options.sampleRate))))
    : defaults.sampleRate;
  const colorSpace =
    String(options.colorSpace) === COLOR_SPACE.RGB ? COLOR_SPACE.RGB : COLOR_SPACE.LAB;
  const seed = Number.isFinite(options.seed) ? Math.round(Number(options.seed)) : defaults.seed;
  const palette = options.palette ?? defaults.palette;
  // A coarse sample grid can land entirely on transparent pixels while visible
  // pixels exist between its taps. Look at every pixel in that degenerate case
  // instead of turning a non-empty image into a no-op.
  let found = pictureColors(buf, W, H, sampleRate);
  if (found.samples.length === 0) found = pictureColors(buf, W, H, 1);
  // Colors weigh as much as they are visible, so invisible RGB cannot steer the palette.
  const { colors, weights, samples, sampleAlphas } = found;
  if (samples.length === 0) return null;
  const places = new Float64Array(colors.length * 3);
  for (let i = 0; i < colors.length; i += 1) {
    const color = colors[i];
    places.set(toWorkingColor(color >>> 16, (color >>> 8) & 255, color & 255, colorSpace), i * 3);
  }
  const placeOf = (index: number): ColorPoint => [
    places[index * 3],
    places[index * 3 + 1],
    places[index * 3 + 2],
  ];

  // Deterministic, alpha-weighted k-means++ initialization. Stop when every
  // visible sample is already represented instead of adding duplicate dead
  // centroids to uniform or tiny inputs. `chances` holds how likely each color
  // is to be chosen next: its distance to the closest centroid so far.
  const random = mulberry32(seed);
  const chances = new Float64Array(colors.length).fill(1);
  const chooseColor = (): number => {
    let total = 0;
    for (let i = 0; i < samples.length; i += 1) {
      total += chances[samples[i]] * (sampleAlphas[i] / 255);
    }
    if (!(total > Number.EPSILON)) return -1;
    let target = random() * total;
    let last = -1;
    for (let i = 0; i < samples.length; i += 1) {
      const chance = chances[samples[i]] * (sampleAlphas[i] / 255);
      if (chance <= 0) continue;
      last = samples[i];
      target -= chance;
      if (target <= 0) return last;
    }
    return last;
  };
  const centroids: ColorPoint[] = [];
  const maximumClusters = Math.max(1, Math.min(32, requestedK, samples.length));
  while (centroids.length < maximumClusters) {
    const chosen = chooseColor();
    if (chosen < 0) break;
    const centroid = placeOf(chosen);
    const isFirst = centroids.length === 0;
    centroids.push(centroid);
    for (let i = 0; i < colors.length; i += 1) {
      const distance =
        (places[i * 3] - centroid[0]) ** 2 +
        (places[i * 3 + 1] - centroid[1]) ** 2 +
        (places[i * 3 + 2] - centroid[2]) ** 2;
      if (isFirst || distance < chances[i]) chances[i] = distance;
    }
  }

  return { centroids, places, weights, iterations, palette, colorSpace, samples };
};

export const sampleKMeans = (
  buf: Uint8ClampedArray | Uint8Array,
  W: number,
  H: number,
  options: ClusterOptions = defaults,
) => {
  const trial = trialOf(options);
  const start = trial ? performance.now() : 0;
  const seeded = seedKMeans(buf, W, H, options);
  if (!seeded) return null;
  if (trial && seeded.samples.length <= 262144) {
    trial.ms = performance.now() - start;
    trial.initial = seeded;
  }
  return refineKMeans(seeded);
};

export function refineKMeans(seeded: NonNullable<ReturnType<typeof seedKMeans>>) {
  const { places, weights, iterations, palette, colorSpace } = seeded;
  // Preserve the initial centers for the one same-frame comparison.
  const centroids = seeded.centroids.slice();
  // Lloyd's algorithm
  const count = centroids.length;
  const centers = Float64Array.from(centroids.flat());
  const sums = new Float64Array(count * 4);
  for (let iter = 0; iter < iterations; iter += 1) {
    sums.fill(0);
    for (let i = 0; i < weights.length; i += 1) {
      const x = places[i * 3];
      const y = places[i * 3 + 1];
      const z = places[i * 3 + 2];
      let best = 0;
      let least = Infinity;
      for (let c = 0; c < count; c += 1) {
        const dx = x - centers[c * 3];
        const dy = y - centers[c * 3 + 1];
        const dz = z - centers[c * 3 + 2];
        const distance = dx * dx + dy * dy + dz * dz;
        if (distance < least) {
          least = distance;
          best = c;
        }
      }
      const weight = weights[i];
      sums[best * 4] += x * weight;
      sums[best * 4 + 1] += y * weight;
      sums[best * 4 + 2] += z * weight;
      sums[best * 4 + 3] += weight;
    }
    let moved = false;
    for (let c = 0; c < count; c += 1) {
      const weight = sums[c * 4 + 3];
      if (weight <= 0) continue;
      const next: ColorPoint = [
        sums[c * 4] / weight,
        sums[c * 4 + 1] / weight,
        sums[c * 4 + 2] / weight,
      ];
      if (distSq(next, centroids[c]) > 1e-12) moved = true;
      centroids[c] = next;
      centers.set(next, c * 3);
    }
    if (!moved) break;
  }

  const shown = centroids.map((centroid) => {
    const [r, g, b] = toSrgbColor(centroid, colorSpace);
    return [...srgbPaletteGetColor(palette, [r, g, b, 255], palette.options)];
  });

  return { centroids, shown, colorSpace };
}

const kmeans = (input: any, options: Partial<typeof defaults> = defaults) => {
  const output = cloneCanvas(input, false);
  const inputCtx = input.getContext("2d");
  const outputCtx = output.getContext("2d");
  if (!inputCtx || !outputCtx) return input;

  const W = input.width;
  const H = input.height;
  if (W < 1 || H < 1) return output;
  const buf = inputCtx.getImageData(0, 0, W, H).data;

  const sampled = sampleKMeans(buf, W, H, options);
  if (!sampled) {
    outputCtx.putImageData(new ImageData(new Uint8ClampedArray(buf), W, H), 0, 0);
    return output;
  }
  const { centroids, shown, colorSpace } = sampled;
  const count = centroids.length;
  const matched =
    (options as { _webglAcceleration?: boolean })._webglAcceleration === false
      ? null
      : renderColorsGL(
          input,
          W,
          H,
          shown,
          colorSpace === COLOR_SPACE.RGB ? RGB_NEAREST : LAB_NEAREST,
          centroids,
        );
  if (matched) {
    logFilterBackend("K-means", "WebGL2", `k=${count}`);
    return matched;
  }

  // Pictures repeat most of their colors, so remember where the last ones went.
  const cacheBits = 16;
  const cachedColor = new Int32Array(1 << cacheBits).fill(-1);
  const cachedCluster = new Uint8Array(1 << cacheBits);
  const clusterOf = (r: number, g: number, b: number) => {
    const key = (r << 16) | (g << 8) | b;
    const slot = Math.imul(key, 0x9e3779b1) >>> (32 - cacheBits);
    if (cachedColor[slot] !== key) {
      cachedColor[slot] = key;
      cachedCluster[slot] = nearestCentroid(toWorkingColor(r, g, b, colorSpace), centroids);
    }
    return cachedCluster[slot];
  };
  const outBuf = new Uint8ClampedArray(buf.length);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = getBufferIndex(x, y, W);
      if (buf[i + 3] === 0) {
        fillBufferPixel(outBuf, i, buf[i], buf[i + 1], buf[i + 2], 0);
        continue;
      }
      const col = shown[clusterOf(buf[i], buf[i + 1], buf[i + 2])];
      fillBufferPixel(outBuf, i, col[0], col[1], col[2], buf[i + 3]);
    }
  }

  outputCtx.putImageData(new ImageData(outBuf, W, H), 0, 0);
  return output;
};

export default defineFilter({
  name: "K-means",
  func: kmeans,
  options: defaults,
  optionTypes,
  defaults,
  description: "Seeded alpha-aware k-means color clustering in perceptual Lab or legacy RGB space",
});
