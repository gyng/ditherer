import type { FilterOptionDefinitions, FilterOptionValues } from "@gyng/ditherer-filters";

/** The options that `visibleWhen` allows, given the current values. */
export const visibleOptionEntries = (
  optionTypes: FilterOptionDefinitions,
  options: FilterOptionValues,
  animating = false,
) =>
  Object.entries(optionTypes).filter(
    ([, option]) =>
      typeof option.visibleWhen !== "function" ||
      option.visibleWhen(options) ||
      // What was switched on can be switched off again.
      (animating && "toggle" in option && Boolean(option.toggle)),
  );

export const valuesMatch = (currentValue: unknown, defaultValue: unknown) => {
  if (Object.is(currentValue, defaultValue)) return true;
  if (Array.isArray(currentValue) && Array.isArray(defaultValue)) {
    return (
      currentValue.length === defaultValue.length &&
      currentValue.every((value, index) => Object.is(value, defaultValue[index]))
    );
  }
  return false;
};

/** The number a typed value commits to, or null when it is not a number. */
export const parseRangeEntry = (rawValue: string, min: number, max: number) => {
  const parsed = Number(rawValue);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : null;
};

// COLOR type is always [r, g, b] arrays
export const rgbToHex = (rgb: number[]): string =>
  `#${((1 << 24) + (rgb[0] << 16) + (rgb[1] << 8) + rgb[2]).toString(16).slice(1)}`;

export const hexToRgb = (hex: string): number[] => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
];

/** Small maps are repeated until they fill this many cells, so that they read as a pattern. */
const PATTERN_CELLS = 8;

export const drawThresholdPattern = (canvas: HTMLCanvasElement, data: number[][]) => {
  const rows = data.length;
  const columns = data[0]?.length ?? 0;
  if (!rows || !columns) return;

  const height = Math.max(rows, PATTERN_CELLS);
  const width = Math.max(columns, PATTERN_CELLS);
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const image = ctx.createImageData(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const v = Math.max(0, Math.min(255, Math.round((data[y % rows][x % columns] ?? 0) * 255)));
      image.data[i] = v;
      image.data[i + 1] = v;
      image.data[i + 2] = v;
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
};
