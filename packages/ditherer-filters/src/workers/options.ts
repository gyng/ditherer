import type { FilterOptionValues } from "../filters/types";
import { deserializePalette, type SerializedPalette } from "../palettes/index";
import type { SerializedOptionMap } from "./types";

type SerializedPaletteOption = Partial<SerializedPalette> & {
  _serialized?: boolean;
} & SerializedOptionMap;

type WorkerFilterOptions = FilterOptionValues & {
  palette?: SerializedPaletteOption;
};

const isRecord = (value: unknown): value is SerializedOptionMap =>
  typeof value === "object" && value !== null;

export const getOptionObject = (value: unknown): SerializedOptionMap =>
  isRecord(value) ? value : {};

// Use the exact flags supplied by a worker caller. In particular, absent
// Invert channels must stay off when playback adds a preview or a bitmap.
export const deserializeOptions = (
  options: SerializedOptionMap | undefined,
): WorkerFilterOptions => {
  const opts: WorkerFilterOptions = isRecord(options) ? { ...options } : {};
  if (opts.palette && opts.palette._serialized) {
    opts.palette = deserializePalette(opts.palette);
  }
  return opts;
};
