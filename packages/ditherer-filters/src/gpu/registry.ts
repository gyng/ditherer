import { cameraEffects } from "./camera";
import { videoGlitch } from "./videoGlitch";
import { videoEffects } from "./video";
import { diffusionKernels } from "./diffusion";
import { ditherEffects } from "./dither";
import { colorEffects } from "./colorEffects";
import { displayEffects } from "./displayEffects";
import { spectralEffects } from "./spectrum";
import { fixedEffects } from "./fixedEffects";
import { warpEffects } from "./warpEffects";
import { neighborhoodEffects } from "./neighborhoodEffects";
import { filterIndex } from "../filters/index";
import { crtUsesHistory, DEGAUSS_DURATION } from "../filters/rgbstripe";
import type { WorkerFilterRequest, WorkerChainEntry } from "../workers/types";
import { paletteIsIdentity } from "../palettes/backend";

// A pulse temporarily changes the CRT shader without changing its options.
// Bypass the timing cache for those frames, including bitmap transfers.
export function activeDegauss(req: WorkerFilterRequest) {
  const age = req.frameIndex - req.degaussFrame;
  return age >= 0 && age < DEGAUSS_DURATION && req.chain.some((e) => e.filterName === "rgbStripe");
}

export const sourcePalettes = new Set([
  "K-means",
  "Median Cut",
  "Octree Quantize",
  "Cluster Quantize",
  "Palette Optimizer",
]);

// These effects match the completed RGBA8 result to an output palette.
// Other effects use their palette inside the algorithm (e.g. halftone),
// or before sampling. Never move those matches across the effect.
export const outputLevels = new Set([
  "Anime Color Grade",
  "Anime Ink Lines",
  "Anime Sky",
  "Anime Tone Bands",
  "Anisotropic diffusion",
  "Bilateral Blur",
  "Bit crush",
  "Blend",
  "CLAHE",
  "CMYK Halftone",
  "Channel separation",
  "Chromatic Posterize",
  "Color Halftone Separate",
  "Contour Lines",
  "Cyanotype",
  "Daguerreotype",
  "Data Bend",
  "Delaunay",
  "Dilate / Erode",
  "Displacement Map XY",
  "Dot Matrix",
  "Duotone",
  "Edge Trace",
  "FFT Angular Wedge",
  "FFT Bandpass",
  "FFT Deconvolve",
  "FFT Dephase",
  "FFT Homomorphic",
  "FFT Magnitude Plot",
  "FFT Phase Only",
  "FFT Phase Scramble",
  "FFT Radial Notch",
  "FFT Spectral Gate",
  "Facet",
  "Flip",
  "Gaussian Blur",
  "Gradient Map",
  "Halation",
  "Hex Pixelate",
  "Infrared",
  "Jitter",
  "Kuwahara",
  "LUT",
  "Lenticular",
  "Light Leak",
  "Matrix Rain",
  "Median Filter",
  "Metadata Mismatch Decode",
  "Mezzotint",
  "Mosaic Tile",
  "Newspaper",
  "Night vision",
  "Oil Painting",
  "Orton",
  "Paper Texture",
  "Polaroid",
  "Posterize Edges",
  "Scanline Warp",
  "Screen Print",
  "Sepia",
  "Smooth Posterize",
  "Solarize",
  "Stamp",
  "Stipple",
  "Swirl",
  "Teletext",
  "Thermal camera",
  "Toon",
  "Triangle Pixelate",
  "Voronoi",
  "Woodcut",
  "Zigzag",
]);
// Some GL shaders quantize levels before rounding to bytes. Their custom
// swatches still use the shared RGBA8 matcher after the draw.
export const outputPalettes = new Set([
  ...outputLevels,
  "Spectrogram",
  "Frequency Filter",
  "Channel Mixer",
  "Chromatic aberration",
  "Color Threshold",
  "Color balance",
  "Color shift",
  "Contour Map",
  "Crosshatch",
  "Curves",
  "Dodge / Burn",
  "Edge Glow",
  "Emboss",
  "Engraving",
  "FFT Butterfly Plot",
  "FFT Cepstrum",
  "FFT Component Plot",
  "FFT Log-Polar",
  "FFT Phase Plot",
  "FFT Polar Heatmap",
  "FFT Radial Profile",
  "Film Grain",
  "Flow Crosshatch",
  "Histogram equalization",
  "LCD Display",
  "Levels",
  "Mirror",
  "Motion Blur",
  "Photocopier",
  "Posterize",
  "Projection film",
  "Radial Blur",
  "Relief Map",
  "Scan Line Shift",
  "Sharpen",
  "Stretch",
  "Vignette",
  "Wallpaper Tiling",
  "rgbStripe",
]);
export function matchesPalette(e: WorkerChainEntry) {
  return !paletteIsIdentity(e.options?.palette as Parameters<typeof paletteIsIdentity>[0]);
}

export const effects = new Map(
  Object.entries({
    ...videoGlitch,
    ...cameraEffects,
    ...spectralEffects,
    ...fixedEffects,
    ...colorEffects,
    ...displayEffects,
    ...warpEffects,
    ...neighborhoodEffects,
  }),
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
  "Oscilloscope",
  "Neoplastic Grid",
  "City Map",
  "Retro Pattern",
  "Survey Map",
  "Fine Print",
  "Event Camera",
  "Storage Tube",
  "Rolling Shutter",
  "Stipple",
  "Wavelet Codec",
  "Amiga HAM6",
  "ZX Spectrum",
  "Teletext",
  ...Object.keys(ditherEffects),
  ...diffusionKernels.keys(),
  "Riemersma",
  "Stable Dither",
  "ABA Rebound",
  "Datamosh",
  "Bitplane Dropout",
  "Anime Ink Lines",
  "Binarize",
  "CLAHE",
  "Histogram equalization",
  "Isometric Extrude",
  "Line Integral Convolution",
  "Layered Paper",
  "Newspaper",
  "Matrix Rain",
  "Palette Index Drift",
  "Delaunay",
  "Voronoi",
  "Screen Print",
  "Gameboy Camera",
  "Nokia LCD",
  "CMYK Halftone",
  "Chromatic Posterize",
  "Chroma key",
  "Color Halftone Separate",
  "Color Threshold",
  "Contour Lines",
  "Contour Map",
  "Edge Glow",
  "Camera Monitor",
  "Edge Trace",
  "E-ink",
  "Halftone",
  "Halftone Line",
  "Kuwahara",
  "Line Art",
  ...sourcePalettes,
  "N-Candidate",
  "Oil Painting",
  "Ordered",
  "Posterize",
  "Pixel Drift",
  "Pixel Scatter",
  "ASCII",
  "Pixel Art Upscale",
  "Pixelsort",
  "Glitch",
  "Time-warp Displacement",
  "Time Mosaic",
  "Chronophotography",
  "Falling Sand",
  "Cellular Automata",
  "Reaction-Diffusion",
  "Stable Fluids",
  "Stripe (Horizontal)",
  "Stripe (Vertical)",
  "Palette Mapper",
  "Deep fry",
  "Fax Machine",
  "Risograph",
  "Risograph (multi-layer)",
  "Pop Art",
  "Poster Hold",
  "Posterize Dither",
  "Posterize Edges",
  "Quantize",
  "Solarize",
  "SDF Stylize",
  "SDF Boolean Sculpt",
  "SDF Flow Warp",
  "SDF Medial Axis",
  "SDF Melt",
  "Stamp",
  "Toon",
]);
export const spatial = new Set([
  ...sourcePalettes,
  "N-Candidate",
  "Ordered",
  "Quantize",
  "Halftone",
  "Pixelate",
  "ASCII",
  "Pixel Art Upscale",
  "Pixelsort",
  "Glitch",
  "Delaunay",
  "Voronoi",
  "Vignette",
  "Gaussian Blur",
  "Sharpen",
  "Bloom",
  "CLAHE",
  "Histogram equalization",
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
export const temporal = (name: string, options?: WorkerChainEntry["options"]) =>
  (name === "rgbStripe" && crtUsesHistory(options ?? {})) ||
  videoEffects.has(name) ||
  // A synthetic scene would replace the pane layout kept between frames.
  name === "Stained Glass" ||
  name === "Infinite Call Windows" ||
  name === "Falling Sand" ||
  name === "Matrix Rain" ||
  name === "Palette Index Drift" ||
  name === "PXL-2000" ||
  name === "Apollo Slow-Scan TV" ||
  name === "Delay" ||
  name === "Long Exposure" ||
  name === "Motion Brush" ||
  name === "Path-Traced Diorama" ||
  name === "JPEG Artifact" ||
  name === "CRT Degauss" ||
  name === "Motion Vectors" ||
  name === "Vector Display" ||
  name === "Flip-Dot Display" ||
  name === "Oscilloscope" ||
  name === "Optical Flow Trails" ||
  name === "Temporal Edge" ||
  name === "Temporal AA";

export const isVectorscope = (name: string) =>
  name === "Vectorscope" || name === "Black Glass Vectorscope";
export const supported = new Set([
  "Mavica FD7",
  "Vectorscope",
  "Black Glass Vectorscope",
  ...Object.keys(filterIndex).filter((name) => filterIndex[name].colorOperation || temporal(name)),
  ...spatial,
  ...effects.keys(),
  ...Object.keys(ditherEffects),
  ...diffusionKernels.keys(),
  "Riemersma",
]);
