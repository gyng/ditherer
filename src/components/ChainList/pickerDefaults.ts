import { filterIndex, type FilterDefinition } from "@gyng/ditherer-filters";

// Compressed data changes across video frames even with a fixed seed.
// BMP keeps the damage local while the subject moves.
export const VIDEO_GLITCH = {
  format: "IMAGE_BMP",
  errors: 12,
  errSubstitute: false,
  errShift: true,
  newDamage: "rate",
  rate: 4,
};

/** Balls and cubes that a newly picked diorama has. Looks saved before there were any keep none. */
const DIORAMA_OBJECTS = { objects: 6 };

/**
 * What a newly picked halftone looks like: real inks and dots for the print, lines that follow the
 * edges, and dots of light that meet. Looks saved before keep what they were.
 */
const HALFTONES = new Map<string, Record<string, unknown>>([
  ["CMYK Halftone", { dotShape: "EUCLIDEAN", inks: "PROCESS", gain: 0.1, black: 0.6 }],
  ["Halftone Line", { sharp: true }],
  ["Halftone", { sizeMultiplier: 1.3 }],
]);

/** The same by the name in the lists, for the looks browser. */
export const pickedOptions = (
  entries: Iterable<{ displayName: string; filter: FilterDefinition }>,
): Record<string, Record<string, unknown>> =>
  Object.fromEntries(
    [...entries].flatMap(({ displayName, filter }) => {
      const own =
        filter.name === "Path-Traced Diorama" ? DIORAMA_OBJECTS : HALFTONES.get(filter.name);
      return own && filter === filterIndex[filter.name] ? [[displayName, own]] : [];
    }),
  );

// Keep the registry defaults used for old links and presets. A copy of
// Glitch tried in the looks browser already carries the user's settings.
export function freshFilter(filter: FilterDefinition, video: boolean) {
  if (video && filter === filterIndex.Glitch)
    return { ...filter, options: { ...filter.options, ...VIDEO_GLITCH } };
  if (filter === filterIndex["Path-Traced Diorama"])
    return { ...filter, options: { ...filter.options, ...DIORAMA_OBJECTS } };
  const halftone = HALFTONES.get(filter.name);
  if (halftone && filter === filterIndex[filter.name])
    return { ...filter, options: { ...filter.options, ...halftone } };
  return filter.colorOperation && filter.optionTypes?.highPrecision
    ? { ...filter, options: { ...filter.options, highPrecision: true } }
    : filter;
}
