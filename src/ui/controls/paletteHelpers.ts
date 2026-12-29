import { writePreference } from "utils/preferences";
import type { ControlSetter } from "./types";
import { ARCHIVED_THEMES, medianCutPalette, THEMES, uniqueColors } from "@gyng/ditherer-filters";

export const TOP = "TOP";
export const RGB_ADAPT_MID = "RGB_ADAPT_MID";
export const RGB_ADAPT_AVERAGE = "RGB_ADAPT_AVERAGE";
export const RGB_ADAPT_FIRST = "RGB_ADAPT_FIRST";
export const LAB_ADAPT_MID = "LAB_ADAPT_MID";
export const LAB_ADAPT_AVERAGE = "LAB_ADAPT_AVERAGE";
export const LAB_ADAPT_FIRST = "LAB_ADAPT_FIRST";
export type ExtractMode =
  | typeof TOP
  | typeof RGB_ADAPT_MID
  | typeof RGB_ADAPT_AVERAGE
  | typeof RGB_ADAPT_FIRST
  | typeof LAB_ADAPT_MID
  | typeof LAB_ADAPT_AVERAGE
  | typeof LAB_ADAPT_FIRST;
type AdaptModeEntry = { colorMode: string; adaptMode: string };

export const modeMap: Record<Exclude<ExtractMode, typeof TOP>, AdaptModeEntry> = {
  [RGB_ADAPT_MID]: { colorMode: "RGB", adaptMode: "MID" },
  [RGB_ADAPT_AVERAGE]: { colorMode: "RGB", adaptMode: "AVERAGE" },
  [RGB_ADAPT_FIRST]: { colorMode: "RGB", adaptMode: "FIRST" },
  [LAB_ADAPT_MID]: { colorMode: "LAB", adaptMode: "MID" },
  [LAB_ADAPT_AVERAGE]: { colorMode: "LAB", adaptMode: "AVERAGE" },
  [LAB_ADAPT_FIRST]: { colorMode: "LAB", adaptMode: "FIRST" },
};

export const EXTRACT_ALGORITHMS: { name: string; value: ExtractMode }[] = [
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

// Convert a desired color count to median cut recursion depth (rounds up to nearest power of 2)
const colorCountToDepth = (n: number): number => Math.max(1, Math.ceil(Math.log2(n)));

/** Colors picked from the canvas, or null when there is nothing to read or the count is invalid. */
export const extractPalette = (
  canvas: HTMLCanvasElement | null | undefined,
  mode: ExtractMode,
  count: number,
): PaletteColor[] | null => {
  const ctx = canvas && canvas.getContext("2d");
  if (!ctx || !(count > 0)) return null;
  const imageData = ctx.getImageData(0, 0, canvas.width || 0, canvas.height || 0).data;
  if (mode === TOP) return uniqueColors(imageData, count) as PaletteColor[];
  const { adaptMode, colorMode } = modeMap[mode];
  return medianCutPalette(
    imageData,
    colorCountToDepth(count),
    true,
    adaptMode,
    colorMode,
  ) as PaletteColor[];
};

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
