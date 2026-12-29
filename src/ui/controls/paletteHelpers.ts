import { gpuHistogram } from "@gyng/ditherer-filters/client";
import { webGPUAcceleration } from "../editorSettings";
import { writePreference } from "utils/preferences";
import type { ControlSetter } from "./types";
import { ARCHIVED_THEMES, rgba2laba, THEMES, laba2rgba } from "@gyng/ditherer-filters";

export const ORDER = "ORDER";
export const GRADIENT = "GRADIENT";
export const DISTINCT = "DISTINCT";
export const TOP = "TOP";
export const RGB_ADAPT_MID = "RGB_ADAPT_MID";
export const RGB_ADAPT_AVERAGE = "RGB_ADAPT_AVERAGE";
export const RGB_ADAPT_FIRST = "RGB_ADAPT_FIRST";
export const LAB_ADAPT_MID = "LAB_ADAPT_MID";
export const LAB_ADAPT_AVERAGE = "LAB_ADAPT_AVERAGE";
export const LAB_ADAPT_FIRST = "LAB_ADAPT_FIRST";
export type ExtractMode =
  | typeof ORDER
  | typeof GRADIENT
  | typeof DISTINCT
  | typeof TOP
  | typeof RGB_ADAPT_MID
  | typeof RGB_ADAPT_AVERAGE
  | typeof RGB_ADAPT_FIRST
  | typeof LAB_ADAPT_MID
  | typeof LAB_ADAPT_AVERAGE
  | typeof LAB_ADAPT_FIRST;
type AdaptModeEntry = { colorMode: string; adaptMode: string };

export const modeMap: Record<Exclude<ExtractMode, typeof TOP | typeof ORDER>, AdaptModeEntry> = {
  [GRADIENT]: { colorMode: "LAB", adaptMode: GRADIENT },
  [DISTINCT]: { colorMode: "LAB", adaptMode: "DISTINCT" },
  [RGB_ADAPT_MID]: { colorMode: "RGB", adaptMode: "MID" },
  [RGB_ADAPT_AVERAGE]: { colorMode: "RGB", adaptMode: "AVERAGE" },
  [RGB_ADAPT_FIRST]: { colorMode: "RGB", adaptMode: "FIRST" },
  [LAB_ADAPT_MID]: { colorMode: "LAB", adaptMode: "MID" },
  [LAB_ADAPT_AVERAGE]: { colorMode: "LAB", adaptMode: "AVERAGE" },
  [LAB_ADAPT_FIRST]: { colorMode: "LAB", adaptMode: "FIRST" },
};

export const EXTRACT_ALGORITHMS: { name: string; value: ExtractMode }[] = [
  { name: "Distinct colors", value: DISTINCT },
  { name: "Gradient coverage", value: GRADIENT },
  { name: "Image order", value: ORDER },
  { name: "LAB Median cut (average)", value: LAB_ADAPT_AVERAGE },
  { name: "LAB Median cut (median)", value: LAB_ADAPT_MID },
  { name: "RGB Median cut (average)", value: RGB_ADAPT_AVERAGE },
  { name: "RGB Median cut (median)", value: RGB_ADAPT_MID },
  { name: "Top N by frequency", value: TOP },
];

export type PaletteColor = number[];

/** Changing colors leaves the distance algorithm alone. Only an explicit
 * archive choice keeps the archive label when multiple themes share colors. */
export function applyPaletteColors(
  set: ControlSetter,
  previousArchive: unknown,
  colors: PaletteColor[],
  key?: string,
) {
  const archived = key && ARCHIVED_THEMES[key] ? key : undefined;
  if (previousArchive !== archived) set("archivedTheme", archived);
  set("colors", colors);
}

type Ink = { rgba: number[]; point: number[]; weight: number };
const unpack = (key: number) => [key >>> 24, (key >>> 16) & 255, (key >>> 8) & 255, key & 255];

// For high-color photos count exact frequencies in a packed buffer, without
// allocating an object for every different pixel.
function frequent(data: Uint8ClampedArray, count: number) {
  const keys = new Uint32Array(data.length / 4);
  let n = 0;
  for (let i = 0; i < data.length; i += 4)
    if (data[i + 3])
      keys[n++] = (data[i] << 24) | (data[i + 1] << 16) | (data[i + 2] << 8) | data[i + 3];
  keys.subarray(0, n).sort();
  const top: { key: number; weight: number }[] = [];
  for (let i = 0, j = 0; i < n; i = j) {
    j = i + 1;
    while (j < n && keys[j] === keys[i]) j++;
    const weight = j - i;
    if (top.length === count && weight <= top[count - 1].weight) continue;
    let index = top.length;
    while (index && top[index - 1].weight < weight) index--;
    top.splice(index, 0, { key: keys[i], weight });
    if (top.length > count) top.pop();
  }
  return top.map(({ key }) => unpack(key));
}

// Farthest-point selection in Lab, weighted toward visible, frequent colors.
// Keep the nearest distance so each new swatch takes just one pass.
function distinct(inks: Ink[], count: number) {
  const output: number[][] = [];
  const nearest = new Float64Array(inks.length).fill(Infinity);
  let next = inks[0];
  for (const ink of inks) if (ink.weight * ink.rgba[3] > next.weight * next.rgba[3]) next = ink;
  while (output.length < count) {
    output.push(next.rgba);
    const p = next.point;
    let best = -1;
    for (let i = 0; i < inks.length; i++) {
      const { point: q, weight, rgba } = inks[i];
      const distance =
        (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2 + ((p[3] - q[3]) / 5) ** 2;
      nearest[i] = Math.min(nearest[i], distance);
      const score = nearest[i] * Math.sqrt(weight * rgba[3]);
      if (score > best) {
        best = score;
        next = inks[i];
      }
    }
    if (best <= 0) break;
  }
  return output;
}

function bucket(inks: Ink[]) {
  let axis = 0,
    span = -1,
    total = 0;
  for (const ink of inks) total += ink.weight;
  for (let k = 0; k < 4; k++) {
    let lo = Infinity,
      hi = -Infinity;
    for (const ink of inks) {
      lo = Math.min(lo, ink.point[k]);
      hi = Math.max(hi, ink.point[k]);
    }
    if (hi - lo > span) {
      span = hi - lo;
      axis = k;
    }
    // Use opacity only to separate otherwise identical colors.
    if (k === 2 && span > 0) break;
  }
  inks.sort((a, b) => a.point[axis] - b.point[axis]);
  let middle = 0,
    sum = 0;
  while (middle < inks.length - 1 && (sum += inks[middle].weight) < total / 2) middle++;
  return { inks, total, middle, priority: inks.length > 1 ? span * Math.sqrt(total) : 0 };
}

function adaptive(data: Uint8ClampedArray, count: number, mode: AdaptModeEntry) {
  const lab = mode.colorMode === "LAB";
  const histogram = new Map<number, { color: number; weight: number }>();
  // Keep exact swatches for artwork. Bound the number of Lab conversions
  // on photos with five bits per channel and one bit of opacity.
  for (const mask of [-1, 0xf8f8f880]) {
    histogram.clear();
    for (let i = 0; i < data.length; i += 4) {
      if (!data[i + 3]) continue;
      const color = (data[i] << 24) | (data[i + 1] << 16) | (data[i + 2] << 8) | data[i + 3];
      const key = color & mask;
      const bin = histogram.get(key);
      if (bin) bin.weight++;
      else histogram.set(key, { color, weight: 1 });
      if (histogram.size > 65536) break;
    }
    if (histogram.size <= 65536) break;
  }
  if (!histogram.size) return [];
  const inks: Ink[] = [];
  for (const { color, weight } of histogram.values()) {
    const rgba = unpack(color);
    inks.push({ rgba, weight, point: lab ? rgba2laba(rgba) : rgba });
  }
  if (inks.length <= count) return inks.map((i) => i.rgba);
  if (mode.adaptMode === GRADIENT) {
    // Equal influence for every distinct tone, independent of flat-region size.
    // Start in the shadows then fill the widest remaining Lab gaps.
    inks.sort((a, b) => a.point[0] - b.point[0]);
    for (const ink of inks) ink.weight = 1;
    return distinct(inks, count);
  }
  if (mode.adaptMode === DISTINCT) return distinct(inks, count);
  const groups = [bucket(inks)];
  while (groups.length < count) {
    let best = 0;
    for (let i = 1; i < groups.length; i++)
      if (groups[i].priority > groups[best].priority) best = i;
    const group = groups[best];
    if (!group.priority) break;
    const split = Math.min(group.inks.length - 1, group.middle + 1);
    groups[best] = bucket(group.inks.slice(0, split));
    groups.push(bucket(group.inks.slice(split)));
  }
  return groups.map(({ inks, total, middle }) => {
    if (inks.length === 1 || mode.adaptMode !== "AVERAGE")
      return inks[mode.adaptMode === "FIRST" ? 0 : middle].rgba;
    const mean = [0, 0, 0, 0];
    for (const ink of inks) for (let i = 0; i < 4; i++) mean[i] += ink.point[i] * ink.weight;
    for (let i = 0; i < 4; i++) mean[i] /= total;
    return (lab ? laba2rgba(mean) : mean).map(Math.round);
  });
}

export const extractPalette = (
  canvas: HTMLCanvasElement | null | undefined,
  mode: ExtractMode,
  count: number,
): PaletteColor[] | null => {
  if (!canvas?.width || !canvas.height || !Number.isInteger(count) || count < 1 || count > 256)
    return null;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  if (mode === ORDER) {
    const seen = new Set<number>();
    for (let i = 0; i < data.length && seen.size < count; i += 4) {
      if (data[i + 3])
        seen.add((data[i] << 24) | (data[i + 1] << 16) | (data[i + 2] << 8) | data[i + 3]);
    }
    return seen.size ? Array.from(seen, unpack) : null;
  }
  const colors = mode === TOP ? frequent(data, count) : adaptive(data, count, modeMap[mode]);
  return colors.length ? colors : null;
};

/** Snapshot the pixels once. If the GPU cannot hold the distribution, sort
 * that same frame even when a video has advanced in the meantime. */
export function extractFromImage(
  canvas: HTMLCanvasElement | null | undefined,
  mode: ExtractMode,
  count: number,
) {
  if (
    !canvas ||
    mode !== TOP ||
    canvas.width * canvas.height < 262144 ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > 256 ||
    !webGPUAcceleration.read() ||
    typeof navigator === "undefined" ||
    !navigator.gpu
  )
    return extractPalette(canvas, mode, count);
  const data = canvas.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data;
  if (!data) return null;
  return gpuHistogram(data).then((histogram) => {
    const colors = histogram
      ? histogram.slice(0, count).map(([key]) => unpack(key))
      : frequent(data, count);
    return colors.length ? colors : null;
  });
}

export const PALETTE_FAVORITES_KEY = "ditherer-palette-favorites";
export const PALETTE_RECENTS_KEY = "ditherer-palette-recents";

export const readPaletteNames = (key: string): string[] => {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "[]") as unknown;
    return Array.isArray(value)
      ? value.filter((name): name is string => typeof name === "string")
      : [];
  } catch {
    return [];
  }
};

export const rememberRecentPalette = (recents: string[], name: string): string[] => {
  const next = [name, ...recents.filter((entry) => entry !== name)].slice(0, 8);
  writePreference(PALETTE_RECENTS_KEY, JSON.stringify(next));
  return next;
};

export const toggleFavoritePalette = (favorites: string[], name: string): string[] => {
  const next = favorites.includes(name)
    ? favorites.filter((entry) => entry !== name)
    : [...favorites, name];
  writePreference(PALETTE_FAVORITES_KEY, JSON.stringify(next));
  return next;
};

/** Prefix that marks a user-saved palette among THEMES. */
export const SAVED_PALETTE_PREFIX = "🎨 ";

/** The key a saved palette gets, or null when the name is empty or taken. */
export const savedPaletteKey = (name: string): string | null => {
  const key = `${SAVED_PALETTE_PREFIX}${name}`;
  return !name || THEMES[key] ? null : key;
};

export const downloadPalette = (colors: PaletteColor[]) => {
  const blob = new Blob([JSON.stringify(colors)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "palette.json";
  a.click();
  URL.revokeObjectURL(url);
};
