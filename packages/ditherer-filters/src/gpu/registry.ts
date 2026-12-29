import { colorEffects } from "./colorEffects";
import { displayEffects } from "./displayEffects";
import { warpEffects } from "./warpEffects";
import { neighborhoodEffects } from "./neighborhoodEffects";
import { filterIndex } from "../filters/index";

export const effects = new Map(
  Object.entries({ ...colorEffects, ...displayEffects, ...warpEffects, ...neighborhoodEffects }),
);
// A second resampling can amplify a subpixel tie in the first pass.
export const resampling = new Set([
  ...Object.keys(warpEffects),
  "Mirror",
  "Rotate",
  "Chromatic aberration",
  "Channel separation",
]);
// A one-level input change may select a different ink, edge, region
// or histogram bin. Require exact upstream samples during calibration.
export const hardDecisions = new Set([
  "Binarize",
  "CLAHE",
  "Chromatic Posterize",
  "Color Halftone Separate",
  "Color Threshold",
  "Contour Lines",
  "Edge Glow",
  "Edge Trace",
  "Halftone",
  "Halftone Line",
  "Kuwahara",
  "Oil Painting",
  "Ordered",
  "Posterize",
  "Posterize Dither",
  "Posterize Edges",
  "Quantize",
  "Solarize",
  "Stamp",
  "Toon",
]);
export const spatial = new Set([
  "Ordered",
  "Quantize",
  "Halftone",
  "Pixelate",
  "Vignette",
  "Gaussian Blur",
  "Sharpen",
  "Bloom",
  "CLAHE",
  "Flip",
  "Mirror",
  "Channel Mixer",
  "Duotone",
  "Solarize",
  "Gradient Map",
  "Convolve",
  "Emboss",
  "Median Filter",
  "Chromatic aberration",
  "Channel separation",
  "Rotate",
]);
export const temporal = (name: string) =>
  name === "Long Exposure" || name === "Temporal Edge" || name === "Temporal AA";

export const supported = new Set([
  ...Object.keys(filterIndex).filter((name) => filterIndex[name].colorOperation || temporal(name)),
  ...spatial,
  ...effects.keys(),
]);
