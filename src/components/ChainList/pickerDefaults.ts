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

// Keep the registry defaults used for old links and presets. A copy of
// Glitch tried in the looks browser already carries the user's settings.
export function freshFilter(filter: FilterDefinition, video: boolean) {
  if (video && filter === filterIndex.Glitch)
    return { ...filter, options: { ...filter.options, ...VIDEO_GLITCH } };
  return filter.colorOperation && filter.optionTypes?.highPrecision
    ? { ...filter, options: { ...filter.options, highPrecision: true } }
    : filter;
}
