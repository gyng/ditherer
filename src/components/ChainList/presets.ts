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
  /** Never changes, so that favorites and pads find their look. The name may. */
  id: string;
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
    id: "amber-terminal",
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
    id: "gameboy-screen",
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
    id: "steady-handheld",
    name: "Steady Handheld",
    desc: "Four greens whose dots move along with the video",
    filters: [
      f("Stable Dither", { pattern: "BAYER_4X4", scale: 2, palette: inColors(THEMES.GAMEBOY) }),
    ],
    category: "Pixels & Dither",
  },
  {
    id: "greenboy",
    name: "Greenboy",
    desc: "Muted greens of an aged handheld screen",
    filters: [
      f("Ordered", { thresholdMap: "BAYER_8X8", palette: inColors(THEMES.FALLWELL_GREENBOY) }),
    ],
    category: "Pixels & Dither",
  },
  {
    id: "rose-handheld",
    name: "Rose Handheld",
    desc: "Plum, sea blue and lime on a tiny screen",
    filters: [
      f("Pixelate", { scale: 0.33 }),
      f("Ordered", { thresholdMap: "BAYER_4X4", palette: inColors(THEMES.KIROKAZE_GAMEBOY) }),
    ],
    category: "Pixels & Dither",
  },
  {
    id: "pico-8-demake",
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
    id: "sweetie-sprites",
    name: "Sweetie Sprites",
    desc: "Soft pixels in the 16 colors of Sweetie 16",
    filters: [
      f("Pixelate", { scale: 0.33 }),
      f("Ordered", { thresholdMap: "BAYER_4X4", palette: inColors(THEMES.SWEETIE_16) }),
    ],
    category: "Pixels & Dither",
  },
  {
    id: "endesga-quest",
    name: "Endesga Quest",
    desc: "Vivid pixels, as in an indie adventure game",
    filters: [
      f("Pixelate", { scale: 0.33 }),
      f("Ordered", { thresholdMap: "BAYER_4X4", palette: inColors(THEMES.ENDESGA_32) }),
    ],
    category: "Pixels & Dither",
  },
  {
    id: "sunset-sea",
    name: "Sunset Sea",
    desc: "Eight colors from a dark sea to a peach sky",
    filters: [
      f("Pixelate", { scale: 0.33 }),
      f("Ordered", { thresholdMap: "BAYER_4X4", palette: inColors(THEMES.SLSO8) }),
    ],
    category: "Pixels & Dither",
  },
  {
    id: "lantern-dungeon",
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
    id: "vaporwave-dither",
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
    id: "synthwave-dither",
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
    id: "blue-hour-dither",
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
    id: "de-stijl-dither",
    name: "De Stijl Dither",
    desc: "Red, blue and yellow with black and white, after Mondrian",
    filters: [f("Atkinson", { palette: inColors(THEMES.MONDRIAN) })],
    category: "Pixels & Dither",
  },
  {
    id: "cga-adventure",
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
    id: "windows-16-color",
    name: "Windows 16-color",
    desc: "A 4×4 pattern in the 16 colors of early Windows",
    filters: [f("Ordered", { thresholdMap: "BAYER_4X4", palette: inColors(THEMES.CGA) })],
    category: "Pixels & Dither",
  },
  {
    id: "macintosh-ii",
    name: "Macintosh II",
    desc: "The 16 colors of the first color Macintosh, dithered with Atkinson",
    filters: [f("Atkinson", { palette: inColors(THEMES.MAC2) })],
    category: "Pixels & Dither",
  },
  {
    id: "classic-macintosh",
    name: "Classic Macintosh",
    desc: "Crisp black-and-white Atkinson dithering, as on the first Macintosh",
    filters: [f("Grayscale"), f("Atkinson", { palette: BLACK_AND_WHITE })],
    category: "Pixels & Dither",
  },
  {
    id: "steady-one-bit",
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
    id: "ditherpunk-blue-noise",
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
    id: "ditherpunk-detective",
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
    id: "obra-hybrid",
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
    id: "median-palette",
    name: "Median Palette",
    desc: "Reduced to a few colors chosen from the picture",
    filters: [f("Median Cut", { levels: 6, colorMode: "LAB", adaptMode: "AVERAGE" })],
    category: "Pixels & Dither",
  },
  {
    id: "pixel-art",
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
    id: "hex-world",
    name: "Hex World",
    desc: "Six-sided pixels, small enough to keep the picture",
    filters: [f("Hex pixelate", { cellSize: 8 }), f("Bloom", { threshold: 200, strength: 0.4 })],
    category: "Pixels & Dither",
  },
  {
    id: "triangle-world",
    name: "Triangle World",
    desc: "The picture cut into small triangles",
    filters: [f("Triangle pixelate", { cellSize: 9 }), f("Sharpen", { strength: 0.7 })],
    category: "Pixels & Dither",
  },
  {
    id: "risograph",
    name: "Risograph",
    desc: "Multi-layer spot color separation with misregistration and grain",
    filters: [f("Risograph"), f("Film grain"), f("Sharpen")],
    category: "Print & Ink",
  },
  {
    id: "zine-page",
    name: "Zine Page",
    desc: "Two ink colors, slipped plates and paper grain",
    filters: [
      f("Levels", { gamma: 1.15 }),
      f("Risograph", { layers: 2, misregistration: 3, grain: 0.4 }),
      f("Paper Texture", { strength: 0.4 }),
    ],
    category: "Print & Ink",
  },
  {
    id: "matchbox",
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
    id: "protest-poster",
    name: "Protest Poster",
    desc: "Bold stamped silhouette on warm paper with rough edges",
    filters: [f("Stamp"), f("Sharpen")],
    category: "Print & Ink",
  },
  {
    id: "pop-art",
    name: "Pop Art",
    desc: "Ben-Day dots, loud colors and thick ink lines",
    filters: [
      f("Pop art", { dotSize: 4, levels: 3, saturationBoost: 2.4 }),
      f("Anime Ink Lines", { colorTrace: 0, overlayMix: 1 }),
    ],
    category: "Print & Ink",
  },
  {
    id: "duotone-poster",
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
    id: "gradient-remap",
    name: "Gradient Remap",
    desc: "Map luminance to a custom color gradient with soft glow",
    filters: [f("Grayscale"), f("Gradient map"), f("Bloom")],
    category: "Print & Ink",
  },
  {
    id: "street-corner",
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
    id: "newsprint",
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
    id: "midnight-halftone",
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
    id: "misprint",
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
    id: "copper-plate",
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
    id: "currency-engraving",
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
    id: "woodblock-print",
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
    id: "classical-hatching",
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
    id: "ink-flow-study",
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
    id: "ink-spread",
    name: "Ink Spread",
    desc: "Cheap paper stock with dark regions bleeding into the fibers",
    filters: [f("Ink Bleed"), f("Sharpen")],
    category: "Print & Ink",
  },
  {
    id: "cyanotype",
    name: "Cyanotype",
    desc: "A sun print in Prussian blue on grainy paper",
    filters: [
      f("Levels", { gamma: 1.35, whitePoint: 225 }),
      f("Cyanotype", { contrast: 1.6, wash: 0.5 }),
    ],
    category: "Print & Ink",
  },
  {
    id: "blueprint",
    name: "Blueprint",
    desc: "White lines on deep blue paper",
    filters: [f("Line art", { sigma: 0.5, k: 3 }), f("Cyanotype", { invert: true, contrast: 1.8 })],
    category: "Print & Ink",
  },
  {
    id: "touring-map",
    name: "Touring Map",
    desc: "A British one-inch map of the 1920s, with orange contours and green woods",
    filters: [f("Survey Map", { style: "POPULAR", grid: true })],
    category: "Print & Ink",
  },
  {
    id: "old-survey",
    name: "Old Survey",
    desc: "The hills in engraved hachures, as on the first one-inch maps",
    filters: [f("Survey Map", { style: "ENGRAVED", smooth: 8, spacing: 11, age: 0.5 })],
    category: "Print & Ink",
  },
  {
    id: "layered-highlands",
    name: "Layered Highlands",
    desc: "Green valleys, brown hills and white peaks, layer by layer",
    filters: [f("Survey Map", { style: "LAYERS", contours: 12, smooth: 8 })],
    category: "Print & Ink",
  },
  {
    id: "alpine-relief",
    name: "Alpine Relief",
    desc: "Mountains shaded in the Swiss manner, with cool shadows",
    filters: [f("Survey Map", { style: "SWISS", smooth: 9, relief: 1, woods: 0 })],
    category: "Print & Ink",
  },
  {
    id: "quadrangle-sheet",
    name: "Quadrangle Sheet",
    desc: "An American topographic sheet with brown contours",
    filters: [f("Survey Map", { style: "QUADRANGLE", contours: 20 })],
    category: "Print & Ink",
  },
  {
    id: "lit-contours",
    name: "Lit Contours",
    desc: "Tanaka's contours: white toward the light, black away from it",
    filters: [f("Survey Map", { style: "TANAKA", contours: 18, smooth: 8, water: 0 })],
    category: "Print & Ink",
  },
  {
    id: "harbor-chart",
    name: "Harbor Chart",
    desc: "The dark parts as sea, with shoals, tidal flats and depth lines",
    filters: [f("Survey Map", { style: "CHART", water: 0.42, smooth: 8 })],
    category: "Print & Ink",
  },
  {
    id: "strata-of-1815",
    name: "Strata of 1815",
    desc: "Rock beds in graded washes, after the first geological map of Britain",
    filters: [f("Survey Map", { style: "GEOLOGY", smooth: 10, age: 0.45 })],
    category: "Print & Ink",
  },
  {
    id: "photogravure",
    name: "Photogravure",
    desc: "Deep, velvety blacks from a grained copper plate, with its mark in the paper",
    filters: [f("Fine Print", { margin: true })],
    category: "Print & Ink",
  },
  {
    id: "picture-weekly",
    name: "Picture Weekly",
    desc: "Brown rotogravure from an illustrated magazine",
    filters: [
      f("Fine Print", { process: "ROTOGRAVURE", ink: [70, 42, 28], paper: [236, 224, 198] }),
    ],
    category: "Print & Ink",
  },
  {
    id: "collotype-postcard",
    name: "Collotype Postcard",
    desc: "Hand-tinted color over the wrinkled grain of gelatin",
    filters: [
      f("Fine Print", { process: "COLLOTYPE", color: 0.55, grain: 1.5, ink: [48, 44, 46] }),
    ],
    category: "Print & Ink",
  },
  {
    id: "trade-card",
    name: "Trade Card",
    desc: "Victorian color lithography, stippled with crayon from many stones",
    filters: [
      f("Kuwahara", { radius: 3 }),
      f("Fine Print", {
        process: "LITHOGRAPH",
        color: 0.8,
        grain: 1,
        contrast: 0.85,
        ink: [58, 38, 30],
        paper: [243, 230, 203],
      }),
    ],
    category: "Print & Ink",
  },
  {
    id: "aquatint",
    name: "Aquatint",
    desc: "A few tones bitten into copper, in warm black",
    filters: [f("Fine Print", { process: "AQUATINT", bites: 4, margin: true, ink: [44, 30, 24] })],
    category: "Print & Ink",
  },
  {
    id: "magazine-page",
    name: "Magazine Page",
    desc: "Four real process inks, whose dots form the rosettes of offset printing",
    filters: [
      f("CMYK halftone", {
        dotSize: 5,
        dotShape: "EUCLIDEAN",
        inks: "PROCESS",
        gain: 0.12,
        black: 0.5,
      }),
    ],
    category: "Print & Ink",
  },
  {
    id: "sunday-comics",
    name: "Sunday Comics",
    desc: "Dull inks on newsprint, with the plates a little apart",
    filters: [
      f("Kuwahara", { radius: 4 }),
      f("CMYK halftone", {
        dotSize: 5,
        inks: "NEWSPRINT",
        gain: 0.1,
        black: 0.9,
        misregister: 1.5,
        paperColor: [226, 216, 192],
      }),
    ],
    category: "Print & Ink",
  },
  {
    id: "one-ink-poster",
    name: "One-Ink Poster",
    desc: "One dark ink in a coarse elliptical screen",
    filters: [
      f("CMYK halftone", {
        dotSize: 7,
        inks: "SINGLE",
        dotShape: "ELLIPTICAL",
        inkColor: [122, 30, 34],
        paperColor: [240, 226, 198],
      }),
    ],
    category: "Print & Ink",
  },
  {
    id: "swelling-lines",
    name: "Swelling Lines",
    desc: "One line screen that swells along every edge",
    filters: [f("Halftone Line", { sharp: true, baseAngle: 30, inkColor: [24, 44, 84] })],
    category: "Print & Ink",
  },
  {
    id: "ravenna",
    name: "Ravenna",
    desc: "Glass and gold stones that catch the light of candles",
    filters: [f("Byzantine Mosaic", { size: 8 })],
    category: "Paint & Craft",
  },
  {
    id: "de-stijl",
    name: "De Stijl",
    desc: "Upright planes of primary color between black lines",
    filters: [f("Neoplastic Grid")],
    category: "Paint & Craft",
  },
  {
    id: "broadway-grid",
    name: "Broadway Grid",
    desc: "Small, busy planes with colored lines, in a city rhythm",
    filters: [
      f("Neoplastic Grid", {
        smallest: 14,
        plain: 0.12,
        line: 3,
        color: 0.5,
        black: [226, 178, 40],
        white: [240, 238, 228],
      }),
    ],
    category: "Paint & Craft",
  },
  {
    id: "the-great-wave",
    name: "The Great Wave",
    desc: "Woodblock flats in Prussian blue, indigo and buff",
    filters: [
      f("Ukiyo-e", {
        palette: inColors([
          [241, 233, 210],
          [227, 211, 174],
          [201, 191, 166],
          [169, 191, 196],
          [108, 149, 171],
          [47, 102, 144],
          [31, 63, 102],
          [27, 42, 68],
          [185, 139, 90],
        ]),
      }),
    ],
    category: "Paint & Craft",
  },
  {
    id: "national-park",
    name: "National Park",
    desc: "Flat screens of dusk, pine and canyon, as on posters of the 1930s",
    filters: [
      f("Kuwahara", { radius: 6 }),
      f("Quantize (No dithering)", {
        palette: inColors([
          [243, 231, 198],
          [240, 182, 90],
          [219, 122, 60],
          [168, 69, 46],
          [107, 58, 46],
          [143, 169, 160],
          [63, 111, 106],
          [43, 74, 58],
          [126, 147, 181],
          [47, 68, 112],
          [30, 33, 48],
        ]),
      }),
    ],
    category: "Paint & Craft",
  },
  {
    id: "painted-cave",
    name: "Painted Cave",
    desc: "Ochre and soot on a pale stone wall",
    filters: [
      f("Fresco", {
        palette: inColors([
          [239, 227, 204],
          [217, 191, 148],
          [209, 154, 63],
          [185, 101, 47],
          [142, 59, 34],
          [91, 42, 30],
          [74, 59, 48],
          [30, 26, 24],
        ]),
      }),
    ],
    category: "Paint & Craft",
  },
  {
    id: "red-figure-greek",
    name: "Red Figure Greek",
    desc: "The four earths of Greek painters",
    filters: [
      f("Kuwahara", { radius: 5 }),
      f("Ordered", {
        palette: inColors([
          [240, 234, 220],
          [216, 190, 140],
          [194, 147, 63],
          [166, 90, 51],
          [138, 51, 36],
          [185, 134, 116],
          [110, 106, 102],
          [74, 42, 34],
          [29, 26, 25],
        ]),
      }),
    ],
    category: "Paint & Craft",
  },
  {
    id: "starch-plate",
    name: "Starch Plate",
    desc: "A color photo of 1907, seen through dyed grains of starch",
    filters: [f("Autochrome"), f("Vignette")],
    category: "Film & Photo",
  },
  {
    id: "super-8-summer",
    name: "Super 8 Summer",
    desc: "A home movie on tiny film, with coarse grain that never sits still",
    filters: [f("Film Stock", { stock: "CLASSIC_SLIDE", format: "S8" }), f("Projection film")],
    category: "Film & Photo",
  },
  {
    id: "pushed-street-film",
    name: "Pushed Street Film",
    desc: "Black and white 400 film, developed for longer: hard contrast and rough grain",
    filters: [f("Film Stock", { stock: "BW_400", contrast: 1.4, grain: 2.5, exposure: -0.3 })],
    category: "Film & Photo",
  },
  {
    id: "lamp-film-at-night",
    name: "Lamp Film at Night",
    desc: "Movie film without its backing, so every light has a red ring",
    filters: [f("Film Stock", { stock: "TUNGSTEN", halation: 1.6 })],
    category: "Film & Photo",
  },
  {
    id: "pocket-digicam-2003",
    name: "Pocket Digicam 2003",
    desc: "A small CCD at a party: clipped lights, hard edges and hot color",
    filters: [f("CCD Camera", { iso: 400, punch: 1 }), f("JPEG artifact")],
    category: "Film & Photo",
  },
  {
    id: "tin-portrait",
    name: "Tin Portrait",
    desc: "A tintype from a fairground booth: pale blue eyes, dark red lips and poured edges",
    filters: [f("Wet Plate", { mirror: true })],
    category: "Film & Photo",
  },
  {
    id: "album-of-1865",
    name: "Album of 1865",
    desc: "A brown albumen print from a glass negative, with a white sky",
    filters: [f("Wet Plate", { plate: "ALBUMEN", contrast: 0.9, flaws: 0.3 })],
    category: "Film & Photo",
  },
  {
    id: "enamel-sign",
    name: "Enamel Sign",
    desc: "Cobalt, oxblood and cream, fired on iron around 1905",
    filters: [
      f("Kuwahara"),
      f("Quantize (No dithering)", { palette: inColors(THEMES.ENAMEL_SIGNS) }),
      f("Anime Ink Lines", { colorTrace: 0, overlayMix: 1 }),
    ],
    category: "Print & Ink",
  },
  {
    id: "recruiting-poster",
    name: "Recruiting Poster",
    desc: "A lithograph of 1917 in red, navy and khaki",
    filters: [
      f("Kuwahara"),
      f("Quantize (No dithering)", { palette: inColors(THEMES.RECRUITING_POSTER) }),
      f("Paper Texture"),
    ],
    category: "Print & Ink",
  },
  {
    id: "silent-picture",
    name: "Silent Picture",
    desc: "A flickering, tinted reel of the 1910s",
    filters: [
      f("Gradient map", {
        color1: [20, 12, 6],
        color2: [150, 112, 66],
        color3: [255, 240, 208],
        mix: 1,
      }),
      f("Projection film"),
    ],
    category: "Film & Photo",
  },
  {
    id: "ballroom-fans",
    name: "Ballroom Fans",
    desc: "Gold fans on black and jade, as in a hotel of 1927",
    filters: [f("Retro Pattern", { style: "FANS" })],
    category: "Print & Ink",
  },
  {
    id: "constructivist",
    name: "Constructivist",
    desc: "Red and black on cheap paper",
    filters: [
      f("Grayscale"),
      f("Levels", { blackPoint: 70, whitePoint: 185 }),
      f("Posterize", { levels: 3 }),
      f("Gradient map", {
        color1: [17, 17, 17],
        color2: [200, 40, 30],
        color3: [239, 230, 207],
        mix: 1,
      }),
      f("Paper Texture"),
    ],
    category: "Print & Ink",
  },
  {
    id: "ocean-liner",
    name: "Ocean Liner",
    desc: "Smooth planes of a travel poster of 1935",
    filters: [
      f("Kuwahara"),
      f("Quantize (No dithering)", { palette: inColors(THEMES.OCEAN_LINER) }),
      f("Film grain", { amount: 0.08 }),
    ],
    category: "Print & Ink",
  },
  {
    id: "pulp-cover",
    name: "Pulp Cover",
    desc: "Lurid newsstand colors and coarse dots of the 1940s",
    filters: [
      f("Kuwahara"),
      f("Quantize (No dithering)", { palette: inColors(THEMES.PULP_COVER) }),
      f("Anime Ink Lines", { colorTrace: 0, overlayMix: 1 }),
      f("CMYK halftone", { dotSize: 4, inks: "NEWSPRINT", dotShape: "EUCLIDEAN", gain: 0.1 }),
    ],
    category: "Print & Ink",
  },
  {
    id: "newsreel",
    name: "Newsreel",
    desc: "Hard gray light from a cinema of 1944",
    filters: [f("Grayscale"), f("CLAHE", { clipLimit: 2 }), f("Projection film", { warmth: 0 })],
    category: "Film & Photo",
  },
  {
    id: "diner-counter",
    name: "Diner Counter",
    desc: "Boomerangs on pastel laminate",
    filters: [f("Retro Pattern", { style: "BOOMERANG" })],
    category: "Print & Ink",
  },
  {
    id: "drive-in-3d",
    name: "Drive-In 3D",
    desc: "Red and cyan, for paper glasses in 1953",
    filters: [f("Anaglyph 3D"), f("Film grain")],
    category: "Film & Photo",
  },
  {
    id: "op-art",
    name: "Op Art",
    desc: "Black and white bands that will not keep still",
    filters: [f("Retro Pattern", { style: "OPART", size: 10 })],
    category: "Print & Ink",
  },
  {
    id: "ballroom-poster-1967",
    name: "Ballroom Poster 1967",
    desc: "Colors that vibrate against each other",
    filters: [
      f("Kuwahara"),
      f("Quantize (No dithering)", { palette: inColors(THEMES.FILLMORE_POSTER) }),
      f("Smudge"),
    ],
    category: "Print & Ink",
  },
  {
    id: "live-from-the-moon",
    name: "Live from the Moon",
    desc: "The slow-scan broadcast of 1969",
    filters: [f("Apollo Slow-Scan TV")],
    category: "Screens & Cameras",
  },
  {
    id: "seventies-wallpaper",
    name: "Seventies Wallpaper",
    desc: "Nested squares in orange, gold and brown",
    filters: [f("Retro Pattern", { style: "WALLPAPER", size: 9, contrast: 1.6 })],
    category: "Print & Ink",
  },
  {
    id: "supergraphic",
    name: "Supergraphic",
    desc: "Flat rust, orange and gold, as wide as a wall",
    filters: [
      f("Kuwahara"),
      f("Quantize (No dithering)", { palette: inColors(THEMES.SUPERGRAPHIC) }),
    ],
    category: "Print & Ink",
  },
  {
    id: "low-poly",
    name: "Low Poly",
    desc: "Triangles, as on every wallpaper of 2014",
    filters: [f("Delaunay triangulation")],
    category: "Paint & Craft",
  },
  {
    id: "flat-interface",
    name: "Flat Interface",
    desc: "Turquoise, amethyst and coral without a single shadow",
    filters: [
      f("Kuwahara"),
      f("Quantize (No dithering)", { palette: inColors(THEMES.FLAT_INTERFACE) }),
    ],
    category: "Print & Ink",
  },
  {
    id: "streaming-duotone",
    name: "Streaming Duotone",
    desc: "Two loud inks from a playlist cover of 2016",
    filters: [
      f("Gradient map", {
        color1: [32, 10, 110],
        color2: [214, 40, 120],
        color3: [160, 255, 150],
        mix: 1,
      }),
    ],
    category: "Print & Ink",
  },
  {
    id: "grainy-gradient",
    name: "Grainy Gradient",
    desc: "Blurred fields of color under fine grain",
    filters: [
      f("Gaussian blur", { sigma: 20 }),
      f("Gradient map", {
        color1: [27, 15, 59],
        color2: [255, 93, 108],
        color3: [191, 227, 255],
        mix: 0.8,
      }),
      f("Film grain", { amount: 0.25 }),
    ],
    category: "Print & Ink",
  },
  {
    id: "pink-highways",
    name: "Pink Highways",
    desc: "A pop city map with pink motorways, squiggled parks and zigzag water",
    filters: [f("City Map")],
    category: "Print & Ink",
  },
  {
    id: "neon-city-map",
    name: "Neon City Map",
    desc: "Hot pink streets glow on violet black, beside cyan water",
    filters: [
      f("City Map", { style: "NEON" }),
      f("Bloom", { threshold: 150, strength: 0.45, radius: 10 }),
    ],
    category: "Print & Ink",
  },
  {
    id: "neon-contours",
    name: "Neon Contours",
    desc: "A pink contour map on a dark screen of the 1980s",
    filters: [
      f("Survey Map", { style: "NEON", smooth: 12 }),
      f("Bloom", { threshold: 140, strength: 0.5, radius: 8 }),
    ],
    category: "Print & Ink",
  },
  {
    id: "beach-town-map",
    name: "Beach Town Map",
    desc: "Pink blocks, turquoise water and white roads",
    filters: [f("City Map", { style: "BEACH", water: 0.35 })],
    category: "Print & Ink",
  },
  {
    id: "glovebox-atlas",
    name: "Glovebox Atlas",
    desc: "A street atlas of the 1990s, folded once too often",
    filters: [f("City Map", { style: "ATLAS" }), f("Folded Poster", { wear: 0.35, age: 0.15 })],
    category: "Print & Ink",
  },
  {
    id: "printed-directions",
    name: "Printed Directions",
    desc: "An early web map, as you took it to the car",
    filters: [f("City Map", { style: "WEB" }), f("JPEG artifact")],
    category: "Print & Ink",
  },
  {
    id: "eighties-laminate",
    name: "Eighties Laminate",
    desc: "Squiggles, dots and stripes from a loud Milan kitchen",
    filters: [f("Retro Pattern")],
    category: "Print & Ink",
  },
  {
    id: "paper-cup",
    name: "Paper Cup",
    desc: "Teal brush and purple scribble, as on every cup of 1992",
    filters: [f("Retro Pattern", { style: "CUP", size: 26 })],
    category: "Print & Ink",
  },
  {
    id: "arcade-carpet",
    name: "Arcade Carpet",
    desc: "Fluorescent shapes under the black light of a bowling alley",
    filters: [
      f("Retro Pattern", { style: "CARPET", size: 22 }),
      f("Bloom", { threshold: 150, strength: 0.4, radius: 6 }),
    ],
    category: "Print & Ink",
  },
  {
    id: "rave-flyer",
    name: "Rave Flyer",
    desc: "A photocopied flyer on smiley yellow paper",
    filters: [
      f("Photocopier", { contrast: 2 }),
      f("Gradient map", { color1: [10, 10, 10], color2: [255, 90, 0], color3: [255, 230, 0] }),
    ],
    category: "Print & Ink",
  },
  {
    id: "beachfront-dusk",
    name: "Beachfront Dusk",
    desc: "Violet shadows, flamingo light and a peach sky",
    filters: [
      f("Gradient map", {
        color1: [28, 14, 66],
        color2: [240, 72, 142],
        color3: [255, 222, 170],
        mix: 0.85,
      }),
      f("Bloom", { threshold: 170, strength: 0.5, radius: 14 }),
      f("Scanline"),
    ],
    category: "Film & Photo",
  },
  {
    id: "cable-cartoon",
    name: "Cable Cartoon",
    desc: "Slime green, orange and purple with thick outlines",
    filters: [
      f("Kuwahara"),
      f("Quantize (No dithering)", { palette: inColors(THEMES.CARTOON_SLIME) }),
      f("Anime Ink Lines", { colorTrace: 0, overlayMix: 1 }),
    ],
    category: "Print & Ink",
  },
  {
    id: "coffeehouse-mural",
    name: "Coffeehouse Mural",
    desc: "Earthy woodcut in the taste of a coffee bar of 1995",
    filters: [
      f("Kuwahara"),
      f("Quantize (No dithering)", { palette: inColors(THEMES.COFFEEHOUSE) }),
      f("Anime Ink Lines", { colorTrace: 0, overlayMix: 1 }),
      f("Paper Texture"),
    ],
    category: "Print & Ink",
  },
  {
    id: "late-night-lounge",
    name: "Late Night Lounge",
    desc: "Cool cyan haze, like a trip-hop video of 1998",
    filters: [
      f("Gradient map", {
        color1: [8, 26, 40],
        color2: [84, 146, 156],
        color3: [240, 252, 240],
        mix: 0.8,
      }),
      f("Orton"),
      f("Film grain"),
    ],
    category: "Film & Photo",
  },
  {
    id: "silhouette-poster",
    name: "Silhouette Poster",
    desc: "A black figure on flat lime, as on bus stops of 2004",
    filters: [
      f("Gaussian blur", { sigma: 2 }),
      f("Stamp", {
        threshold: 110,
        roughness: 0,
        inkColor: [8, 8, 8],
        paperColor: [151, 215, 0],
      }),
    ],
    category: "Print & Ink",
  },
  {
    id: "party-photo-2006",
    name: "Party Photo 2006",
    desc: "Point-and-shoot flash, hard shadows and hot color",
    filters: [f("Digicam Flash"), f("Color shift", { saturation: 0.25 }), f("JPEG artifact")],
    category: "Film & Photo",
  },
  {
    id: "fresh-glass-desktop",
    name: "Fresh Glass Desktop",
    desc: "Sky blue and grass green under a drop of clear glass",
    filters: [
      f("Gradient map", {
        color1: [10, 70, 40],
        color2: [40, 160, 226],
        color3: [250, 255, 255],
        mix: 0.55,
      }),
      f("Bloom", { threshold: 170, strength: 0.4, radius: 16 }),
      f("Liquid Glass"),
    ],
    category: "Glass & Warp",
  },
  {
    id: "topographic-map",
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
    id: "photocopier",
    name: "Photocopier",
    desc: "A copy of a copy: harsh, speckled and worn",
    filters: [
      f("CLAHE", { clipLimit: 2 }),
      f("Photocopier", { contrast: 2.4, edgeDarken: 0.7, speckle: 0.25, generationLoss: 0.6 }),
    ],
    category: "Print & Ink",
  },
  {
    id: "fax-machine",
    name: "Fax Machine",
    desc: "Thermal fax output — binary with scan artifacts and speckle",
    filters: [f("Fax machine"), f("Film grain"), f("Sharpen")],
    category: "Print & Ink",
  },
  {
    id: "receipt-printer",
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
    id: "dot-matrix-printer",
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
    id: "old-master",
    name: "Old Master",
    desc: "Oil on canvas, dark at the corners",
    filters: [f("Brush Strokes", { size: 12, detail: 0.85, vary: 0.25 }), f("Vignette")],
    category: "Paint & Craft",
  },
  {
    id: "summer-in-arles",
    name: "Summer in Arles",
    desc: "Thick yellow and blue under a hot sun",
    filters: [f("Starry Swirls", { size: 10, color: 0.85, relief: 0.6 })],
    category: "Paint & Craft",
  },
  {
    id: "sunday-afternoon",
    name: "Sunday Afternoon",
    desc: "A park by the river, all in dots",
    filters: [f("Pointillism", { size: 5, divide: 0.6 })],
    category: "Paint & Craft",
  },
  {
    id: "travel-journal",
    name: "Travel Journal",
    desc: "Quick washes on a torn page",
    filters: [f("Watercolor", { size: 6, water: 0.65 })],
    category: "Paint & Craft",
  },
  {
    id: "watercolor",
    name: "Watercolor",
    desc: "Loose washes of color on rough paper",
    filters: [f("Kuwahara", { radius: 6 }), f("Paper Texture", { strength: 0.8 })],
    category: "Paint & Craft",
  },
  {
    id: "floating-world",
    name: "Floating World",
    desc: "A print from old Edo",
    filters: [f("Ukiyo-e", { sky: 0.8, grain: 0.6 }), f("Paper Texture")],
    category: "Paint & Craft",
  },
  {
    id: "golden-phase",
    name: "Golden Phase",
    desc: "Painted faces in a field of gold",
    filters: [f("Gold Leaf", { where: "DARK", amount: 0.42, pattern: 0.8 })],
    category: "Paint & Craft",
  },
  {
    id: "villa-wall",
    name: "Villa Wall",
    desc: "Buried for two thousand years",
    filters: [
      f("Levels", { blackPoint: 15, whitePoint: 230 }),
      f("Fresco", { flaking: 0.28, cracks: 0.5, fading: 0.45 }),
    ],
    category: "Paint & Craft",
  },
  {
    id: "paris-1911",
    name: "Paris, 1911",
    desc: "The cafe table from every side",
    filters: [
      f("CLAHE", { clipLimit: 2 }),
      f("Cubist", { planes: 10, shift: 0.3, earth: 0.75, shading: 0.6 }),
    ],
    category: "Paint & Craft",
  },
  {
    id: "sketch",
    name: "Sketch",
    desc: "Pencil strokes following edge flow with soft vignette",
    filters: [f("Pencil sketch"), f("Sharpen"), f("Vignette")],
    category: "Paint & Craft",
  },
  {
    id: "stained-glass",
    name: "Stained Glass",
    desc: "Colored glass cut along the shapes, with lead and a glow",
    filters: [
      f("Stained glass", { cellSize: 34, leadingWidth: 2 }),
      f("Bloom", { threshold: 130 }),
    ],
    category: "Paint & Craft",
  },
  {
    id: "mosaic",
    name: "Mosaic",
    desc: "Small stone tiles with grout between them",
    filters: [
      f("Mosaic tile", { tileSize: 7, groutWidth: 1, jitter: 0.6, groutColor: [92, 84, 74] }),
      f("Sharpen", { strength: 0.5 }),
    ],
    category: "Paint & Craft",
  },
  {
    id: "crystal-poster",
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
    id: "embroidery-hoop",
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
    id: "wallpaper-square",
    name: "Wallpaper (Square)",
    desc: "A repeating pattern of mirrored squares",
    filters: [f("Wallpaper Tiling", { group: "P4M", cellSize: 180 })],
    category: "Paint & Craft",
  },
  {
    id: "anime-cel",
    name: "Anime Cel",
    desc: "Flat cel paint with crisp shadows and clean ink",
    filters: [f("Anime Tone Bands"), f("Anime Color Grade", { mix: 0.7 }), f("Anime Ink Lines")],
    category: "Anime & Manga",
  },
  {
    id: "nineties-cel",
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
    id: "anime-background",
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
    id: "soft-anime-paint",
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
    id: "golden-hour-anime",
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
    id: "blue-hour-anime",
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
    id: "neon-city-anime",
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
    id: "night-city",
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
    id: "magical-girl",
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
    id: "manga-page",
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
    id: "weekly-manga",
    name: "Weekly Manga",
    desc: "A page in five panels on cheap paper",
    filters: [f("Manga Page", { layout: "FIVE", dots: 4 }), f("Paper Texture")],
    category: "Anime & Manga",
  },
  {
    id: "final-blow",
    name: "Final Blow",
    desc: "An impact frame with black rush lines",
    filters: [f("Speed Lines", { impact: "FLASH", ink: [0, 0, 0], clear: 0.5, count: 160 })],
    category: "Anime & Manga",
  },
  // Top LUT-based packs — one halation showcase, two film stocks, one
  // saturated landscape, one cinematic look. The full LUT list is still
  // available as a single-filter option inside the LUT filter itself.
  {
    id: "cinestill-800t",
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
    id: "kodak-portra",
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
    id: "kodak-tri-x-b-w",
    name: "Kodak Tri-X B&W",
    desc: "Punchy Kodak Tri-X B&W film with grain and vignette",
    filters: [f("LUT", { preset: "TRIX_BW" }), f("Film grain"), f("Vignette")],
    category: "Film & Photo",
  },
  {
    id: "fuji-velvia-landscape",
    name: "Fuji Velvia Landscape",
    desc: "Ultra-saturated Fuji Velvia slide-film landscape grade with sharpening",
    filters: [f("LUT", { preset: "VELVIA" }), f("Sharpen")],
    category: "Film & Photo",
  },
  {
    id: "glorious-technicolor",
    name: "Glorious Technicolor",
    desc: "A dye-transfer print, projected",
    filters: [f("Technicolor", { dye: 0.8, contrast: 0.5 }), f("Projection film")],
    category: "Film & Photo",
  },
  {
    id: "blade-runner-2049",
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
    id: "noir",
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
    id: "vintage-photo",
    name: "Vintage Photo",
    desc: "Warm sepia toning with chemical grain and light bleed",
    filters: [f("Sepia"), f("Film grain"), f("Vignette"), f("Light leak")],
    category: "Film & Photo",
  },
  {
    id: "polaroid",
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
    id: "daguerreotype",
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
    id: "infrared-film",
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
    id: "holiday-slides",
    name: "Holiday Slides",
    desc: "A faded slide from the attic",
    filters: [f("Slide Projector", { film: "FADED", dust: 0.6, focus: 1.6 }), f("Film grain")],
    category: "Film & Photo",
  },
  {
    id: "film-projector",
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
    id: "teenage-bedroom",
    name: "Teenage Bedroom",
    desc: "A poster that moved house a few times",
    filters: [f("Technicolor"), f("Folded Poster", { wear: 0.7, age: 0.7 })],
    category: "Film & Photo",
  },
  {
    id: "dream-sequence",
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
    id: "miniature-world",
    name: "Miniature World",
    desc: "Fake tilt-shift diorama — selective focus makes scenes look tiny",
    filters: [
      f("Levels", { blackPoint: 10, whitePoint: 235 }),
      f("Tilt shift", { focusWidth: 0.2, blurAmount: 6, saturationBoost: 0.45 }),
    ],
    category: "Film & Photo",
  },
  {
    id: "red-coat",
    name: "Red Coat",
    desc: "Keep one accent hue vivid while the rest turns gray",
    filters: [
      f("Color threshold", { hueCenter: 0, hueRange: 20, saturationMin: 0.35, softness: 0.25 }),
      f("Vignette"),
    ],
    category: "Film & Photo",
  },
  {
    id: "hdr-tone-map",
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
    id: "mavica-photo",
    name: "Mavica Photo",
    desc: "Sony Mavica floppy-disk camera with CCD highlight smear, heavy JPEG, and sensor grain",
    filters: [
      f("CCD Charge Smear", { threshold: 0.86, strength: 0.55 }),
      f("Mavica FD7"),
      f("JPEG artifact"),
      f("Film grain"),
    ],
    category: "Film & Photo",
  },
  {
    id: "lamp-in-the-dark",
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
    id: "candlelight",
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
    id: "moonlit-night",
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
    id: "neon-sides",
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
    id: "neon",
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
    id: "liquid-gold",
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
    id: "liquid-chrome",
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
    id: "candy-shell",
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
    id: "saturday-night",
    name: "Saturday Night",
    desc: "A mirror ball over the crowd",
    filters: [f("Mirror Ball", { size: 0.6, spots: 1, dim: 0.85 }), f("Bloom")],
    category: "Light & Depth",
  },
  {
    id: "block-world",
    name: "Block World",
    desc: "The picture as hills of blocks, as high as things are near",
    filters: [
      f("Voxel Landscape", { surface: "SHAPE", cellSize: 6, pitch: 58, yaw: 18, fog: 0.1 }),
    ],
    category: "Light & Depth",
  },
  {
    id: "embossed-metal",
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
    id: "depth-scan",
    name: "Depth Scan",
    desc: "Near glows yellow and far sinks into blue, on a worn monitor",
    filters: [f("Depth Map", { show: "HEAT", detail: 0.35 }), f("Scanline")],
    category: "Light & Depth",
  },
  {
    id: "game-texture",
    name: "Game Texture",
    desc: "Which way every surface faces, in the colors of a normal map",
    filters: [f("Normal Map", { strength: 1.6 })],
    category: "Light & Depth",
  },
  {
    id: "magic-eye",
    name: "Magic Eye",
    desc: "Look through the pattern until the shapes come out",
    filters: [f("Autostereogram", { surface: "SHAPE", pattern: "MARBLE" })],
    category: "Light & Depth",
  },
  {
    id: "retro-3d",
    name: "Retro 3D",
    desc: "Two offset pictures for red and cyan glasses",
    filters: [f("Anaglyph 3D"), f("Sharpen")],
    category: "Light & Depth",
  },
  {
    id: "retro-tv",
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
    id: "arcade-240p",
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
    id: "cyberpunk",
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
    id: "screen-photograph",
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
    id: "stadium-screen",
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
    id: "departures-hall",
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
    id: "help-me",
    name: "Help Me",
    desc: "A message from a small robot",
    filters: [f("Hologram", { glitch: 0.7 }), f("Bloom")],
    category: "Screens & Cameras",
  },
  {
    id: "matrix",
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
    id: "tempest-tubes",
    name: "Tempest Tubes",
    desc: "Color vector lines from the picture itself, glowing on black",
    filters: [
      f("Vector Display", { beam: "IMAGE", levels: 7, width: 1.6, glow: 1.2 }),
      f("Bloom", { threshold: 120, strength: 0.7, radius: 10 }),
    ],
    category: "Screens & Cameras",
  },
  {
    id: "storage-terminal",
    name: "Storage Terminal",
    desc: "A green screen of the 1970s that keeps every line until it flashes clean",
    filters: [f("Storage Tube")],
    category: "Screens & Cameras",
  },
  {
    id: "phone-under-a-loupe",
    name: "Phone Under a Loupe",
    desc: "The green, red and blue dots of a phone screen, very close",
    filters: [f("LCD display", { pixelSize: 12, subpixelLayout: "DIAMOND" })],
    category: "Screens & Cameras",
  },
  {
    id: "orbital-pass",
    name: "Orbital Pass",
    desc: "The picture as land seen by radar from a satellite",
    filters: [f("Satellite Radar")],
    category: "Screens & Cameras",
  },
  {
    id: "robot-eye",
    name: "Robot Eye",
    desc: "Only what changes, as an event camera reports it",
    filters: [f("Event Camera", { colors: "DARK" })],
    category: "Motion",
  },
  {
    id: "two-color-newsreel",
    name: "Two-Color Newsreel",
    desc: "Red and green film of 1908, with colored edges on all that moves",
    filters: [f("Two-Color Cinema"), f("Film grain")],
    category: "Motion",
  },
  {
    id: "asteroids-cabinet",
    name: "Asteroids Cabinet",
    desc: "A vector arcade screen: white beam strokes, bright corners and fading trails",
    filters: [
      f("Vector Display", { levels: 3, straightness: 2, corners: 1, trail: 0.75 }),
      f("CRT emulation", { includeScanline: false, strength: 0.15 }),
    ],
    category: "Screens & Cameras",
  },
  {
    id: "radar-room",
    name: "Radar Room",
    desc: "Green beam outlines with long phosphor trails",
    filters: [
      f("Vector Display", { beam: "GREEN", levels: 5, trail: 0.9, glow: 1.1 }),
      f("Vignette"),
    ],
    category: "Screens & Cameras",
  },
  {
    id: "lo-fi-webcam",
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
    id: "security-camera",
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
    id: "surveillance",
    name: "Surveillance",
    desc: "Night vision through a round lens",
    filters: [f("Night vision", { gain: 1.6, vignette: 0.45 }), f("Scanline", { mode: "DARKEN" })],
    category: "Screens & Cameras",
  },
  {
    id: "heat-vision",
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
    id: "camera-operator",
    name: "Camera Operator",
    desc: "A film set's monitor, with focus and exposure marks",
    filters: [
      f("Bayer Sensor", { sensorNoise: 0.015, hotPixels: 0 }),
      f("Camera Monitor", { mode: "COMBINED", overlayOpacity: 0.75 }),
    ],
    category: "Screens & Cameras",
  },
  {
    id: "colorist-bay",
    name: "Colorist Bay",
    desc: "The picture with a black-glass vectorscope in the corner",
    filters: [f("Vectorscope (Black Glass)", { layout: "CORNER", size: 0.45 })],
    category: "Screens & Cameras",
  },
  {
    id: "lenticular-card",
    name: "Lenticular Card",
    desc: "A shimmering card that shifts as you tilt it",
    filters: [f("Lenticular"), f("Bloom", { threshold: 190, strength: 0.4 })],
    category: "Screens & Cameras",
  },
  {
    id: "torn-bitmap",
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
    id: "glitch-art",
    name: "Glitch Art",
    desc: "Sorted pixel streaks, split channels, shifted scan lines",
    filters: [f("Pixelsort"), f("Chromatic aberration"), f("Scan line shift"), f("JPEG artifact")],
    category: "Glitch",
  },
  {
    id: "broken-stream",
    name: "Broken Stream",
    desc: "A video call falling apart",
    filters: [f("Macroblock Smear", { damage: 0.7, drag: 1.6 }), f("Chromatic aberration")],
    category: "Glitch",
  },
  {
    id: "broadcast-failure",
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
    id: "data-corruption",
    name: "Data Corruption",
    desc: "Broken compression — smeared blocks and DCT artifacts",
    filters: [f("Glitch blocks"), f("Data bend"), f("JPEG artifact")],
    category: "Glitch",
  },
  {
    id: "bit-rot",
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
    id: "dropped-packets",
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
    id: "surveillance-dvr-failure",
    name: "Surveillance DVR Failure",
    desc: "A gray feed from a recorder that is giving up",
    filters: [f("Grayscale"), f("CRC Stripe Reject"), f("Bitplane Dropout"), f("JPEG artifact")],
    category: "Glitch",
  },
  {
    id: "vhs-pause",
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
    id: "deep-fried",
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
    id: "cracked-phone",
    name: "Cracked Phone",
    desc: "Dropped once too often",
    filters: [f("Broken Screen", { cracks: 22, lines: 0.6 })],
    category: "Glitch",
  },
  {
    id: "ghost-self-portrait",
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
    id: "liquid-droplets",
    name: "Liquid Droplets",
    desc: "Bright areas swell into clear glass that bends what is under it",
    filters: [f("Liquid Glass", { shape: "IMAGE", refraction: 1.8, smoothness: 0.7, fringe: 0.6 })],
    category: "Glass & Warp",
  },
  {
    id: "glass-tiles",
    name: "Glass Tiles",
    desc: "The picture behind a wall of thick, polished glass blocks",
    filters: [
      f("Liquid Glass", { shape: "TILES", size: 0.5, refraction: 1.6, fringe: 0.8, shine: 1.3 }),
    ],
    category: "Glass & Warp",
  },
  {
    id: "glass-sculpture",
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
    id: "bathroom-window",
    name: "Bathroom Window",
    desc: "Ribbed glass with drops on it",
    filters: [
      f("Fluted Glass", { width: 22, frost: 0.15 }),
      f("Rain on Glass", { amount: 0.4, blur: 2 }),
    ],
    category: "Glass & Warp",
  },
  {
    id: "caustic-pool",
    name: "Caustic Pool",
    desc: "The picture on the floor of a sunlit pool",
    filters: [
      f("Ripple", { amplitude: 3, wavelength: 45 }),
      f("Caustics", { intensity: 0.7, scale: 10, tint: [210, 250, 255] }),
    ],
    category: "Glass & Warp",
  },
  {
    id: "underwater",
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
    id: "kaleidoscope",
    name: "Kaleidoscope",
    desc: "Radial symmetry with prismatic color splitting and soft glow",
    filters: [f("Mirror / Kaleidoscope"), f("Chromatic aberration"), f("Bloom")],
    category: "Glass & Warp",
  },
  {
    id: "droste-spiral",
    name: "Droste Spiral",
    desc: "The picture winds into itself without end",
    filters: [f("Droste spiral", { twist: 1, rInner: 30, rOuter: 240 })],
    category: "Glass & Warp",
  },
  {
    id: "f-zero-floor",
    name: "F-Zero Floor",
    desc: "Console-racer ground plane rushing toward the horizon",
    filters: [f("Mode 7"), f("Bloom"), f("Vignette")],
    category: "Glass & Warp",
  },
  {
    id: "funhouse-mirror",
    name: "Funhouse Mirror",
    desc: "The bulge and wobble of a carnival mirror",
    filters: [
      f("Spherize", { strength: 0.8, centerY: 0.35, radius: 0.7 }),
      f("Ripple", { amplitude: 14, wavelength: 100, centerY: 0 }),
    ],
    category: "Glass & Warp",
  },
  {
    id: "fractal-flame",
    name: "Fractal Flame",
    desc: "Pulled into a glowing whirl",
    filters: [f("Fractal Flame", { variation: "SWIRL", taps: 5 }), f("Bloom")],
    category: "Glass & Warp",
  },
  {
    id: "mobius-transform",
    name: "Möbius Transform",
    desc: "Space folded around two points, with color at the edges",
    filters: [f("Möbius transform"), f("Chromatic aberration")],
    category: "Glass & Warp",
  },
  {
    id: "melt",
    name: "Melt",
    desc: "The picture runs down in long drips",
    filters: [f("Liquify", { strength: 90 }), f("Pixelsort", {})],
    category: "Glass & Warp",
  },
  {
    id: "earthquake",
    name: "Earthquake",
    desc: "Violent displacement — Perlin warping, sine waves, and shaky rows",
    filters: [f("Turbulence"), f("Wave"), f("Jitter")],
    category: "Glass & Warp",
  },
  {
    id: "pen-and-wash",
    name: "Pen and Wash",
    desc: "Loose watercolor with the drawing in pen left on top",
    filters: [f("Watercolor"), ...branch({ beside: 1, blend: "multiply" }, f("Line art"))],
    category: "Paint & Craft",
  },
  {
    id: "shadows-in-print",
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
    id: "double-exposure",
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
    id: "neon-outlines",
    name: "Neon Outlines",
    desc: "The outlines glow over a dark version of the picture",
    filters: [
      f("Brightness/Contrast", { brightness: -60 }),
      ...branch({ beside: 1, blend: "screen" }, f("Edge glow"), f("Bloom")),
    ],
    category: "Light & Depth",
  },
  {
    id: "proof-print",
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
    id: "painted-relief",
    name: "Painted Relief",
    desc: "The picture pressed into plaster and painted in oil",
    filters: [f("Emboss"), ...branch({ beside: 1, blend: "color" }, f("Oil painting"))],
    category: "Paint & Craft",
  },
  {
    id: "kaleidoscope-ghost",
    name: "Kaleidoscope Ghost",
    desc: "A kaleidoscope of the picture shines through a gray print of it",
    filters: [
      f("Grayscale"),
      ...branch({ from: "source", blend: "overlay" }, f("Mirror / Kaleidoscope")),
    ],
    category: "Glass & Warp",
  },
  {
    id: "echo-dance",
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
    id: "late-colors",
    name: "Late Colors",
    desc: "Colors trail behind the things they belong to",
    filters: [
      f("Grayscale"),
      ...branch({ from: "source", blend: "color" }, f("Delay", { frames: 10 }), f("Gaussian blur")),
    ],
    category: "Motion",
  },
  {
    id: "only-what-moves",
    name: "Only What Moves",
    desc: "Black where nothing happens, and glowing where something moves",
    filters: [
      ...branch({ blend: "difference" }, f("Delay", { frames: 5 })),
      f("Bloom", { threshold: 40 }),
    ],
    category: "Motion",
  },
  {
    id: "instant-replay",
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
    id: "open-sea",
    name: "Open Sea",
    desc: "The picture stands in a rolling sea that mirrors it",
    filters: [f("Ocean")],
    category: "Weather",
  },
  {
    id: "golden-hour-at-sea",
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
    id: "heavy-weather",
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
    id: "thunder-at-night",
    name: "Thunder at Night",
    desc: "Lightning over a dark, wet picture",
    filters: [f("Thunderstorm", { dark: 0.95, strikes: 1.4 })],
    category: "Weather",
  },
  {
    id: "up-in-flames",
    name: "Up in Flames",
    desc: "The ground burns and lights what stands on it",
    filters: [f("Fire", { from: "GROUND", height: 0.4, dark: 0.75, sparks: 0.9 })],
    category: "Weather",
  },
  {
    id: "burning-outlines",
    name: "Burning Outlines",
    desc: "Every edge burns in the dark",
    filters: [f("Fire", { from: "EDGES", height: 0.1, dark: 1, threshold: 0.8 })],
    category: "Weather",
  },
  {
    id: "ghost-fire",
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
    id: "cumulus",
    name: "Cumulus",
    desc: "White clouds drift across a clear day",
    filters: [f("Volumetric Clouds", { cover: 0.42, size: 0.8, shadow: [160, 178, 206] })],
    category: "Weather",
  },
  {
    id: "morning-fog",
    name: "Morning Fog",
    desc: "Banks of fog lie between things",
    filters: [f("Rolling Fog", { color: [226, 214, 202] })],
    category: "Weather",
  },
  {
    id: "northern-lights",
    name: "Northern Lights",
    desc: "Green and violet curtains over a frozen night",
    filters: [f("Aurora")],
    category: "Weather",
  },
  {
    id: "first-snow",
    name: "First Snow",
    desc: "Large flakes and a thin white cover",
    filters: [f("Snowfall")],
    category: "Weather",
  },
  {
    id: "blizzard",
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
    id: "shipwreck",
    name: "Shipwreck",
    desc: "Deep under water, where only blue is left",
    filters: [f("Underwater", { depth: 1.7, bubbles: 0.2 })],
    category: "Weather",
  },
  {
    id: "coral-reef",
    name: "Coral Reef",
    desc: "Shallow water with dancing light",
    filters: [
      f("Underwater", { depth: 0.45, light: 0.6, rays: 0.5, bubbles: 0.5, water: [40, 170, 178] }),
    ],
    category: "Weather",
  },
  {
    id: "time-slice",
    name: "Time Slice",
    desc: "Each column shows a different moment",
    filters: [f("Slit scan"), f("Sharpen")],
    category: "Motion",
  },
  {
    id: "time-mirror",
    name: "Time Mirror",
    desc: "Different parts of the image pull from different moments in recent history",
    filters: [f("Time-warp Displacement"), f("Bloom")],
    category: "Motion",
  },
  {
    id: "motion-neon",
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
    id: "resonator",
    name: "Resonator",
    desc: "Moving things glow and leave colored echoes in the dark",
    filters: [
      f("Echo Combiner", { gain: 4, baseline: "BLACK" }),
      f("Bloom", { threshold: 90, strength: 1, radius: 8 }),
    ],
    category: "Motion",
  },
  {
    id: "psychedelic",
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
    id: "color-freeze",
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
    id: "stop-mo-comic",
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
    id: "living-photo",
    name: "Living Photo",
    desc: "Freeze the still parts of the scene while motion stays alive",
    filters: [
      f("Scene Separation", { mode: "FREEZE_STILL", frozenFrame: "FIRST", feather: 10 }),
      f("Vignette"),
    ],
    category: "Motion",
  },
  {
    id: "empty-room",
    name: "Empty Room",
    desc: "Static structures remain while moving people gradually disappear",
    filters: [f("Scene Separation", { mode: "BACKGROUND", learnRate: 0.02 })],
    category: "Motion",
  },
  {
    id: "virtual-greenscreen",
    name: "Virtual Greenscreen",
    desc: "Remove static background, keep only moving foreground",
    filters: [f("Scene Separation", { mode: "FOREGROUND", background: "TRANSPARENT" })],
    category: "Motion",
  },
  {
    id: "censored",
    name: "Censored",
    desc: "Moving areas become pixelated blocks",
    filters: [f("Motion pixelate"), f("Sharpen")],
    category: "Motion",
  },
  {
    id: "infinite-tunnel",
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
    id: "turing-coral",
    name: "Turing Coral",
    desc: "Outlines grow into a maze",
    filters: [f("Reaction-Diffusion", { preset: "LABYRINTH", mode: "DIVERGE", steps: 20 })],
    category: "Motion",
  },
  {
    id: "cellular-life",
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

/** By its id, or by its name for agents and what was kept before. */
export const findPreset = (asked: string) =>
  CHAIN_PRESETS.find(({ id }) => id === asked) ?? CHAIN_PRESETS.find(({ name }) => name === asked);
