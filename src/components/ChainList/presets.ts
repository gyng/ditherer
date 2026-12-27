import { THEMES, nearest, user } from "@gyng/ditherer-filters";
import type { FilterBranch, FilterMix } from "@gyng/ditherer-filters";

export interface PresetFilterEntry {
  name: string;
  options?: Record<string, unknown>;
  mix?: FilterMix | undefined;
  /** The same for each filter of a branch. */
  branch?: FilterBranch | undefined;
}

export interface ChainPreset {
  name: string;
  desc: string;
  filters: PresetFilterEntry[];
  category: string;
}

const f = (name: string, options?: Record<string, unknown>): PresetFilterEntry =>
  options ? { name, options } : { name };

/** Filters on a branch, which is laid over the chain before them. */
const branch = (
  about: Omit<FilterBranch, "id"> & { id?: string },
  ...filters: PresetFilterEntry[]
): PresetFilterEntry[] => filters.map((step) => ({ ...step, branch: { id: "branch", ...about } }));

/** A palette of these colors, matched the way the eye does. */
const inColors = (colors: number[][]) => ({
  ...user,
  options: { ...user.options, colors, colorDistanceAlgorithm: "OKLAB" },
});

const BLACK_AND_WHITE = { ...nearest, options: { levels: 2 } };

const stableValue = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(stableValue);
  }

  if (value && typeof value === "object") {
    return Object.keys(value as Record<string, unknown>)
      .sort()
      .reduce<Record<string, unknown>>((acc, key) => {
        acc[key] = stableValue((value as Record<string, unknown>)[key]);
        return acc;
      }, {});
  }

  return value;
};

export const stableStringify = (value: unknown) => JSON.stringify(stableValue(value));

type DefaultsResolver = (name: string) => Record<string, unknown>;

const canonicalizeOptions = (
  name: string,
  options?: Record<string, unknown>,
  resolveDefaults?: DefaultsResolver,
) => {
  const defaults = resolveDefaults ? resolveDefaults(name) : {};
  const merged = {
    ...defaults,
    ...(options || {}),
  };

  const overrides = Object.keys(merged)
    .sort()
    .reduce<Record<string, unknown>>((acc, key) => {
      if (key.startsWith("_")) return acc;
      if (stableStringify(merged[key]) === stableStringify(defaults[key])) return acc;
      acc[key] = stableValue(merged[key]);
      return acc;
    }, {});

  return Object.keys(overrides).length > 0 ? overrides : null;
};

/** A branch without its id, which is another one each time. */
const branchKey = (all: readonly { branch?: FilterBranch | undefined }[], branch?: FilterBranch) =>
  branch
    ? {
        branch: {
          from: branch.from,
          beside: branch.beside,
          blend: branch.blend,
          mix: branch.mix,
          at: all.findIndex((one) => one.branch?.id === branch.id),
        },
      }
    : {};

export const getPresetSignature = (
  filters: PresetFilterEntry[],
  resolveDefaults?: DefaultsResolver,
) =>
  JSON.stringify(
    filters.map((entry) => ({
      name: entry.name,
      options: canonicalizeOptions(entry.name, entry.options, resolveDefaults),
      ...(entry.mix ? { mix: entry.mix } : {}),
      ...branchKey(filters, entry.branch),
    })),
  );

export const getChainSignature = (
  chain: Array<{
    displayName: string;
    filter: { options?: Record<string, unknown>; defaults?: Record<string, unknown> };
    mix?: unknown;
    keys?: unknown;
    branch?: FilterBranch;
  }>,
  resolveDefaults?: DefaultsResolver,
) =>
  JSON.stringify(
    chain.map((entry) => ({
      name: entry.displayName,
      options: canonicalizeOptions(
        entry.displayName,
        entry.filter.options || entry.filter.defaults,
        resolveDefaults,
      ),
      ...(entry.mix ? { mix: entry.mix } : {}),
      ...(entry.keys ? { keys: entry.keys } : {}),
      ...branchKey(chain, entry.branch),
    })),
  );

export const findDuplicatePresetGroups = (
  presets: ChainPreset[],
  resolveDefaults?: DefaultsResolver,
) => {
  const bySignature = new Map<string, string[]>();

  for (const preset of presets) {
    const signature = getPresetSignature(preset.filters, resolveDefaults);
    const existing = bySignature.get(signature);
    if (existing) {
      existing.push(preset.name);
    } else {
      bySignature.set(signature, [preset.name]);
    }
  }

  return [...bySignature.values()].filter((names) => names.length > 1);
};

// Chain presets: grouped by what one looks for, the most striking first
export const CHAIN_PRESETS: ChainPreset[] = [
  {
    name: "Amber Terminal",
    desc: "Monochrome amber phosphor dithering with CRT glow",
    filters: [
      f("Ordered", { thresholdMap: "BAYER_8X8", palette: inColors(THEMES.PHOSPHOR_AMBER) }),
      f("Scanline"),
      f("Bloom"),
    ],
    category: "Pixels & Dither",
  },
  {
    name: "Gameboy Screen",
    desc: "4-shade green LCD with visible scan lines and edge darkening",
    filters: [
      f("Ordered", { thresholdMap: "BAYER_8X8", palette: inColors(THEMES.GAMEBOY) }),
      f("Scanline"),
      f("Vignette"),
    ],
    category: "Pixels & Dither",
  },
  {
    name: "Steady Handheld",
    desc: "Four greens whose dots move along with the video",
    filters: [
      f("Stable Dither", { pattern: "BAYER_4X4", scale: 2, palette: inColors(THEMES.GAMEBOY) }),
    ],
    category: "Pixels & Dither",
  },
  {
    name: "Greenboy",
    desc: "Muted greens of an aged handheld screen",
    filters: [
      f("Ordered", { thresholdMap: "BAYER_8X8", palette: inColors(THEMES.FALLWELL_GREENBOY) }),
    ],
    category: "Pixels & Dither",
  },
  {
    name: "Rose Handheld",
    desc: "Plum, sea blue and lime on a tiny screen",
    filters: [
      f("Pixelate", { scale: 0.33 }),
      f("Ordered", { thresholdMap: "BAYER_4X4", palette: inColors(THEMES.KIROKAZE_GAMEBOY) }),
    ],
    category: "Pixels & Dither",
  },
  {
    name: "PICO-8 Demake",
    desc: "Chunky pixels in the 16 colors of the PICO-8",
    filters: [
      f("Levels", { gamma: 1.15, blackPoint: 10, whitePoint: 235 }),
      f("Pixelate", { scale: 0.34 }),
      f("Ordered", {
        thresholdMap: "BAYER_2X2",
        thresholdMapScaleX: 3,
        thresholdMapScaleY: 3,
        palette: inColors(THEMES.PICO8),
      }),
    ],
    category: "Pixels & Dither",
  },
  {
    name: "Sweetie Sprites",
    desc: "Soft pixels in the 16 colors of Sweetie 16",
    filters: [
      f("Pixelate", { scale: 0.33 }),
      f("Ordered", { thresholdMap: "BAYER_4X4", palette: inColors(THEMES.SWEETIE_16) }),
    ],
    category: "Pixels & Dither",
  },
  {
    name: "Endesga Quest",
    desc: "Vivid pixels, as in an indie adventure game",
    filters: [
      f("Pixelate", { scale: 0.33 }),
      f("Ordered", { thresholdMap: "BAYER_4X4", palette: inColors(THEMES.ENDESGA_32) }),
    ],
    category: "Pixels & Dither",
  },
  {
    name: "Sunset Sea",
    desc: "Eight colors from a dark sea to a peach sky",
    filters: [
      f("Pixelate", { scale: 0.33 }),
      f("Ordered", { thresholdMap: "BAYER_4X4", palette: inColors(THEMES.SLSO8) }),
    ],
    category: "Pixels & Dither",
  },
  {
    name: "Lantern Dungeon",
    desc: "Lit by a lantern and drawn in a few colors, steady on video",
    filters: [
      f("Relight", {
        lightX: 0.5,
        lightY: 0.45,
        lightHeight: 0.3,
        lightColor: [255, 170, 80],
        brightness: 2.8,
        reach: 0.6,
        second: false,
        ambient: 0.06,
      }),
      f("Stable Dither", { pattern: "BAYER_4X4", scale: 2, palette: inColors(THEMES.ENDESGA_32) }),
    ],
    category: "Pixels & Dither",
  },
  {
    name: "Vaporwave Dither",
    desc: "Pastel error-diffused dithering with dreamy bloom and color fringe",
    filters: [
      f("Floyd-Steinberg", { palette: inColors(THEMES.VAPORWAVE) }),
      f("Bloom"),
      f("Chromatic aberration"),
    ],
    category: "Pixels & Dither",
  },
  {
    name: "Synthwave Dither",
    desc: "Dots in hot pink, cyan and midnight blue",
    filters: [
      f("Levels", { blackPoint: 15, whitePoint: 235 }),
      f("Gradient map", {
        color1: [28, 8, 72],
        color2: [255, 46, 150],
        color3: [110, 245, 255],
        mix: 0.6,
      }),
      f("Floyd-Steinberg", { palette: inColors(THEMES.SYNTHWAVE) }),
    ],
    category: "Pixels & Dither",
  },
  {
    name: "Blue Hour Dither",
    desc: "Fine blue-noise dots in deep blue and warm cream",
    filters: [
      f("Grayscale"),
      f("Levels", { blackPoint: 10, whitePoint: 215, gamma: 1.4 }),
      f("Ordered", { thresholdMap: "BLUE_NOISE_64X64", palette: BLACK_AND_WHITE }),
      f("Duotone", {
        shadowColor: [14, 24, 74],
        highlightColor: [255, 214, 170],
        paperColor: [255, 236, 214],
      }),
    ],
    category: "Pixels & Dither",
  },
  {
    name: "De Stijl Dither",
    desc: "Red, blue and yellow with black and white, after Mondrian",
    filters: [f("Atkinson", { palette: inColors(THEMES.MONDRIAN) })],
    category: "Pixels & Dither",
  },
  {
    name: "CGA Adventure",
    desc: "The 16 colors of early PC games in visible dots",
    filters: [
      f("Levels", { gamma: 1.2 }),
      f("Pixelate", { scale: 0.5 }),
      f("Ordered", {
        thresholdMap: "BAYER_2X2",
        thresholdMapScaleX: 2,
        thresholdMapScaleY: 2,
        palette: inColors(THEMES.CGA),
      }),
    ],
    category: "Pixels & Dither",
  },
  {
    name: "Windows 16-color",
    desc: "A 4×4 pattern in the 16 colors of early Windows",
    filters: [f("Ordered", { thresholdMap: "BAYER_4X4", palette: inColors(THEMES.CGA) })],
    category: "Pixels & Dither",
  },
  {
    name: "Macintosh II",
    desc: "The 16 colors of the first color Macintosh, dithered with Atkinson",
    filters: [f("Atkinson", { palette: inColors(THEMES.MAC2) })],
    category: "Pixels & Dither",
  },
  {
    name: "Classic Macintosh",
    desc: "Crisp black-and-white Atkinson dithering, as on the first Macintosh",
    filters: [f("Grayscale"), f("Atkinson", { palette: BLACK_AND_WHITE })],
    category: "Pixels & Dither",
  },
  {
    name: "Steady One-Bit",
    desc: "Coarse black and white dots that hold still on video",
    filters: [
      f("Grayscale"),
      f("Levels", { blackPoint: 15, whitePoint: 225, gamma: 1.35 }),
      f("Stable Dither", { pattern: "BAYER_4X4", scale: 2 }),
    ],
    category: "Pixels & Dither",
  },
  {
    name: "Ditherpunk Blue Noise",
    desc: "Organic black-and-white dots with tightened levels",
    filters: [
      f("Grayscale"),
      f("Levels", { blackPoint: 15, whitePoint: 220, gamma: 1.4 }),
      f("Ordered", { thresholdMap: "BLUE_NOISE_64X64", palette: BLACK_AND_WHITE }),
    ],
    category: "Pixels & Dither",
  },
  {
    name: "Ditherpunk Detective",
    desc: "Warm cream-and-black mystery-game look with blue-noise texture and vignette",
    filters: [
      f("Levels", { blackPoint: 12, whitePoint: 238 }),
      f("Ordered", {
        thresholdMap: "BLUE_NOISE_64X64",
        palette: inColors([
          [22, 18, 16, 255],
          [236, 218, 176, 255],
        ]),
      }),
      f("Vignette"),
    ],
    category: "Pixels & Dither",
  },
  {
    name: "Obra Hybrid",
    desc: "Two tones and a coarse pattern, as in a one-bit adventure game",
    filters: [
      f("Pixelate", { scale: 0.5 }),
      f("Grayscale"),
      f("Levels", { blackPoint: 20, whitePoint: 200, gamma: 1.5 }),
      f("Ordered", {
        thresholdMap: "BAYER_8X8",
        thresholdMapScaleX: 2,
        thresholdMapScaleY: 2,
        palette: BLACK_AND_WHITE,
      }),
      f("Duotone", {
        shadowColor: [51, 51, 25],
        highlightColor: [229, 255, 255],
        paperColor: [229, 255, 255],
      }),
    ],
    category: "Pixels & Dither",
  },
  {
    name: "Median Palette",
    desc: "Reduced to a few colors chosen from the picture",
    filters: [f("Median Cut", { levels: 6, colorMode: "LAB", adaptMode: "AVERAGE" })],
    category: "Pixels & Dither",
  },
  {
    name: "Pixel Art",
    desc: "Chunky pixels in sixteen colors taken from the picture",
    filters: [
      f("Levels", { blackPoint: 12, whitePoint: 235 }),
      f("Pixelate", { scale: 0.25 }),
      f("K-means", { k: 16 }),
    ],
    category: "Pixels & Dither",
  },
  {
    name: "Hex World",
    desc: "Six-sided pixels, small enough to keep the picture",
    filters: [f("Hex pixelate", { cellSize: 8 }), f("Bloom", { threshold: 200, strength: 0.4 })],
    category: "Pixels & Dither",
  },
  {
    name: "Triangle World",
    desc: "The picture cut into small triangles",
    filters: [f("Triangle pixelate", { cellSize: 9 }), f("Sharpen", { strength: 0.7 })],
    category: "Pixels & Dither",
  },
  {
    name: "Risograph",
    desc: "Multi-layer spot color separation with misregistration and grain",
    filters: [f("Risograph (multi-layer)"), f("Film grain"), f("Sharpen")],
    category: "Print & Ink",
  },
  {
    name: "Zine Page",
    desc: "Two ink colors, slipped plates and paper grain",
    filters: [
      f("Levels", { gamma: 1.15 }),
      f("Risograph", { misregX: 3, misregY: 2, grain: 0.4, threshold: 120 }),
      f("Paper Texture", { strength: 0.4 }),
    ],
    category: "Print & Ink",
  },
  {
    name: "Matchbox",
    desc: "A small print in two blocks",
    filters: [
      f("Linocut", {
        first: [240, 214, 160],
        second: [214, 62, 40],
        third: [28, 28, 30],
        shift: 2,
        dry: 0.65,
      }),
      f("Paper Texture"),
    ],
    category: "Print & Ink",
  },
  {
    name: "Protest Poster",
    desc: "Bold stamped silhouette on warm paper with rough edges",
    filters: [f("Stamp"), f("Sharpen")],
    category: "Print & Ink",
  },
  {
    name: "Pop Art",
    desc: "Ben-Day dots, loud colors and thick ink lines",
    filters: [
      f("Pop art", { dotSize: 4, levels: 3, saturationBoost: 2.4 }),
      f("Anime Ink Lines", { colorTrace: 0, overlayMix: 1 }),
    ],
    category: "Print & Ink",
  },
  {
    name: "Duotone Poster",
    desc: "Flat steps from violet through coral to cream",
    filters: [
      f("Grayscale"),
      f("CLAHE", { clipLimit: 2 }),
      f("Posterize", { levels: 5 }),
      f("Gradient map", { color1: [38, 14, 66], color2: [255, 84, 84], color3: [255, 236, 200] }),
    ],
    category: "Print & Ink",
  },
  {
    name: "Gradient Remap",
    desc: "Map luminance to a custom color gradient with soft glow",
    filters: [f("Grayscale"), f("Gradient map"), f("Bloom")],
    category: "Print & Ink",
  },
  {
    name: "Street Corner",
    desc: "Stencils on a brick wall, years ago",
    filters: [
      f("Stencil Spray", {
        wall: "BRICK",
        light: 0.55,
        dark: 0.36,
        second: [40, 110, 170],
        drips: 0.3,
        cut: 2,
      }),
      f("Film grain", { amount: 0.15 }),
    ],
    category: "Print & Ink",
  },
  {
    name: "Newsprint",
    desc: "Black-and-white newspaper with coarse halftone dots",
    filters: [
      f("Grayscale"),
      f("CLAHE", { clipLimit: 2 }),
      f("Levels", { gamma: 1.35, whitePoint: 235 }),
      f("Ordered", { thresholdMap: "PATTERN_5X5", palette: BLACK_AND_WHITE }),
      f("Duotone", {
        shadowColor: [42, 38, 36],
        highlightColor: [236, 228, 206],
        paperColor: [236, 228, 206],
      }),
    ],
    category: "Print & Ink",
  },
  {
    name: "Midnight Halftone",
    desc: "Neon dots on black with a soft glow",
    filters: [
      f("Levels", { blackPoint: 20, whitePoint: 220 }),
      f("Halftone", { size: 5, offset: 0.15 }),
      f("Bloom", { threshold: 160, strength: 0.5, radius: 3 }),
    ],
    category: "Print & Ink",
  },
  {
    name: "Misprint",
    desc: "Flat colors whose plates have slipped, on rough paper",
    filters: [
      f("K-means", { k: 7 }),
      f("Chromatic aberration", { radial: false, strength: 4, angle: 25 }),
      f("Paper Texture", { strength: 0.6 }),
    ],
    category: "Print & Ink",
  },
  {
    name: "Copper Plate",
    desc: "Rich blacks and soft light, printed from a scraped plate",
    filters: [
      f("CLAHE", { clipLimit: 2 }),
      f("Mezzotint", { dotSize: 1, burnish: 1.3 }),
      f("Paper Texture", { strength: 0.25 }),
    ],
    category: "Print & Ink",
  },
  {
    name: "Currency Engraving",
    desc: "Fine green lines, as on a banknote",
    filters: [
      f("CLAHE", { clipLimit: 2 }),
      f("Levels", { blackPoint: 15, whitePoint: 215, gamma: 1.25 }),
      f("Engraving", { lineSpacing: 3, inkColor: [24, 62, 50], paperColor: [238, 236, 214] }),
    ],
    category: "Print & Ink",
  },
  {
    name: "Woodblock Print",
    desc: "Japanese woodblock style — sumi ink carved lines on cream",
    filters: [
      f("Woodcut", { inkColor: [20, 16, 12], paperColor: [240, 230, 210] }),
      f("Sharpen"),
      f("Vignette"),
    ],
    category: "Print & Ink",
  },
  {
    name: "Classical Hatching",
    desc: "Hatched by hand on old parchment",
    filters: [
      f("Pencil sketch"),
      f("Sepia", { intensity: 0.7 }),
      f("Paper Texture", { type: "PARCHMENT", strength: 0.5 }),
    ],
    category: "Print & Ink",
  },
  {
    name: "Ink Flow Study",
    desc: "Colors with ink hatching in the shadows",
    filters: [
      f("Bilateral blur"),
      f("Flow Crosshatch", { preserveColor: true, spacing: 4, thickness: 0.8, t1: 0.4, t2: 0.22 }),
      f("Paper Texture", { strength: 0.3 }),
    ],
    category: "Print & Ink",
  },
  {
    name: "Ink Spread",
    desc: "Cheap paper stock with dark regions bleeding into the fibers",
    filters: [f("Ink Bleed"), f("Sharpen")],
    category: "Print & Ink",
  },
  {
    name: "Cyanotype",
    desc: "A sun print in Prussian blue on grainy paper",
    filters: [
      f("Levels", { gamma: 1.35, whitePoint: 225 }),
      f("Cyanotype", { contrast: 1.6, wash: 0.5 }),
    ],
    category: "Print & Ink",
  },
  {
    name: "Blueprint",
    desc: "White lines on deep blue paper",
    filters: [f("Line art", { sigma: 0.5, k: 3 }), f("Cyanotype", { invert: true, contrast: 1.8 })],
    category: "Print & Ink",
  },
  {
    name: "Topographic Map",
    desc: "The light parts as mountains on a printed map",
    filters: [
      f("Gaussian blur", { sigma: 4 }),
      f("Contour map", { bands: 12 }),
      f("Paper Texture"),
    ],
    category: "Print & Ink",
  },
  {
    name: "Photocopier",
    desc: "A copy of a copy: harsh, speckled and worn",
    filters: [
      f("CLAHE", { clipLimit: 2 }),
      f("Photocopier", { contrast: 2.4, edgeDarken: 0.7, speckle: 0.25, generationLoss: 0.6 }),
    ],
    category: "Print & Ink",
  },
  {
    name: "Fax Machine",
    desc: "Thermal fax output — binary with scan artifacts and speckle",
    filters: [f("Fax machine"), f("Film grain"), f("Sharpen")],
    category: "Print & Ink",
  },
  {
    name: "Receipt Printer",
    desc: "Narrow thermal receipt — low-res dots with ink fade",
    filters: [
      f("CLAHE", { clipLimit: 2 }),
      f("Thermal printer", { resolution: 300, fadeGradient: 0.15, dotDensity: 0.9 }),
      f("Paper Texture", { strength: 0.2 }),
    ],
    category: "Print & Ink",
  },
  {
    name: "Dot Matrix Printer",
    desc: "Violet dots of an office printer, line by line",
    filters: [
      f("Grayscale"),
      f("CLAHE", { clipLimit: 2 }),
      f("Levels", { gamma: 1.2 }),
      f("Ordered", {
        thresholdMap: "BAYER_4X4",
        thresholdMapScaleX: 2,
        thresholdMapScaleY: 2,
        palette: BLACK_AND_WHITE,
      }),
      f("Duotone", {
        shadowColor: [52, 48, 92],
        highlightColor: [240, 235, 220],
        paperColor: [240, 235, 220],
      }),
      f("Scanline"),
    ],
    category: "Print & Ink",
  },
  {
    name: "Old Master",
    desc: "Oil on canvas, dark at the corners",
    filters: [f("Brush Strokes", { size: 12, detail: 0.85, vary: 0.25 }), f("Vignette")],
    category: "Paint & Craft",
  },
  {
    name: "Summer in Arles",
    desc: "Thick yellow and blue under a hot sun",
    filters: [f("Starry Swirls", { size: 10, color: 0.85, relief: 0.6 })],
    category: "Paint & Craft",
  },
  {
    name: "Sunday Afternoon",
    desc: "A park by the river, all in dots",
    filters: [f("Pointillism", { size: 5, divide: 0.6 })],
    category: "Paint & Craft",
  },
  {
    name: "Travel Journal",
    desc: "Quick washes on a torn page",
    filters: [f("Watercolor", { size: 6, water: 0.65 })],
    category: "Paint & Craft",
  },
  {
    name: "Watercolor",
    desc: "Loose washes of color on rough paper",
    filters: [f("Kuwahara", { radius: 6 }), f("Paper Texture", { strength: 0.8 })],
    category: "Paint & Craft",
  },
  {
    name: "Floating World",
    desc: "A print from old Edo",
    filters: [f("Ukiyo-e", { sky: 0.8, grain: 0.6 }), f("Paper Texture")],
    category: "Paint & Craft",
  },
  {
    name: "Golden Phase",
    desc: "Painted faces in a field of gold",
    filters: [f("Gold Leaf", { where: "DARK", amount: 0.42, pattern: 0.8 })],
    category: "Paint & Craft",
  },
  {
    name: "Villa Wall",
    desc: "Buried for two thousand years",
    filters: [
      f("Levels", { blackPoint: 15, whitePoint: 230 }),
      f("Fresco", { flaking: 0.28, cracks: 0.5, fading: 0.45 }),
    ],
    category: "Paint & Craft",
  },
  {
    name: "Paris, 1911",
    desc: "The cafe table from every side",
    filters: [
      f("CLAHE", { clipLimit: 2 }),
      f("Cubist", { planes: 10, shift: 0.3, earth: 0.75, shading: 0.6 }),
    ],
    category: "Paint & Craft",
  },
  {
    name: "Sketch",
    desc: "Pencil strokes following edge flow with soft vignette",
    filters: [f("Pencil sketch"), f("Sharpen"), f("Vignette")],
    category: "Paint & Craft",
  },
  {
    name: "Stained Glass",
    desc: "Colored glass cut along the shapes, with lead and a glow",
    filters: [
      f("Stained glass", { cellSize: 34, leadingWidth: 2 }),
      f("Bloom", { threshold: 130 }),
    ],
    category: "Paint & Craft",
  },
  {
    name: "Mosaic",
    desc: "Small stone tiles with grout between them",
    filters: [
      f("Mosaic tile", { tileSize: 7, groutWidth: 1, jitter: 0.6, groutColor: [92, 84, 74] }),
      f("Sharpen", { strength: 0.5 }),
    ],
    category: "Paint & Craft",
  },
  {
    name: "Crystal Poster",
    desc: "Broken into small, polished crystals",
    filters: [
      f("Facet / Crystalize Grid", { facetSize: 8, jitter: 0.9, seamWidth: 0 }),
      f("Color balance", { shadowB: 15 }),
      f("Bloom", { threshold: 200, strength: 0.3 }),
    ],
    category: "Paint & Craft",
  },
  {
    name: "Embroidery Hoop",
    desc: "Cross-stitches on dark cloth",
    filters: [
      f("Levels", { gamma: 1.4 }),
      f("Cross-stitch", { stitchSize: 6, gapBetween: 0, fabricColor: [60, 46, 50] }),
      f("Levels", { whitePoint: 215 }),
    ],
    category: "Paint & Craft",
  },
  {
    name: "Wallpaper (Square)",
    desc: "A repeating pattern of mirrored squares",
    filters: [f("Wallpaper Tiling", { group: "P4M", cellSize: 180 })],
    category: "Paint & Craft",
  },
  {
    name: "Anime Cel",
    desc: "Flat cel paint with crisp shadows and clean ink",
    filters: [f("Anime Tone Bands"), f("Anime Color Grade", { mix: 0.7 }), f("Anime Ink Lines")],
    category: "Anime & Manga",
  },
  {
    name: "Nineties Cel",
    desc: "Sixteen paints of a hand-made cel, with ink on top",
    filters: [
      f("Anime Tone Bands", { palette: inColors(THEMES.ANIME_NINETIES_CEL) }),
      f("Anime Ink Lines"),
      f("Film grain", { amount: 0.05 }),
    ],
    category: "Anime & Manga",
  },
  {
    name: "Anime Background",
    desc: "A painted summer day: deep sky, heaped clouds and dabs of leaves",
    filters: [
      f("Anime Sky"),
      f("Foliage Simplifier"),
      f("Kuwahara", { radius: 4 }),
      f("Anime Color Grade", { look: "CLEAR_DAY" }),
    ],
    category: "Anime & Manga",
  },
  {
    name: "Soft Anime Paint",
    desc: "Brushed leaves and soft paint in the light of cherry blossom",
    filters: [
      f("Foliage Simplifier"),
      f("Kuwahara", { radius: 5 }),
      f("Anime Color Grade", { look: "CHERRY_BLOSSOM" }),
      f("Bloom", { strength: 0.2 }),
    ],
    category: "Anime & Manga",
  },
  {
    name: "Golden Hour Anime",
    desc: "The walk home in warm, low light",
    filters: [
      f("Anime Tone Bands"),
      f("Anime Color Grade", { look: "GOLDEN_HOUR" }),
      f("Anime Ink Lines"),
      f("Bloom", { strength: 0.3 }),
    ],
    category: "Anime & Manga",
  },
  {
    name: "Blue Hour Anime",
    desc: "Evening light with violet shadows and a cyan rim around shapes",
    filters: [
      f("Anime Tone Bands"),
      f("Anime Color Grade", { look: "BLUE_HOUR" }),
      f("Anime Rim Light"),
      f("Bloom", { strength: 0.15 }),
    ],
    category: "Anime & Manga",
  },
  {
    name: "Neon City Anime",
    desc: "Night in violet and hot pink, with glowing lights",
    filters: [
      f("Anime Tone Bands"),
      f("Anime Color Grade", { look: "NEON_NIGHT", vibrance: 1.4, mix: 1 }),
      f("Color balance", {
        shadowB: 40,
        shadowR: 10,
        midtoneR: 20,
        midtoneG: -25,
        midtoneB: 30,
        highlightB: 20,
      }),
      f("Anime Ink Lines", { colorTrace: 0 }),
      f("Bloom", { strength: 0.5, threshold: 160 }),
    ],
    category: "Anime & Manga",
  },
  {
    name: "Night City",
    desc: "Glowing signs and flat blocks of color on a dark street",
    filters: [
      f("Anime Tone Bands", { edgeSoftness: 0.02 }),
      f("Levels", { gamma: 0.8 }),
      f("Anime Color Grade", { look: "NEON_NIGHT" }),
      f("Bloom", { threshold: 120, strength: 1, radius: 12 }),
    ],
    category: "Anime & Manga",
  },
  {
    name: "Magical Girl",
    desc: "Pastel light, sparkles and soft disks",
    filters: [
      f("Anime Color Grade"),
      f("Bloom"),
      f("Anime Sparkles", { amount: 0.6, threshold: 0.35, disks: 0.9 }),
    ],
    category: "Anime & Manga",
  },
  {
    name: "Manga Page",
    desc: "Ink lines and screen tone in black and white",
    filters: [
      f("Grayscale"),
      f("CLAHE", { clipLimit: 2 }),
      f("Levels", { whitePoint: 175, gamma: 1.6 }),
      f("Ordered", { thresholdMap: "BAYER_4X4", palette: BLACK_AND_WHITE }),
      f("Anime Ink Lines", { colorTrace: 0, overlayMix: 1 }),
    ],
    category: "Anime & Manga",
  },
  {
    name: "Weekly Manga",
    desc: "A page in five panels on cheap paper",
    filters: [f("Manga Page", { layout: "FIVE", dots: 4 }), f("Paper Texture")],
    category: "Anime & Manga",
  },
  {
    name: "Final Blow",
    desc: "An impact frame with black rush lines",
    filters: [f("Speed Lines", { impact: "FLASH", ink: [0, 0, 0], clear: 0.5, count: 160 })],
    category: "Anime & Manga",
  },
  // Top LUT-based packs — one halation showcase, two film stocks, one
  // saturated landscape, one cinematic look. The full LUT list is still
  // available as a single-filter option inside the LUT filter itself.
  {
    name: "CineStill 800T",
    desc: "Cool night film with a red glow around lights",
    filters: [
      f("LUT", { preset: "CINESTILL_800T" }),
      f("Color balance", { shadowB: 18, shadowG: 6, midtoneR: -8, midtoneB: 8 }),
      f("Halation", { threshold: 190, strength: 1.1, radius: 14 }),
      f("Film grain", { amount: 0.18 }),
    ],
    category: "Film & Photo",
  },
  {
    name: "Kodak Portra",
    desc: "Soft, warm portrait film with fine grain",
    filters: [
      f("LUT", { preset: "PORTRA" }),
      f("Levels", { gamma: 1.12, blackPoint: 6, whitePoint: 240 }),
      f("Film grain", { amount: 0.15 }),
    ],
    category: "Film & Photo",
  },
  {
    name: "Kodak Tri-X B&W",
    desc: "Punchy Kodak Tri-X B&W film with grain and vignette",
    filters: [f("LUT", { preset: "TRIX_BW" }), f("Film grain"), f("Vignette")],
    category: "Film & Photo",
  },
  {
    name: "Fuji Velvia Landscape",
    desc: "Ultra-saturated Fuji Velvia slide-film landscape grade with sharpening",
    filters: [f("LUT", { preset: "VELVIA" }), f("Sharpen")],
    category: "Film & Photo",
  },
  {
    name: "Glorious Technicolor",
    desc: "A dye-transfer print, projected",
    filters: [f("Technicolor", { dye: 0.8, contrast: 0.5 }), f("Projection film")],
    category: "Film & Photo",
  },
  {
    name: "Blade Runner 2049",
    desc: "Deep black and amber haze",
    filters: [
      f("Levels", { blackPoint: 18, whitePoint: 225 }),
      f("LUT", { preset: "AMBER_NOIR" }),
      f("Color balance", { highlightR: 25, highlightG: 5, shadowB: -15 }),
      f("Halation", { threshold: 180, strength: 0.7 }),
    ],
    category: "Film & Photo",
  },
  {
    name: "Noir",
    desc: "Hard black and white with grain and dark corners",
    filters: [
      f("Grayscale"),
      f("Levels", { blackPoint: 28, whitePoint: 215 }),
      f("Sharpen", { strength: 0.8 }),
      f("Vignette"),
      f("Film grain", { amount: 0.25 }),
    ],
    category: "Film & Photo",
  },
  {
    name: "Vintage Photo",
    desc: "Warm sepia toning with chemical grain and light bleed",
    filters: [f("Sepia"), f("Film grain"), f("Vignette"), f("Light leak")],
    category: "Film & Photo",
  },
  {
    name: "Polaroid",
    desc: "Instant film look with faded edges and subtle grain",
    filters: [
      f("Levels", { gamma: 1.25 }),
      f("Polaroid", { vignette: 0.2, warmth: 0.35 }),
      f("Film grain", { amount: 0.12 }),
    ],
    category: "Film & Photo",
  },
  {
    name: "Daguerreotype",
    desc: "1839 silver-plate photography with soft vignette and grain",
    filters: [
      f("CLAHE", { clipLimit: 2 }),
      f("Daguerreotype", { plateAge: 0.3, gilding: 0.8 }),
      f("Vignette", { strength: 0.45 }),
    ],
    category: "Film & Photo",
  },
  {
    name: "Infrared Film",
    desc: "The world in pinks and deep blue, as on infrared film",
    filters: [
      f("Grayscale"),
      f("CLAHE", { clipLimit: 3 }),
      f("Gradient map", { color1: [20, 40, 70], color2: [226, 64, 120], color3: [255, 240, 236] }),
      f("Film grain", { amount: 0.15 }),
    ],
    category: "Film & Photo",
  },
  {
    name: "Holiday Slides",
    desc: "A faded slide from the attic",
    filters: [f("Slide Projector", { film: "FADED", dust: 0.6, focus: 1.6 }), f("Film grain")],
    category: "Film & Photo",
  },
  {
    name: "Film Projector",
    desc: "An old reel with scratches, dust and a dark edge",
    filters: [
      f("Projection film", { dustAmount: 0.5, scratchAmount: 0.5, warmth: 0.5 }),
      f("Film grain", { amount: 0.15 }),
      f("Vignette", { strength: 0.6, radius: 0.75 }),
    ],
    category: "Film & Photo",
  },
  {
    name: "Teenage Bedroom",
    desc: "A poster that moved house a few times",
    filters: [f("Technicolor"), f("Folded Poster", { wear: 0.7, age: 0.7 })],
    category: "Film & Photo",
  },
  {
    name: "Dream Sequence",
    desc: "A soft, warm glow, as in a flashback",
    filters: [
      f("Bloom", { threshold: 90, strength: 0.9, radius: 16 }),
      f("Gaussian blur", { sigma: 0.9 }),
      f("Light leak", { intensity: 0.35 }),
      f("Sepia", { intensity: 0.35 }),
    ],
    category: "Film & Photo",
  },
  {
    name: "Miniature World",
    desc: "Fake tilt-shift diorama — selective focus makes scenes look tiny",
    filters: [
      f("Levels", { blackPoint: 10, whitePoint: 235 }),
      f("Tilt shift", { focusWidth: 0.2, blurAmount: 6, saturationBoost: 0.45 }),
    ],
    category: "Film & Photo",
  },
  {
    name: "Red Coat",
    desc: "Keep one accent hue vivid while the rest turns gray",
    filters: [
      f("Color threshold", { hueCenter: 0, hueRange: 20, saturationMin: 0.35, softness: 0.25 }),
      f("Vignette"),
    ],
    category: "Film & Photo",
  },
  {
    name: "HDR Tone Map",
    desc: "Strong local contrast that brings out every detail",
    filters: [
      f("CLAHE", { clipLimit: 2.5 }),
      f("Dodge / Burn", { strength: 0.25 }),
      f("Sharpen", { strength: 0.7 }),
    ],
    category: "Film & Photo",
  },
  {
    name: "Mavica Photo",
    desc: "Sony Mavica floppy-disk camera with CCD highlight smear, heavy JPEG, and sensor grain",
    filters: [
      f("CCD Charge Smear", { threshold: 0.86, strength: 0.55, length: 10, decay: 0.8 }),
      f("Mavica FD7"),
      f("JPEG artifact"),
      f("Film grain"),
    ],
    category: "Film & Photo",
  },
  {
    name: "Lamp in the Dark",
    desc: "One warm lamp from above, with everything else in the dark",
    filters: [
      f("Relight", {
        lightX: 0.35,
        lightY: 0.12,
        brightness: 2.6,
        second: false,
        ambient: 0.05,
        shadows: 0.9,
      }),
      f("Vignette"),
    ],
    category: "Light & Depth",
  },
  {
    name: "Candlelight",
    desc: "A small warm flame close by, with deep shadows around it",
    filters: [
      f("Relight", {
        lightX: 0.5,
        lightY: 0.72,
        lightHeight: 0.22,
        lightColor: [255, 150, 60],
        brightness: 3.2,
        reach: 0.55,
        second: false,
        ambient: 0.05,
        shadows: 0.8,
        material: "MATTE",
      }),
      f("Bloom", { threshold: 190 }),
    ],
    category: "Light & Depth",
  },
  {
    name: "Moonlit Night",
    desc: "Day turned to night, with cold light from the top corner",
    filters: [
      f("Relight", {
        lightX: 0.85,
        lightY: -0.1,
        lightHeight: 0.5,
        lightColor: [130, 170, 255],
        brightness: 1.9,
        reach: 1.4,
        second: false,
        ambient: 0.05,
        shadows: 0.9,
      }),
      f("Vignette"),
    ],
    category: "Light & Depth",
  },
  {
    name: "Neon Sides",
    desc: "Pink light from the left and blue from the right, as in a club",
    filters: [
      f("Relight", {
        lightX: -0.1,
        lightY: 0.4,
        lightColor: [255, 40, 150],
        brightness: 2.6,
        secondX: 1.1,
        secondY: 0.45,
        secondColor: [30, 130, 255],
        secondBrightness: 2.6,
        ambient: 0.08,
        material: "WET",
      }),
      f("Bloom", { threshold: 170 }),
    ],
    category: "Light & Depth",
  },
  {
    name: "Neon",
    desc: "Pink neon tubes along every edge",
    filters: [
      f("Bilateral blur"),
      f("Edge glow", { threshold: 40, edgeColor: [255, 40, 160], backgroundColor: [10, 4, 28] }),
      f("Bloom", { threshold: 80, strength: 1.2, radius: 8 }),
      f("Chromatic aberration", { strength: 5 }),
    ],
    category: "Light & Depth",
  },
  {
    name: "Liquid Gold",
    desc: "Cast in gold and lit by two lamps",
    filters: [
      f("Grayscale"),
      f("Relight", {
        lightColor: [255, 190, 70],
        brightness: 2.8,
        secondColor: [255, 140, 60],
        ambient: 0.08,
        depth: 1.6,
        material: "METAL",
      }),
    ],
    category: "Light & Depth",
  },
  {
    name: "Liquid Chrome",
    desc: "Polished steel between a cold and a white lamp",
    filters: [
      f("Grayscale"),
      f("Relight", {
        lightColor: [255, 255, 255],
        brightness: 3,
        secondColor: [130, 170, 255],
        secondBrightness: 2.4,
        ambient: 0.05,
        depth: 2,
        detail: 0.15,
        material: "METAL",
      }),
    ],
    category: "Light & Depth",
  },
  {
    name: "Candy Shell",
    desc: "Everything dipped in clear, shiny sugar",
    filters: [
      f("Relight", {
        lightX: 0.3,
        lightY: 0.1,
        lightColor: [255, 245, 235],
        brightness: 2.2,
        secondX: 0.95,
        secondY: 0.8,
        secondColor: [255, 150, 210],
        ambient: 0.4,
        depth: 2,
        shadows: 0.3,
        material: "WET",
      }),
    ],
    category: "Light & Depth",
  },
  {
    name: "Saturday Night",
    desc: "A mirror ball over the crowd",
    filters: [f("Mirror Ball", { size: 0.6, spots: 1, dim: 0.85 }), f("Bloom")],
    category: "Light & Depth",
  },
  {
    name: "Block World",
    desc: "The picture as hills of blocks, as high as things are near",
    filters: [
      f("Voxel Landscape", { surface: "SHAPE", cellSize: 6, pitch: 58, yaw: 18, fog: 0.1 }),
    ],
    category: "Light & Depth",
  },
  {
    name: "Embossed Metal",
    desc: "Pressed into a sheet of copper",
    filters: [
      f("Gaussian blur", { sigma: 0.8 }),
      f("Emboss", { strength: 1.1 }),
      f("Grayscale"),
      f("Gradient map", { color1: [26, 22, 20], color2: [166, 112, 66], color3: [255, 232, 196] }),
    ],
    category: "Light & Depth",
  },
  {
    name: "Depth Scan",
    desc: "Near glows yellow and far sinks into blue, on a worn monitor",
    filters: [f("Depth Map", { show: "HEAT", detail: 0.35 }), f("Scanline")],
    category: "Light & Depth",
  },
  {
    name: "Game Texture",
    desc: "Which way every surface faces, in the colors of a normal map",
    filters: [f("Normal Map", { strength: 1.6 })],
    category: "Light & Depth",
  },
  {
    name: "Magic Eye",
    desc: "Look through the pattern until the shapes come out",
    filters: [f("Autostereogram", { surface: "SHAPE", pattern: "MARBLE" })],
    category: "Light & Depth",
  },
  {
    name: "Retro 3D",
    desc: "Two offset pictures for red and cyan glasses",
    filters: [f("Anaglyph 3D"), f("Sharpen")],
    category: "Light & Depth",
  },
  {
    name: "Retro TV",
    desc: "A worn tape on a living-room television",
    filters: [
      f("VHS / NTSC"),
      f("CRT emulation", { tubeProfile: "CONSUMER_525", strength: 0.42, overscan: 0.04 }),
      f("Vignette"),
    ],
    category: "Screens & Cameras",
  },
  {
    name: "Arcade 240p",
    desc: "The fat, glowing lines of an arcade monitor",
    filters: [
      f("Levels", { gamma: 1.2 }),
      f("CRT emulation", {
        tubeProfile: "ARCADE_240P",
        strength: 0.6,
      }),
    ],
    category: "Screens & Cameras",
  },
  {
    name: "Cyberpunk",
    desc: "Neon colors that split and glow on an old monitor",
    filters: [
      f("Chromatic posterize"),
      f("Chromatic aberration"),
      f("Bloom"),
      f("CRT emulation", { tubeProfile: "APERTURE_GRILLE", strength: 0.38, bloomStrength: 0.35 }),
    ],
    category: "Screens & Cameras",
  },
  {
    name: "Screen Photograph",
    desc: "A phone picture of a monitor, bluish and slightly bent",
    filters: [
      f("CRT emulation", { tubeProfile: "APERTURE_GRILLE", strength: 0.4 }),
      f("Lens distortion", { k1: 0.12 }),
      f("Color balance", { midtoneB: 16, midtoneR: -6 }),
      f("Bloom", { threshold: 170, strength: 0.5 }),
      f("Vignette"),
    ],
    category: "Screens & Cameras",
  },
  {
    name: "Stadium Screen",
    desc: "A video wall seen from the stands",
    filters: [
      f("Levels", { gamma: 1.25 }),
      f("LED Wall", { pitch: 4, moire: 0.15, angle: 2 }),
      f("Bloom", { strength: 1 }),
    ],
    category: "Screens & Cameras",
  },
  {
    name: "Departures Hall",
    desc: "A split-flap board that turns up the picture's colors",
    filters: [
      f("CLAHE", { clipLimit: 3 }),
      f("Levels", { blackPoint: 40, whitePoint: 220 }),
      f("Split-Flap Board", { flaps: "COLORS", size: 7 }),
    ],
    category: "Screens & Cameras",
  },
  {
    name: "Help Me",
    desc: "A message from a small robot",
    filters: [f("Hologram", { glitch: 0.7 }), f("Bloom")],
    category: "Screens & Cameras",
  },
  {
    name: "Matrix",
    desc: "Green code raining over the picture",
    filters: [
      f("Grayscale"),
      f("CLAHE", { clipLimit: 2 }),
      f("Gradient map", { color1: [0, 8, 2], color2: [10, 120, 40], color3: [190, 255, 190] }),
      { ...f("Matrix rain", { density: 3, columnWidth: 7 }), mix: { strength: 0.5 } },
      f("Levels", { whitePoint: 150 }),
    ],
    category: "Screens & Cameras",
  },
  {
    name: "Tempest Tubes",
    desc: "Color vector lines from the picture itself, glowing on black",
    filters: [
      f("Vector Display", { beam: "IMAGE", levels: 7, width: 1.6, glow: 1.2 }),
      f("Bloom", { threshold: 120, strength: 0.7, radius: 10 }),
    ],
    category: "Screens & Cameras",
  },
  {
    name: "Asteroids Cabinet",
    desc: "A vector arcade screen: white beam strokes, bright corners and fading trails",
    filters: [
      f("Vector Display", { levels: 3, straightness: 2, corners: 1, trail: 0.75 }),
      f("CRT emulation", { includeScanline: false, strength: 0.15 }),
    ],
    category: "Screens & Cameras",
  },
  {
    name: "Radar Room",
    desc: "Green beam outlines with long phosphor trails",
    filters: [
      f("Vector Display", { beam: "GREEN", levels: 5, trail: 0.9, glow: 1.1 }),
      f("Vignette"),
    ],
    category: "Screens & Cameras",
  },
  {
    name: "Lo-fi Webcam",
    desc: "A cheap webcam in a dim room",
    filters: [
      f("Bayer Sensor", { method: "BILINEAR", sensorNoise: 0.05, hotPixels: 0.002 }),
      f("Rolling Shutter", { readout: 0.65, skew: 8, wobble: 2 }),
      f("Pixelate"),
      f("JPEG artifact"),
      f("Film grain"),
      f("Vignette"),
    ],
    category: "Screens & Cameras",
  },
  {
    name: "Security Camera",
    desc: "A gray, grainy feed that wobbles as things move",
    filters: [
      f("Grayscale"),
      f("CLAHE", { clipLimit: 2 }),
      f("Rolling Shutter", { readout: 0.7, skew: 6, wobble: 1 }),
      f("Scanline", { visibleScanlines: 140 }),
      f("Film grain", { amount: 0.3 }),
      f("Color balance", { midtoneG: 10, midtoneB: 6 }),
    ],
    category: "Screens & Cameras",
  },
  {
    name: "Surveillance",
    desc: "Night vision through a round lens",
    filters: [f("Night vision", { gain: 1.6, vignette: 0.45 }), f("Scanline", { mode: "DARKEN" })],
    category: "Screens & Cameras",
  },
  {
    name: "Heat Vision",
    desc: "What a thermal camera sees, warm against cold",
    filters: [
      f("Gaussian blur", { sigma: 1.5 }),
      f("Thermal camera"),
      f("Bloom", { threshold: 200, strength: 0.4 }),
    ],
    category: "Screens & Cameras",
  },
  {
    name: "Camera Operator",
    desc: "A film set's monitor, with focus and exposure marks",
    filters: [
      f("Bayer Sensor", { sensorNoise: 0.015, hotPixels: 0 }),
      f("Camera Monitor", { mode: "COMBINED", overlayOpacity: 0.75 }),
    ],
    category: "Screens & Cameras",
  },
  {
    name: "Colorist Bay",
    desc: "The picture with a black-glass vectorscope in the corner",
    filters: [f("Vectorscope (Black Glass)", { layout: "CORNER", size: 0.45 })],
    category: "Screens & Cameras",
  },
  {
    name: "Lenticular Card",
    desc: "A shimmering card that shifts as you tilt it",
    filters: [f("Lenticular", { stripWidth: 12 }), f("Bloom", { threshold: 190, strength: 0.4 })],
    category: "Screens & Cameras",
  },
  {
    name: "Torn Bitmap",
    desc: "Clean horizontal slices and swapped channels, as from a damaged BMP",
    filters: [
      f("Glitch", {
        format: "IMAGE_BMP",
        errors: 14,
        hitSize: 45,
        errTranspose: false,
        errSubstitute: false,
        errShift: true,
        errSwap: true,
        hold: true,
        seed: 7,
      }),
    ],
    category: "Glitch",
  },
  {
    name: "Glitch Art",
    desc: "Sorted pixel streaks, split channels, shifted scan lines",
    filters: [f("Pixelsort"), f("Chromatic aberration"), f("Scan line shift"), f("JPEG artifact")],
    category: "Glitch",
  },
  {
    name: "Broken Stream",
    desc: "A video call falling apart",
    filters: [f("Macroblock Smear", { damage: 0.7, drag: 1.6 }), f("Chromatic aberration")],
    category: "Glitch",
  },
  {
    name: "Broadcast Failure",
    desc: "A broken broadcast: smeared frames, split colors and shifted lines",
    filters: [
      f("Datamosh", { corruptChance: 0.08 }),
      f("Chromatic aberration", { strength: 6, radial: false }),
      f("Scan line shift", { maxShift: 14, chance: 0.12 }),
    ],
    category: "Glitch",
  },
  {
    name: "Data Corruption",
    desc: "Broken compression — smeared blocks and DCT artifacts",
    filters: [f("Glitch blocks"), f("Data bend"), f("JPEG artifact")],
    category: "Glitch",
  },
  {
    name: "Bit Rot",
    desc: "Few colors, broken blocks and stray pixels",
    filters: [
      f("Bit crush", { bits: 3 }),
      f("Pixel scatter", { spread: 8, density: 0.4 }),
      f("JPEG artifact", { qualityLuma: 10, corruptBurstChance: 0.4 }),
    ],
    category: "Glitch",
  },
  {
    name: "Dropped Packets",
    desc: "A JPEG with pieces missing",
    filters: [
      f("Glitch", {
        errors: 8,
        area: "MIDDLE",
        errTranspose: true,
        errDrop: true,
        errSubstitute: false,
        hold: true,
        seed: 12,
      }),
      f("Chromatic aberration", { strength: 3 }),
    ],
    category: "Glitch",
  },
  {
    name: "Surveillance DVR Failure",
    desc: "A gray feed from a recorder that is giving up",
    filters: [f("Grayscale"), f("CRC Stripe Reject"), f("Bitplane Dropout"), f("JPEG artifact")],
    category: "Glitch",
  },
  {
    name: "VHS Pause",
    desc: "Frozen VHS frame — tracking errors, torn fields, and static snow",
    filters: [
      f("VHS / NTSC"),
      f("Interlace tear", { tearOffset: 30 }),
      f("Analog static", { noiseAmount: 0.14 }),
    ],
    category: "Glitch",
  },
  {
    name: "Deep Fried",
    desc: "Extreme contrast, crushed colours, blown highlights, re-compressed through JPEG",
    filters: [
      f("Deep fry"),
      f("JPEG artifact", { qualityLuma: 25, qualityChroma: 15, ringing: 0.3 }),
      f("Bloom"),
    ],
    category: "Glitch",
  },
  {
    name: "Cracked Phone",
    desc: "Dropped once too often",
    filters: [f("Broken Screen", { cracks: 22, lines: 0.6 })],
    category: "Glitch",
  },
  {
    name: "Ghost Self-Portrait",
    desc: "A pale, haunted print with light leaking in",
    filters: [
      f("FFT Dephase", { amount: 0.35 }),
      f("Levels", { gamma: 1.1 }),
      f("Gradient map", {
        color1: [8, 14, 30],
        color2: [90, 130, 160],
        color3: [240, 250, 255],
        mix: 0.7,
      }),
    ],
    category: "Glitch",
  },
  {
    name: "Liquid Droplets",
    desc: "Bright areas swell into clear glass that bends what is under it",
    filters: [f("Liquid Glass", { shape: "IMAGE", refraction: 1.8, smoothness: 0.7, fringe: 0.6 })],
    category: "Glass & Warp",
  },
  {
    name: "Glass Tiles",
    desc: "The picture behind a wall of thick, polished glass blocks",
    filters: [
      f("Liquid Glass", { shape: "TILES", size: 0.5, refraction: 1.6, fringe: 0.8, shine: 1.3 }),
    ],
    category: "Glass & Warp",
  },
  {
    name: "Glass Sculpture",
    desc: "The picture molded in clear glass",
    filters: [
      f("Refractive Glass", {
        surface: "LUMINANCE",
        refraction: 14,
        relief: 0.8,
        roughness: 0,
        dispersion: 0.5,
        highlight: 0.3,
      }),
    ],
    category: "Glass & Warp",
  },
  {
    name: "Bathroom Window",
    desc: "Ribbed glass with drops on it",
    filters: [
      f("Fluted Glass", { width: 22, frost: 0.15 }),
      f("Rain on Glass", { amount: 0.4, blur: 2 }),
    ],
    category: "Glass & Warp",
  },
  {
    name: "Caustic Pool",
    desc: "The picture on the floor of a sunlit pool",
    filters: [
      f("Ripple", { amplitude: 3, wavelength: 45 }),
      f("Caustics", { intensity: 0.7, scale: 10, tint: [210, 250, 255] }),
    ],
    category: "Glass & Warp",
  },
  {
    name: "Underwater",
    desc: "Seen through moving water",
    filters: [
      f("Ripple", { amplitude: 4, wavelength: 60 }),
      f("Color balance", {
        midtoneR: -40,
        midtoneG: 10,
        midtoneB: 22,
        shadowR: -20,
        shadowB: 12,
        highlightR: -30,
      }),
      f("Caustics", { intensity: 0.15, scale: 22, tint: [170, 240, 255] }),
      f("Bloom", { strength: 0.3 }),
    ],
    category: "Glass & Warp",
  },
  {
    name: "Kaleidoscope",
    desc: "Radial symmetry with prismatic color splitting and soft glow",
    filters: [f("Mirror / Kaleidoscope"), f("Chromatic aberration"), f("Bloom")],
    category: "Glass & Warp",
  },
  {
    name: "Droste Spiral",
    desc: "The picture winds into itself without end",
    filters: [f("Droste spiral", { twist: 1, rInner: 30, rOuter: 240 })],
    category: "Glass & Warp",
  },
  {
    name: "F-Zero Floor",
    desc: "Console-racer ground plane rushing toward the horizon",
    filters: [f("Mode 7"), f("Bloom"), f("Vignette")],
    category: "Glass & Warp",
  },
  {
    name: "Funhouse Mirror",
    desc: "The bulge and wobble of a carnival mirror",
    filters: [
      f("Spherize", { strength: 0.8, centerY: 0.35, radius: 0.7 }),
      f("Ripple", { amplitude: 14, wavelength: 100, centerY: 0 }),
    ],
    category: "Glass & Warp",
  },
  {
    name: "Fractal Flame",
    desc: "Pulled into a glowing whirl",
    filters: [f("Fractal Flame", { variation: "SWIRL", taps: 5 }), f("Bloom")],
    category: "Glass & Warp",
  },
  {
    name: "Möbius Transform",
    desc: "Space folded around two points, with color at the edges",
    filters: [f("Möbius transform"), f("Chromatic aberration")],
    category: "Glass & Warp",
  },
  {
    name: "Melt",
    desc: "The picture runs down in long drips",
    filters: [f("Liquify", { strength: 90 }), f("Pixelsort", {})],
    category: "Glass & Warp",
  },
  {
    name: "Earthquake",
    desc: "Violent displacement — Perlin warping, sine waves, and shaky rows",
    filters: [f("Turbulence"), f("Wave"), f("Jitter")],
    category: "Glass & Warp",
  },
  {
    name: "Pen and Wash",
    desc: "Loose watercolor with the drawing in pen left on top",
    filters: [f("Watercolor"), ...branch({ beside: 1, blend: "multiply" }, f("Line art"))],
    category: "Paint & Craft",
  },
  {
    name: "Shadows in Print",
    desc: "Only the shadows are printed in dots, and the light stays a photo",
    filters: [
      f("Bloom"),
      ...branch(
        { from: "source", mix: { strength: 1, mask: { by: "dark", at: 0.5, soft: 0.08 } } },
        f("Halftone Line"),
      ),
    ],
    category: "Print & Ink",
  },
  {
    name: "Double Exposure",
    desc: "The picture and its mirror image on one piece of film",
    filters: [
      f("Grayscale"),
      ...branch(
        { beside: 1, from: "source", blend: "screen", mix: { strength: 0.6 } },
        f("Flip"),
        f("Duotone"),
      ),
      f("Film grain"),
    ],
    category: "Film & Photo",
  },
  {
    name: "Neon Outlines",
    desc: "The outlines glow over a dark version of the picture",
    filters: [
      f("Brightness/Contrast", { brightness: -60 }),
      ...branch({ beside: 1, blend: "screen" }, f("Edge glow"), f("Bloom")),
    ],
    category: "Light & Depth",
  },
  {
    name: "Proof Print",
    desc: "The color photo lies on its own newspaper print",
    filters: [
      f("Newspaper"),
      ...branch(
        { from: "source" },
        f("Picture in Picture", {
          behind: false,
          size: 0.45,
          x: 0.7,
          y: 0.68,
          angle: -4,
          corners: 0,
          border: 0.02,
        }),
      ),
    ],
    category: "Print & Ink",
  },
  {
    name: "Painted Relief",
    desc: "The picture pressed into plaster and painted in oil",
    filters: [f("Emboss"), ...branch({ beside: 1, blend: "color" }, f("Oil painting"))],
    category: "Paint & Craft",
  },
  {
    name: "Kaleidoscope Ghost",
    desc: "A kaleidoscope of the picture shines through a gray print of it",
    filters: [
      f("Grayscale"),
      ...branch({ from: "source", blend: "overlay" }, f("Mirror / Kaleidoscope")),
    ],
    category: "Glass & Warp",
  },
  {
    name: "Echo Dance",
    desc: "Two late copies follow whatever moves",
    filters: [
      ...branch({ mix: { strength: 0.45 } }, f("Delay", { frames: 6 })),
      ...branch(
        { id: "later", from: "source", mix: { strength: 0.3 } },
        f("Delay", { frames: 14 }),
      ),
    ],
    category: "Motion",
  },
  {
    name: "Late Colors",
    desc: "Colors trail behind the things they belong to",
    filters: [
      f("Grayscale"),
      ...branch({ from: "source", blend: "color" }, f("Delay", { frames: 10 }), f("Gaussian blur")),
    ],
    category: "Motion",
  },
  {
    name: "Only What Moves",
    desc: "Black where nothing happens, and glowing where something moves",
    filters: [
      ...branch({ blend: "difference" }, f("Delay", { frames: 5 })),
      f("Bloom", { threshold: 40 }),
    ],
    category: "Motion",
  },
  {
    name: "Instant Replay",
    desc: "A monitor in the corner shows what just happened",
    filters: [
      ...branch(
        {},
        f("Delay", { frames: 20 }),
        f("Grayscale"),
        f("Scanline"),
        f("Picture in Picture", { behind: false, size: 0.38 }),
      ),
    ],
    category: "Motion",
  },
  {
    name: "Open Sea",
    desc: "The picture stands in a rolling sea that mirrors it",
    filters: [f("Ocean")],
    category: "Weather",
  },
  {
    name: "Golden Hour at Sea",
    desc: "A low sun behind the clouds, over quiet water",
    filters: [
      f("Volumetric Clouds", {
        lightX: 0.5,
        lightY: 0.5,
        lightColor: [255, 170, 96],
        shadow: [112, 82, 120],
        horizon: 0.58,
        behind: 0.9,
      }),
      f("Ocean", { horizon: 0.62, height: 0.45, foam: 0.15, water: [58, 40, 62] }),
    ],
    category: "Weather",
  },
  {
    name: "Heavy Weather",
    desc: "High waves under lightning and driving rain",
    filters: [
      f("Ocean", {
        horizon: 0.6,
        height: 1.5,
        foam: 0.9,
        size: 1.4,
        speed: 1.4,
        water: [10, 34, 44],
      }),
      f("Thunderstorm", { wind: 0.9, rain: 0.8, dark: 0.6 }),
    ],
    category: "Weather",
  },
  {
    name: "Thunder at Night",
    desc: "Lightning over a dark, wet picture",
    filters: [f("Thunderstorm", { dark: 0.95, strikes: 1.4 })],
    category: "Weather",
  },
  {
    name: "Up in Flames",
    desc: "The ground burns and lights what stands on it",
    filters: [f("Fire", { from: "GROUND", height: 0.4, dark: 0.75, sparks: 0.9 })],
    category: "Weather",
  },
  {
    name: "Burning Outlines",
    desc: "Every edge burns in the dark",
    filters: [f("Fire", { from: "EDGES", height: 0.1, dark: 1, threshold: 0.8 })],
    category: "Weather",
  },
  {
    name: "Ghost Fire",
    desc: "Cold blue flames over a night picture",
    filters: [
      f("Fire", {
        from: "EDGES",
        height: 0.16,
        dark: 1,
        threshold: 0.8,
        tint: 1,
        color: [70, 150, 255],
      }),
    ],
    category: "Weather",
  },
  {
    name: "Cumulus",
    desc: "White clouds drift across a clear day",
    filters: [f("Volumetric Clouds", { cover: 0.42, size: 0.8, shadow: [160, 178, 206] })],
    category: "Weather",
  },
  {
    name: "Morning Fog",
    desc: "Banks of fog lie between things",
    filters: [f("Rolling Fog", { color: [226, 214, 202] })],
    category: "Weather",
  },
  {
    name: "Northern Lights",
    desc: "Green and violet curtains over a frozen night",
    filters: [f("Aurora")],
    category: "Weather",
  },
  {
    name: "First Snow",
    desc: "Large flakes and a thin white cover",
    filters: [f("Snowfall")],
    category: "Weather",
  },
  {
    name: "Blizzard",
    desc: "Snow driven sideways through white air",
    filters: [
      f("Rolling Fog", {
        density: 0.35,
        ground: 0,
        patches: 0.5,
        speed: 3,
        color: [214, 224, 236],
      }),
      f("Snowfall", { amount: 1, wind: 2.6, speed: 2, settle: 0.25, cold: 1 }),
    ],
    category: "Weather",
  },
  {
    name: "Shipwreck",
    desc: "Deep under water, where only blue is left",
    filters: [f("Underwater", { depth: 1.7, bubbles: 0.2 })],
    category: "Weather",
  },
  {
    name: "Coral Reef",
    desc: "Shallow water with dancing light",
    filters: [
      f("Underwater", { depth: 0.45, light: 0.6, rays: 0.5, bubbles: 0.5, water: [40, 170, 178] }),
    ],
    category: "Weather",
  },
  {
    name: "Time Slice",
    desc: "Each column shows a different moment",
    filters: [f("Slit scan"), f("Sharpen")],
    category: "Motion",
  },
  {
    name: "Time Mirror",
    desc: "Different parts of the image pull from different moments in recent history",
    filters: [f("Time-warp Displacement"), f("Bloom")],
    category: "Motion",
  },
  {
    name: "Motion Neon",
    desc: "Movement leaves glowing pink trails on black",
    filters: [
      f("Temporal Edge", { threshold: 25, sensitivity: 3, decayRate: 0.15 }),
      f("Gradient map", { color1: [6, 2, 24], color2: [255, 30, 150], color3: [150, 250, 255] }),
      f("Bloom", { threshold: 80, strength: 1 }),
    ],
    category: "Motion",
  },
  {
    name: "Resonator",
    desc: "Moving things glow and leave colored echoes in the dark",
    filters: [
      f("Echo Combiner", { gain: 4, baseline: "BLACK" }),
      f("Bloom", { threshold: 90, strength: 1, radius: 8 }),
    ],
    category: "Motion",
  },
  {
    name: "Psychedelic",
    desc: "Every color goes around, faster where things move",
    filters: [
      f("Gradient map", {
        color1: [40, 0, 90],
        color2: [255, 40, 130],
        color3: [255, 230, 60],
        mix: 0.6,
      }),
      f("Color Cycle", { baseSpeed: 3, motionMultiplier: 14, saturationBoost: 0.8 }),
      f("Bloom", { strength: 0.4 }),
    ],
    category: "Motion",
  },
  {
    name: "Color Freeze",
    desc: "Squares of color stay behind where something moved",
    filters: [
      f("Freeze frame glitch", {
        freezeChance: 0.3,
        thawRate: 0.04,
        channelIndependent: true,
        blockSize: 16,
      }),
    ],
    category: "Motion",
  },
  {
    name: "Stop-Mo Comic",
    desc: "Held frames in a few flat colors, with ink around them",
    filters: [
      f("Stop Motion"),
      f("Anime Tone Bands", { edgeSoftness: 0.01 }),
      f("Anime Ink Lines"),
    ],
    category: "Motion",
  },
  {
    name: "Living Photo",
    desc: "Freeze the still parts of the scene while motion stays alive",
    filters: [
      f("Scene Separation", { mode: "FREEZE_STILL", frozenFrame: "FIRST", feather: 10 }),
      f("Vignette"),
    ],
    category: "Motion",
  },
  {
    name: "Empty Room",
    desc: "Static structures remain while moving people gradually disappear",
    filters: [f("Scene Separation", { mode: "BACKGROUND", learnRate: 0.02 })],
    category: "Motion",
  },
  {
    name: "Virtual Greenscreen",
    desc: "Remove static background, keep only moving foreground",
    filters: [f("Scene Separation", { mode: "FOREGROUND", background: "TRANSPARENT" })],
    category: "Motion",
  },
  {
    name: "Censored",
    desc: "Moving areas become pixelated blocks",
    filters: [f("Motion pixelate"), f("Sharpen")],
    category: "Motion",
  },
  {
    name: "Infinite Tunnel",
    desc: "The picture falls into itself, turning as it goes",
    filters: [
      f("Levels", { blackPoint: 15, whitePoint: 225 }),
      f("Video feedback", { zoom: 1.06, rotation: 3, mix: 0.8, colorShift: 14 }),
      f("Levels", { blackPoint: 25, whitePoint: 210 }),
    ],
    category: "Motion",
  },
  {
    name: "Turing Coral",
    desc: "Outlines grow into a maze",
    filters: [f("Reaction-Diffusion", { preset: "LABYRINTH", mode: "DIVERGE", steps: 20 })],
    category: "Motion",
  },
  {
    name: "Cellular Life",
    desc: "Conway's Game of Life with neon-glowing cell boundaries",
    filters: [f("Cellular automata"), f("Edge glow"), f("Bloom")],
    category: "Motion",
  },
];

export const PRESET_CATEGORIES = [...new Set(CHAIN_PRESETS.map((preset) => preset.category))];

export const buildPresetSignatureMap = (resolveDefaults?: DefaultsResolver) =>
  new Map(
    CHAIN_PRESETS.map(
      (preset) => [getPresetSignature(preset.filters, resolveDefaults), preset] as const,
    ),
  );
