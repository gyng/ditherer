import { THEMES, nearest, user } from "@gyng/ditherer-filters";
import type { FilterMix } from "@gyng/ditherer-filters";

export interface PresetFilterEntry {
  name: string;
  options?: Record<string, unknown>;
  mix?: FilterMix | undefined;
}

export interface ChainPreset {
  name: string;
  desc: string;
  filters: PresetFilterEntry[];
  category: string;
}

const f = (name: string, options?: Record<string, unknown>): PresetFilterEntry =>
  options ? { name, options } : { name };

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

const stableStringify = (value: unknown) => JSON.stringify(stableValue(value));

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

export const getPresetSignature = (
  filters: PresetFilterEntry[],
  resolveDefaults?: DefaultsResolver,
) =>
  JSON.stringify(
    filters.map((entry) => ({
      name: entry.name,
      options: canonicalizeOptions(entry.name, entry.options, resolveDefaults),
    })),
  );

export const getChainSignature = (
  chain: Array<{
    displayName: string;
    filter: { options?: Record<string, unknown>; defaults?: Record<string, unknown> };
    mix?: unknown;
    keys?: unknown;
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

// Chain presets: curated multi-filter combos, alphabetized within each category
export const CHAIN_PRESETS: ChainPreset[] = [
  {
    name: "Amber Terminal",
    desc: "Monochrome amber phosphor dithering with CRT glow",
    filters: [
      f("Ordered", { thresholdMap: "BAYER_8X8", palette: inColors(THEMES.PHOSPHOR_AMBER) }),
      f("Scanline"),
      f("Bloom"),
    ],
    category: "Dithering",
  },
  {
    name: "Ditherpunk Blue Noise",
    desc: "Organic black-and-white dots with tightened levels",
    filters: [
      f("Grayscale"),
      f("Levels", { blackPoint: 8, whitePoint: 246 }),
      f("Ordered", { thresholdMap: "BLUE_NOISE_64X64", palette: BLACK_AND_WHITE }),
    ],
    category: "Dithering",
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
    category: "Dithering",
  },
  {
    name: "Gameboy Screen",
    desc: "4-shade green LCD with visible scan lines and edge darkening",
    filters: [
      f("Ordered", { thresholdMap: "BAYER_8X8", palette: inColors(THEMES.GAMEBOY) }),
      f("Scanline"),
      f("Vignette"),
    ],
    category: "Dithering",
  },
  {
    name: "Median Palette",
    desc: "Adaptive median-cut palette reduction for a compact posterized color set",
    filters: [f("Median Cut"), f("Sharpen")],
    category: "Dithering",
  },
  {
    name: "Octree Palette",
    desc: "Adaptive octree palette reduction with a slightly harsher retro posterization bias",
    filters: [f("Octree Quantize"), f("Sharpen")],
    category: "Dithering",
  },
  {
    name: "Obra Hybrid",
    desc: "A Bayer pattern with traced outlines, as in a one-bit adventure game",
    filters: [
      f("Grayscale"),
      f("Levels", { blackPoint: 10, whitePoint: 245 }),
      f("Ordered", { thresholdMap: "BAYER_8X8", palette: BLACK_AND_WHITE }),
      f("Edge trace", { renderMode: "OVERLAY", overlayMix: 0.5, lineWidth: 1 }),
    ],
    category: "Dithering",
  },
  {
    name: "PICO-8 Demake",
    desc: "Chunky pixels in the 16 colors of the PICO-8",
    filters: [f("Pixelate"), f("Ordered", { palette: inColors(THEMES.PICO8) })],
    category: "Dithering",
  },
  {
    name: "Sweetie Sprites",
    desc: "Soft pixels in the 16 colors of Sweetie 16",
    filters: [
      f("Pixelate", { scale: 0.33 }),
      f("Ordered", { thresholdMap: "BAYER_4X4", palette: inColors(THEMES.SWEETIE_16) }),
    ],
    category: "Dithering",
  },
  {
    name: "Endesga Quest",
    desc: "Vivid pixels, as in an indie adventure game",
    filters: [
      f("Pixelate", { scale: 0.33 }),
      f("Ordered", { thresholdMap: "BAYER_4X4", palette: inColors(THEMES.ENDESGA_32) }),
    ],
    category: "Dithering",
  },
  {
    name: "Sunset Sea",
    desc: "Eight colors from a dark sea to a peach sky",
    filters: [
      f("Pixelate", { scale: 0.33 }),
      f("Ordered", { thresholdMap: "BAYER_4X4", palette: inColors(THEMES.SLSO8) }),
    ],
    category: "Dithering",
  },
  {
    name: "Rose Handheld",
    desc: "Plum, sea blue and lime on a tiny screen",
    filters: [
      f("Pixelate", { scale: 0.33 }),
      f("Ordered", { thresholdMap: "BAYER_4X4", palette: inColors(THEMES.KIROKAZE_GAMEBOY) }),
    ],
    category: "Dithering",
  },
  {
    name: "Riemersma Mono",
    desc: "Black-and-white dots along a Hilbert curve, without rows",
    filters: [f("Grayscale"), f("Riemersma", { palette: BLACK_AND_WHITE })],
    category: "Dithering",
  },
  {
    name: "Vaporwave Dither",
    desc: "Pastel error-diffused dithering with dreamy bloom and color fringe",
    filters: [
      f("Floyd-Steinberg", { palette: inColors(THEMES.VAPORWAVE) }),
      f("Bloom"),
      f("Chromatic aberration"),
    ],
    category: "Dithering",
  },
  {
    name: "Macintosh II",
    desc: "The 16 colors of the first color Macintosh, dithered with Atkinson",
    filters: [f("Atkinson", { palette: inColors(THEMES.MAC2) })],
    category: "Dithering",
  },
  {
    name: "Classic Macintosh",
    desc: "Crisp black-and-white Atkinson dithering, as on the first Macintosh",
    filters: [f("Grayscale"), f("Atkinson", { palette: BLACK_AND_WHITE })],
    category: "Dithering",
  },
  {
    name: "De Stijl Dither",
    desc: "Red, blue and yellow with black and white, after Mondrian",
    filters: [f("Atkinson", { palette: inColors(THEMES.MONDRIAN) })],
    category: "Dithering",
  },
  {
    name: "CGA Adventure",
    desc: "The 16 colors of early PC games in visible dots",
    filters: [
      f("Pixelate", { scale: 0.5 }),
      f("Floyd-Steinberg", { palette: inColors(THEMES.CGA) }),
    ],
    category: "Dithering",
  },
  {
    name: "Windows 16-color",
    desc: "A 4×4 pattern in the 16 colors of early Windows",
    filters: [f("Ordered", { thresholdMap: "BAYER_4X4", palette: inColors(THEMES.CGA) })],
    category: "Dithering",
  },
  {
    name: "Synthwave Dither",
    desc: "Neon pink and blue dots with a glow",
    filters: [f("Floyd-Steinberg", { palette: inColors(THEMES.SYNTHWAVE) }), f("Bloom")],
    category: "Dithering",
  },
  {
    name: "Greenboy",
    desc: "Muted greens of an aged handheld screen",
    filters: [
      f("Ordered", { thresholdMap: "BAYER_8X8", palette: inColors(THEMES.FALLWELL_GREENBOY) }),
    ],
    category: "Dithering",
  },
  {
    name: "White Noise Print",
    desc: "Black-and-white grain, rough like a bad photocopy",
    filters: [
      f("Grayscale"),
      f("Ordered", {
        thresholdMap: "WHITE_NOISE_64X64",
        thresholdPolarity: "CLASSIC",
        palette: BLACK_AND_WHITE,
      }),
    ],
    category: "Dithering",
  },

  {
    name: "Cutout",
    desc: "Luminance-based matte cutout with clean graphic separation",
    filters: [f("Luma Matte"), f("Duotone")],
    category: "Color",
  },
  {
    name: "Duotone Poster",
    desc: "Flat steps from dark plum to coral and paper",
    filters: [f("Grayscale"), f("Posterize", { levels: 4 }), f("Duotone")],
    category: "Color",
  },
  {
    name: "Empty Room",
    desc: "Static structures remain while moving people gradually disappear",
    filters: [f("Scene Separation", { mode: "BACKGROUND", learnRate: 0.02 })],
    category: "Color",
  },
  {
    name: "Gradient Remap",
    desc: "Map luminance to a custom color gradient with soft glow",
    filters: [f("Grayscale"), f("Gradient map"), f("Bloom")],
    category: "Color",
  },
  {
    name: "HDR Tone Map",
    desc: "Aggressive local contrast with dodged highlights and burned shadows",
    filters: [f("CLAHE"), f("Levels"), f("Dodge / Burn"), f("Sharpen")],
    category: "Color",
  },
  {
    name: "Infrared Film",
    desc: "False-color IR — white foliage, dark skies, pink cast",
    filters: [f("Infrared photography"), f("Color balance"), f("Film grain")],
    category: "Color",
  },
  {
    name: "Psychedelic",
    desc: "Motion-reactive rainbow cycling with bloom and color split",
    filters: [f("Color Cycle"), f("Bloom"), f("Chromatic aberration")],
    category: "Color",
  },
  {
    name: "Red Coat",
    desc: "Keep one accent hue vivid while the rest turns gray",
    filters: [
      f("Color threshold", { hueCenter: 0, hueRange: 20, saturationMin: 0.35, softness: 0.25 }),
      f("Vignette"),
    ],
    category: "Color",
  },
  {
    name: "Resonator",
    desc: "Colored echoes that light up with movement",
    filters: [
      f("Echo Combiner"),
      f("Bloom", { threshold: 215, strength: 0.4 }),
      f("Chromatic aberration", { strength: 4 }),
    ],
    category: "Color",
  },
  {
    name: "Shop Photo",
    desc: "Commercial-style tone cleanup with local contrast and vignette",
    filters: [f("Curves"), f("CLAHE"), f("Vignette")],
    category: "Color",
  },
  {
    name: "Virtual Greenscreen",
    desc: "Remove static background, keep only moving foreground",
    filters: [f("Scene Separation", { mode: "FOREGROUND", background: "TRANSPARENT" })],
    category: "Color",
  },
  {
    name: "Zine Cover",
    desc: "Two-ink offset print on warm paper stock with a poster-like finish",
    filters: [f("Duplex / Offset Print"), f("Film grain")],
    category: "Color",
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
    category: "Anime & Paint-over",
  },
  {
    name: "Anime Cel",
    desc: "Flat cel paint with crisp shadows and clean ink",
    filters: [f("Anime Tone Bands"), f("Anime Color Grade", { mix: 0.7 }), f("Anime Ink Lines")],
    category: "Anime & Paint-over",
  },
  {
    name: "Nineties Cel",
    desc: "Sixteen paints of a hand-made cel, with ink on top",
    filters: [
      f("Anime Tone Bands", { palette: inColors(THEMES.ANIME_NINETIES_CEL) }),
      f("Anime Ink Lines"),
      f("Film grain", { amount: 0.05 }),
    ],
    category: "Anime & Paint-over",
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
    category: "Anime & Paint-over",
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
    category: "Anime & Paint-over",
  },
  {
    name: "Neon City Anime",
    desc: "Night in ink violet, hot pink and cyan, with glowing lights",
    filters: [
      f("Anime Tone Bands", { palette: inColors(THEMES.ANIME_NEON_CITY) }),
      f("Anime Ink Lines", { colorTrace: 0 }),
      f("Bloom", { strength: 0.35 }),
    ],
    category: "Anime & Paint-over",
  },
  {
    name: "Golden Hour Anime",
    desc: "The walk home: orange light and plum shadows",
    filters: [
      f("Anime Tone Bands", { palette: inColors(THEMES.ANIME_GOLDEN_HOUR) }),
      f("Anime Ink Lines"),
      f("Bloom", { strength: 0.2 }),
    ],
    category: "Anime & Paint-over",
  },
  {
    name: "Manga Page",
    desc: "Ink lines and screen tone in black and white",
    filters: [
      f("Grayscale"),
      f("Levels", { whitePoint: 170 }),
      f("Anime Tone Bands", { colorSeparation: 0, shadowSteps: 2, highlightSteps: 2 }),
      f("Ordered", { thresholdMap: "BAYER_8X8", palette: BLACK_AND_WHITE }),
      f("Anime Ink Lines", { colorTrace: 0, overlayMix: 1 }),
    ],
    category: "Anime & Paint-over",
  },

  {
    name: "Dream Sequence",
    desc: "Soft vaseline-lens glow with warm light bleed — flashback cinema",
    filters: [f("Gaussian blur"), f("Bloom"), f("Light leak"), f("Sepia")],
    category: "Blur & Edges",
  },
  {
    name: "Embossed Metal",
    desc: "Raised relief surface — metallic highlight and shadow from edges",
    filters: [f("Emboss"), f("Levels"), f("Sharpen")],
    category: "Blur & Edges",
  },
  {
    name: "Miniature World",
    desc: "Fake tilt-shift diorama — selective focus makes scenes look tiny",
    filters: [f("Tilt shift"), f("Bloom"), f("Vignette"), f("Levels")],
    category: "Blur & Edges",
  },
  {
    name: "Motion Neon",
    desc: "Neon-traced motion outlines with chromatic splitting",
    filters: [f("Temporal Edge"), f("Bloom"), f("Chromatic aberration")],
    category: "Blur & Edges",
  },

  {
    name: "Ghost Self-Portrait",
    desc: "Partial dephase plus after-image — half the geometry is preserved, half becomes its own autocorrelation shadow",
    filters: [f("FFT Dephase", { amount: 0.6 }), f("After-image"), f("Bloom")],
    category: "Advanced",
  },
  {
    name: "Horizontal Strip",
    desc: "FFT angular wedge isolating horizontal frequencies — keeps scan-line-like structure, removes everything else",
    filters: [f("FFT Angular Wedge", { angle: 0, wedge: 15 }), f("Bloom")],
    category: "Advanced",
  },
  {
    name: "Illumination Flatten",
    desc: "Evens out the light, so that detail in shadow shows",
    filters: [
      f("FFT Homomorphic", { lowGain: 0.7, highGain: 1.3, amount: 0.7 }),
      f("Sharpen", { strength: 0.4 }),
    ],
    category: "Advanced",
  },
  {
    name: "Cellular Life",
    desc: "Conway's Game of Life with neon-glowing cell boundaries",
    filters: [f("Cellular automata"), f("Edge glow"), f("Bloom")],
    category: "Advanced",
  },
  {
    name: "Turing Coral",
    desc: "Gray-Scott coral reaction-diffusion grows out of the image over time",
    filters: [f("Reaction-Diffusion", { preset: "CORAL" }), f("Bloom")],
    category: "Advanced",
  },
  {
    name: "Smoke Trails",
    desc: "Stam-style fluid advection — image edges inject velocity and smoke streams along them",
    filters: [f("Stable Fluids", { mode: "OVERLAY" }), f("Bloom")],
    category: "Advanced",
  },
  {
    name: "Velocity Field",
    desc: "Stable Fluids velocity field visualised as hue-coded flow",
    filters: [f("Stable Fluids", { mode: "FIELD" })],
    category: "Advanced",
  },
  {
    name: "Caustic Pool",
    desc: "The picture on the floor of a sunlit pool",
    filters: [
      f("Ripple", { amplitude: 3, wavelength: 45 }),
      f("Caustics", { intensity: 0.7, scale: 10, tint: [210, 250, 255] }),
    ],
    category: "Advanced",
  },
  {
    name: "Flow Painting",
    desc: "Curl noise streamlines blended with thick painterly strokes",
    filters: [f("Flow field"), f("Oil painting"), f("Bloom")],
    category: "Advanced",
  },
  {
    name: "Infinite Tunnel",
    desc: "The picture falls into itself, turning as it goes",
    filters: [
      f("Video feedback", { zoom: 1.1, rotation: 4, mix: 0.65, colorShift: 6 }),
      f("Bloom", { strength: 0.3 }),
    ],
    category: "Advanced",
  },
  {
    name: "Meeting Meltdown",
    desc: "Recursive video-call panes with digital UI drift and compression wear",
    filters: [
      f("Infinite call windows", {
        layout: "GRID_2X2",
        depth: 6,
        scalePerDepth: 0.84,
        drift: 0.02,
        mix: 0.75,
        uiChrome: true,
        digitalDegrade: 0.45,
        accentHue: 205,
      }),
      f("JPEG artifact"),
      f("Sharpen"),
    ],
    category: "Advanced",
  },

  {
    name: "Earthquake",
    desc: "Violent displacement — Perlin warping, sine waves, and shaky rows",
    filters: [f("Turbulence"), f("Wave"), f("Jitter")],
    category: "Distort",
  },
  {
    name: "F-Zero Floor",
    desc: "Console-racer ground plane rushing toward the horizon",
    filters: [f("Mode 7"), f("Bloom"), f("Vignette")],
    category: "Distort",
  },
  {
    name: "Funhouse Mirror",
    desc: "Carnival mirror — bulging center with barrel edges and asymmetric stretch",
    filters: [f("Spherize"), f("Lens distortion"), f("Stretch")],
    category: "Distort",
  },
  {
    name: "Hex World",
    desc: "Staggered hex cells with soft glow — honeycomb posterization",
    filters: [f("Hex pixelate"), f("Bloom")],
    category: "Distort",
  },
  {
    name: "Iso Stack",
    desc: "Poster-like isometric slab extrusion with bold depth and arcade shading",
    filters: [f("Isometric Extrude", { depth: 14 }), f("Sharpen")],
    category: "Distort",
  },
  {
    name: "Kaleidoscope",
    desc: "Radial symmetry with prismatic color splitting and soft glow",
    filters: [f("Mirror / Kaleidoscope"), f("Chromatic aberration"), f("Bloom")],
    category: "Distort",
  },
  {
    name: "Melt",
    desc: "Organic pixel melting — warped, smeared, and dripping by luminance",
    filters: [f("Liquify"), f("Smudge"), f("Pixel drift")],
    category: "Distort",
  },
  {
    name: "Time Mirror",
    desc: "Different parts of the image pull from different moments in recent history",
    filters: [f("Time-warp Displacement"), f("Bloom")],
    category: "Distort",
  },
  {
    name: "Time Slice",
    desc: "Temporal slit scan — each column is a different moment",
    filters: [f("Slit scan"), f("Sharpen")],
    category: "Distort",
  },
  {
    name: "Tunnel Wrap",
    desc: "Wrap the image into a circular tunnel and add a subtle glow",
    filters: [f("Polar transform"), f("Bloom")],
    category: "Distort",
  },
  {
    name: "Droste Spiral",
    desc: "Log-polar recursion à la Escher's Prentententoonstelling — the image wraps into itself",
    filters: [f("Droste spiral", { twist: 0.35 }), f("Bloom")],
    category: "Distort",
  },
  {
    name: "Möbius Transform",
    desc: "Complex Möbius warp with subtle chromatic aberration",
    filters: [f("Möbius transform"), f("Chromatic aberration")],
    category: "Distort",
  },
  {
    name: "Anamorphic Mirror",
    desc: "Cylindrical anamorphosis — centre looks normal, outer ring stretches logarithmically",
    filters: [f("Anamorphic Cylinder"), f("Vignette")],
    category: "Distort",
  },
  {
    name: "Fractal Flame (Swirl)",
    desc: "Swirl IFS variation with layered multi-tap accumulation and bloom",
    filters: [f("Fractal Flame", { variation: "SWIRL", taps: 5 }), f("Bloom")],
    category: "Distort",
  },
  {
    name: "Fractal Flame (Horseshoe)",
    desc: "Horseshoe IFS variation with flame-colour tint and glow",
    filters: [f("Fractal Flame", { variation: "HORSESHOE" }), f("Bloom"), f("Vignette")],
    category: "Distort",
  },

  {
    name: "Bit Rot",
    desc: "Severe digital decay — crushed bits, channel corruption, scattered pixels, heavy compression",
    filters: [
      f("Bit crush"),
      f("Channel separation"),
      f("Pixel scatter"),
      f("JPEG artifact"),
      f("JPEG artifact"),
    ],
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
    name: "Checksum Storm",
    desc: "Rejected packet stripes with unstable concealment and downstream decode wear",
    filters: [f("CRC Stripe Reject"), f("Scan line shift"), f("JPEG artifact")],
    category: "Glitch",
  },
  {
    name: "Color Freeze",
    desc: "Freeze-frame glitch with optional RGB channel splitting, from subtle holds to hard color-split corruption",
    filters: [f("Freeze frame glitch"), f("Chromatic aberration")],
    category: "Glitch",
  },
  {
    name: "Data Corruption",
    desc: "Broken compression — smeared blocks and DCT artifacts",
    filters: [f("Glitch blocks"), f("Data bend"), f("JPEG artifact")],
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
    name: "Glitch Art",
    desc: "Sorted pixel streaks, split channels, shifted scan lines",
    filters: [f("Pixelsort"), f("Chromatic aberration"), f("Scan line shift"), f("JPEG artifact")],
    category: "Glitch",
  },
  {
    name: "VHS Pause",
    desc: "Frozen VHS frame — tracking errors, torn fields, and static snow",
    filters: [f("VHS / NTSC"), f("Interlace tear"), f("Analog static")],
    category: "Glitch",
  },

  {
    name: "ASCII Art",
    desc: "The picture typed out in colored letters",
    filters: [
      f("Brightness/Contrast", { brightness: 30, contrast: 20 }),
      f("ASCII", { cellSize: 6, textDensity: 1.6 }),
      f("Bloom", { threshold: 40, strength: 1.2, radius: 3 }),
    ],
    category: "Stylize",
  },
  {
    name: "Censored",
    desc: "Moving areas become pixelated blocks",
    filters: [f("Motion pixelate"), f("Sharpen")],
    category: "Stylize",
  },
  {
    name: "Crystal Poster",
    desc: "Broad crystalized planes with dark seams and a polished poster finish",
    filters: [f("Facet / Crystalize Grid"), f("Bloom")],
    category: "Stylize",
  },
  {
    name: "Embroidery Hoop",
    desc: "Threaded X-stitches on warm fabric with a handmade feel",
    filters: [f("Cross-stitch", { stitchSize: 6, gapBetween: 0 }), f("Vignette")],
    category: "Stylize",
  },
  {
    name: "Currency Engraving",
    desc: "Fine parallel lines on aged paper — banknote illustration style",
    filters: [f("Engraving"), f("Sharpen"), f("Sepia")],
    category: "Stylize",
  },
  {
    name: "Dot Matrix Printer",
    desc: "Dots of an office printer on warm paper",
    filters: [
      f("Dot matrix", { dotSize: 3, spacing: 1, inkDensity: 1 }),
      f("Sepia", { intensity: 0.25 }),
    ],
    category: "Stylize",
  },
  {
    name: "Etching",
    desc: "Short ink marks build tone like a coarse engraved print",
    filters: [f("Halftone Line", { cellSize: 8 }), f("Sepia"), f("Vignette")],
    category: "Stylize",
  },
  {
    name: "Living Photo",
    desc: "Freeze the still parts of the scene while motion stays alive",
    filters: [
      f("Scene Separation", { mode: "FREEZE_STILL", frozenFrame: "FIRST", feather: 10 }),
      f("Vignette"),
    ],
    category: "Stylize",
  },
  {
    name: "Lo-fi Print",
    desc: "A warm, coarse print with film grain",
    filters: [
      f("Halftone", { size: 5 }),
      f("Sepia", { intensity: 0.5 }),
      f("Film grain", { amount: 0.16 }),
    ],
    category: "Stylize",
  },
  {
    name: "Mosaic",
    desc: "Irregular tile grid with grout lines — ancient mosaic look",
    filters: [f("Mosaic tile"), f("Sharpen"), f("Vignette")],
    category: "Stylize",
  },
  {
    name: "Neon",
    desc: "Glowing edge outlines on dark background with color fringe",
    filters: [f("Invert"), f("Edge glow"), f("Bloom"), f("Chromatic aberration")],
    category: "Stylize",
  },
  {
    name: "Night City",
    desc: "Glowing signs and flat blocks of color on a dark street",
    filters: [
      f("Anime Tone Bands", { edgeSoftness: 0.02 }),
      f("Levels", { gamma: 0.5 }),
      f("Anime Color Grade", { look: "NEON_NIGHT" }),
      f("Bloom", { threshold: 110, strength: 1.4, radius: 14 }),
      f("Chromatic aberration", { strength: 3 }),
    ],
    category: "Stylize",
  },
  {
    name: "Pixel Art",
    desc: "Chunky pixels quantized to limited colors then upscaled crisp",
    filters: [f("Pixelate"), f("Quantize (No dithering)"), f("Pixel art upscale")],
    category: "Stylize",
  },
  {
    name: "Pop Art",
    desc: "Warhol-style Ben-Day dots with flat posterized colors and glow",
    filters: [f("Pop art"), f("Posterize", { levels: 2 }), f("Bloom")],
    category: "Stylize",
  },
  {
    name: "Protest Poster",
    desc: "Bold stamped silhouette on warm paper with rough edges",
    filters: [f("Stamp"), f("Sharpen")],
    category: "Stylize",
  },
  {
    name: "Risograph",
    desc: "Multi-layer spot color separation with misregistration and grain",
    filters: [f("Risograph (multi-layer)"), f("Film grain"), f("Sharpen")],
    category: "Stylize",
  },
  {
    name: "Sketch",
    desc: "Pencil strokes following edge flow with soft vignette",
    filters: [f("Pencil sketch"), f("Sharpen"), f("Vignette")],
    category: "Stylize",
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
    category: "Photo",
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
    category: "Photo",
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
    category: "Stylize",
  },
  {
    name: "Steady One-Bit",
    desc: "Black and white dots that hold still on video",
    filters: [f("Grayscale"), f("Stable Dither")],
    category: "Dithering",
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
    category: "Photo",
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
    category: "Photo",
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
    category: "Stylize",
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
    category: "Stylize",
  },
  {
    name: "Depth Scan",
    desc: "Near glows yellow and far sinks into blue, on a worn monitor",
    filters: [f("Depth Map", { show: "HEAT" }), f("Scanline")],
    category: "Simulate",
  },
  {
    name: "Game Texture",
    desc: "Which way every surface faces, in the colors of a normal map",
    filters: [f("Normal Map", { strength: 1.6 })],
    category: "Stylize",
  },
  {
    name: "Steady Handheld",
    desc: "Four greens whose dots move along with the video",
    filters: [
      f("Stable Dither", { pattern: "BAYER_4X4", scale: 2, palette: inColors(THEMES.GAMEBOY) }),
    ],
    category: "Dithering",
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
    category: "Dithering",
  },
  {
    name: "Block World",
    desc: "The picture as hills of blocks, as high as things are near",
    filters: [f("Voxel Landscape", { surface: "SHAPE" })],
    category: "Distort",
  },
  {
    name: "Magic Eye",
    desc: "Look through the pattern until the shapes come out",
    filters: [f("Autostereogram", { surface: "SHAPE", pattern: "MARBLE" })],
    category: "Stylize",
  },
  {
    name: "Stained Glass",
    desc: "Colored glass cut along the shapes, with lead and a glow",
    filters: [
      f("Stained glass", { cellSize: 34, leadingWidth: 2 }),
      f("Bloom", { threshold: 130 }),
    ],
    category: "Stylize",
  },
  {
    name: "Stop-Mo Comic",
    desc: "Held frames in a few flat colors, with ink around them",
    filters: [
      f("Stop Motion"),
      f("Anime Tone Bands", { edgeSoftness: 0.01 }),
      f("Anime Ink Lines"),
    ],
    category: "Stylize",
  },
  {
    name: "Triangle World",
    desc: "Faceted triangular cells with crisp low-poly structure",
    filters: [f("Triangle pixelate"), f("Sharpen")],
    category: "Stylize",
  },
  {
    name: "Watercolor",
    desc: "Loose washes of color on rough paper",
    filters: [f("Kuwahara", { radius: 6 }), f("Paper Texture", { strength: 0.8 })],
    category: "Stylize",
  },
  {
    name: "Topographic Map",
    desc: "The light parts as mountains on a printed map",
    filters: [
      f("Gaussian blur", { sigma: 4 }),
      f("Contour map", { bands: 12 }),
      f("Paper Texture"),
    ],
    category: "Stylize",
  },
  {
    name: "Ink Flow Study",
    desc: "Flow-aligned crosshatch ink strokes over the source colour",
    filters: [f("Flow Crosshatch", { preserveColor: true, spacing: 5 })],
    category: "Stylize",
  },
  {
    name: "Classical Hatching",
    desc: "Ink hatching that follows the shapes, on old paper",
    filters: [
      f("Bilateral blur"),
      f("Flow Crosshatch", { spacing: 4, thickness: 1.1, t1: 0.62, t2: 0.32 }),
      f("Sepia", { intensity: 0.4 }),
    ],
    category: "Stylize",
  },
  {
    name: "Wallpaper (Square)",
    desc: "P4M crystallographic tiling — four-fold square kaleidoscope",
    filters: [f("Wallpaper Tiling", { group: "P4M", cellSize: 180 })],
    category: "Stylize",
  },
  {
    name: "Woodblock Print",
    desc: "Japanese woodblock style — sumi ink carved lines on cream",
    filters: [
      f("Woodcut", { inkColor: [20, 16, 12], paperColor: [240, 230, 210] }),
      f("Sharpen"),
      f("Vignette"),
    ],
    category: "Stylize",
  },

  {
    name: "Cyanotype",
    desc: "Prussian-blue sun-print with paper grain and warm highlight tint — replaces the old Grayscale+Contour+Invert Blueprint recipe",
    filters: [f("Cyanotype"), f("Film grain")],
    category: "Simulate",
  },
  {
    name: "Blueprint",
    desc: "Inverted cyanotype — white architectural line drawing on deep blue paper",
    filters: [f("Line art"), f("Cyanotype", { invert: true, contrast: 1.8 })],
    category: "Simulate",
  },
  {
    name: "Cyberpunk",
    desc: "Neon-soaked aperture-grille monitor with deliberate chromatic split and bloom glow",
    filters: [
      f("Chromatic posterize"),
      f("Chromatic aberration"),
      f("Bloom"),
      f("CRT emulation", { tubeProfile: "APERTURE_GRILLE", strength: 0.38, bloomStrength: 0.35 }),
    ],
    category: "Simulate",
  },
  {
    name: "Camera Operator",
    desc: "Production-monitor false color, focus peaking, zebras, and clipping warnings over a live sensor feed",
    filters: [
      f("Bayer Sensor", { sensorNoise: 0.015, hotPixels: 0 }),
      f("Camera Monitor", { mode: "COMBINED", overlayOpacity: 0.75 }),
    ],
    category: "Simulate",
  },
  {
    name: "Degauss Ritual",
    desc: "Consumer-tube wobble and phosphor mislanding followed by an intentionally long afterglow",
    filters: [
      f("CRT Degauss"),
      f("CRT emulation", { tubeProfile: "CONSUMER_525" }),
      f("Phosphor decay", { profile: "LONG_PERSISTENCE" }),
    ],
    category: "Simulate",
  },
  {
    name: "Arcade 240p",
    desc: "Progressive 240-line arcade raster through a slot mask with current-dependent beam width",
    filters: [
      f("CRT emulation", {
        tubeProfile: "ARCADE_240P",
        strength: 0.52,
        beamMinWidth: 0.16,
        beamMaxWidth: 0.4,
      }),
    ],
    category: "Simulate",
  },
  {
    name: "Broadcast CRT",
    desc: "Controlled studio monitor geometry with broadcast overscan, restrained convergence error, and P22 timing",
    filters: [
      f("CRT emulation", {
        tubeProfile: "BROADCAST",
        strength: 0.3,
        misconvergence: 0.1,
        bloomStrength: 0.14,
      }),
      f("Phosphor decay", { profile: "P22_COLOR", refreshRate: 60 }),
    ],
    category: "Simulate",
  },
  {
    name: "Daguerreotype",
    desc: "1839 silver-plate photography with soft vignette and grain",
    filters: [f("Daguerreotype"), f("Vignette"), f("Film grain")],
    category: "Simulate",
  },
  {
    name: "Fax Machine",
    desc: "Thermal fax output — binary with scan artifacts and speckle",
    filters: [f("Fax machine"), f("Film grain"), f("Sharpen")],
    category: "Simulate",
  },
  {
    name: "Film Projector",
    desc: "Flickering 8mm home movie with gate weave and sprocket burns",
    filters: [f("Projection film"), f("Film grain"), f("Vignette"), f("Light leak")],
    category: "Simulate",
  },
  {
    name: "Heat Vision",
    desc: "What a thermal camera sees, warm against cold",
    filters: [
      f("Gaussian blur", { sigma: 1.5 }),
      f("Thermal camera"),
      f("Bloom", { threshold: 200, strength: 0.4 }),
    ],
    category: "Simulate",
  },
  {
    name: "Ink Spread",
    desc: "Cheap paper stock with dark regions bleeding into the fibers",
    filters: [f("Ink Bleed"), f("Sharpen")],
    category: "Simulate",
  },
  {
    name: "Glass Sculpture",
    desc: "Image-derived glass relief with prismatic edges and a soft gallery glow",
    filters: [
      f("Refractive Glass", {
        surface: "LUMINANCE",
        refraction: 18,
        dispersion: 0.5,
        highlight: 0.35,
      }),
      f("Chromatic aberration", { strength: 2 }),
      f("Bloom"),
    ],
    category: "Simulate",
  },
  {
    name: "Lenticular Card",
    desc: "Holographic rainbow sheen photographed through a fine aliasing grid with scanlines and glow",
    filters: [
      f("Lenticular"),
      f("Moiré / Aliasing", { pattern: "SCREEN", cellSize: 3, strength: 0.22, chroma: 0.45 }),
      f("Scanline"),
      f("Bloom"),
    ],
    category: "Simulate",
  },
  {
    name: "Lo-fi Webcam",
    desc: "Cheap CMOS readout, chunky pixels, JPEG artifacts, and noisy optics",
    filters: [
      f("Bayer Sensor", { method: "BILINEAR", sensorNoise: 0.05, hotPixels: 0.002 }),
      f("Rolling Shutter", { readout: 0.65, skew: 8, wobble: 2 }),
      f("Pixelate"),
      f("JPEG artifact"),
      f("Film grain"),
      f("Vignette"),
    ],
    category: "Simulate",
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
    category: "Simulate",
  },
  {
    name: "Matrix",
    desc: "Digital rain — source image visible through falling katakana characters",
    filters: [f("Levels"), f("Matrix rain")],
    category: "Simulate",
  },
  {
    name: "Misprint",
    desc: "Silkscreen poster layers drift slightly out of register over warm paper",
    filters: [f("Screen Print / Misregistration"), f("Film grain")],
    category: "Simulate",
  },
  {
    name: "Newsprint",
    desc: "Black-and-white newspaper with coarse halftone dots",
    filters: [f("Grayscale"), f("Newspaper"), f("Sharpen")],
    category: "Simulate",
  },
  {
    name: "Photocopier",
    desc: "High-contrast office copier with speckle and generation loss",
    filters: [f("Photocopier"), f("Film grain")],
    category: "Simulate",
  },
  {
    name: "Receipt Printer",
    desc: "Narrow thermal receipt — low-res dots with ink fade",
    filters: [f("Thermal printer"), f("Film grain")],
    category: "Simulate",
  },
  {
    name: "Retro 3D",
    desc: "Classic red/cyan glasses effect with posterized comic contrast",
    filters: [f("Anaglyph 3D"), f("Sharpen")],
    category: "Simulate",
  },
  {
    name: "Retro TV",
    desc: "NTSC tape playback through a 525/60 consumer shadow-mask tube with rounded-screen falloff",
    filters: [
      f("VHS / NTSC"),
      f("CRT emulation", { tubeProfile: "CONSUMER_525", strength: 0.42, overscan: 0.04 }),
      f("Vignette"),
    ],
    category: "Simulate",
  },
  {
    name: "Screen Photograph",
    desc: "A camera pointed at a display: Bayer reconstruction, rotated RGB moiré, lens warp, and dark corners",
    filters: [
      f("Moiré / Aliasing", {
        pattern: "SCREEN",
        cellSize: 4,
        angle: 8,
        strength: 0.7,
        chroma: 0.65,
      }),
      f("Bayer Sensor", { method: "BILINEAR", colorBleed: 0.5 }),
      f("Lens distortion", { k1: 0.12 }),
      f("Vignette"),
    ],
    category: "Simulate",
  },
  {
    name: "Security Camera",
    desc: "A gray, grainy feed that wobbles as things move",
    filters: [
      f("Rolling Shutter", { readout: 0.7, skew: 6, wobble: 1 }),
      f("Grayscale"),
      f("Scanline"),
      f("Film grain", { amount: 0.3 }),
      f("Vignette"),
    ],
    category: "Simulate",
  },
  {
    name: "Surveillance DVR Failure",
    desc: "Near-failure CCTV feed with CRC stripe loss, bitplane bursts, and codec breakup",
    filters: [f("Grayscale"), f("CRC Stripe Reject"), f("Bitplane Dropout"), f("JPEG artifact")],
    category: "Simulate",
  },
  {
    name: "Surveillance",
    desc: "Night-vision CCTV look with scanlines, compression, and no analysis overlay",
    filters: [f("Grayscale"), f("Night vision"), f("Scanline"), f("JPEG artifact")],
    category: "Simulate",
  },
  {
    name: "Underwater",
    desc: "Motion-reactive water turbulence refracted through uneven glass with chromatic split",
    filters: [
      f("Wake turbulence"),
      f("Refractive Glass", {
        surface: "FROSTED",
        refraction: 7,
        roughness: 0.28,
        dispersion: 0.18,
      }),
      f("Chromatic aberration"),
      f("Bloom"),
    ],
    category: "Simulate",
  },
  {
    name: "Vinyl Record",
    desc: "Press the image into tight groove-like bands, wrap it into a circular disc, and darken the edge like a black vinyl record",
    filters: [
      f("Grayscale"),
      f("Engraving", {
        lineSpacing: 2,
        angle: 0,
        inkColor: [235, 235, 240],
        paperColor: [8, 8, 10],
      }),
      f("Polar transform", {
        mode: "RECT_TO_POLAR",
        centerX: 0.5,
        centerY: 0.5,
        angle: 0,
        interpolation: "BILINEAR",
      }),
      f("Rotate", {
        angle: 0,
        spinPerFrame: 2,
        animSpeed: 15,
      }),
      f("Vignette", {
        strength: 0.95,
        radius: 0.78,
        softness: 0.16,
        shape: "CIRCLE",
      }),
    ],
    category: "Simulate",
  },

  {
    name: "Double Exposure",
    desc: "Classic film double exposure with bloom and tonal control",
    filters: [f("Blend"), f("Bloom"), f("Levels")],
    category: "Photo",
  },
  {
    name: "Noir",
    desc: "High-contrast black and white with grain and vignette",
    filters: [f("Grayscale"), f("Levels"), f("Sharpen"), f("Vignette"), f("Film grain")],
    category: "Photo",
  },
  {
    name: "Polaroid",
    desc: "Instant film look with faded edges and subtle grain",
    filters: [f("Polaroid"), f("Vignette"), f("Film grain")],
    category: "Photo",
  },
  {
    name: "Vintage Photo",
    desc: "Warm sepia toning with chemical grain and light bleed",
    filters: [f("Sepia"), f("Film grain"), f("Vignette"), f("Light leak")],
    category: "Photo",
  },

  // Top LUT-based packs — one halation showcase, two film stocks, one
  // saturated landscape, one cinematic look. The full LUT list is still
  // available as a single-filter option inside the LUT filter itself.
  {
    name: "CineStill 800T",
    desc: "Tungsten-balanced CineStill with signature pink halation around highlights",
    filters: [f("LUT", { preset: "CINESTILL_800T" }), f("Halation"), f("Film grain")],
    category: "Photo",
  },
  {
    name: "Kodak Portra",
    desc: "Portra 400 skin-tone friendly — muted saturation, warm lift, subtle grain",
    filters: [f("LUT", { preset: "PORTRA" }), f("Film grain")],
    category: "Photo",
  },
  {
    name: "Kodak Tri-X B&W",
    desc: "Punchy Kodak Tri-X B&W film with grain and vignette",
    filters: [f("LUT", { preset: "TRIX_BW" }), f("Film grain"), f("Vignette")],
    category: "Photo",
  },
  {
    name: "Fuji Velvia Landscape",
    desc: "Ultra-saturated Fuji Velvia slide-film landscape grade with sharpening",
    filters: [f("LUT", { preset: "VELVIA" }), f("Sharpen")],
    category: "Photo",
  },
  {
    name: "Blade Runner 2049",
    desc: "Amber noir with bloom and halation — Deakins' Blade Runner 2049 palette",
    filters: [f("LUT", { preset: "AMBER_NOIR" }), f("Bloom"), f("Halation")],
    category: "Photo",
  },
  {
    name: "Asteroids Cabinet",
    desc: "A vector arcade screen: white beam strokes, bright corners and fading trails",
    filters: [
      f("Vector Display", { levels: 3, straightness: 2, corners: 1, trail: 0.75 }),
      f("CRT emulation", { includeScanline: false, strength: 0.15 }),
    ],
    category: "Simulate",
  },
  {
    name: "Tempest Tubes",
    desc: "Color vector lines from the picture itself, glowing on black",
    filters: [
      f("Vector Display", { beam: "IMAGE", levels: 7, width: 1.6, glow: 1.2 }),
      f("Bloom", { threshold: 120, strength: 0.7, radius: 10 }),
    ],
    category: "Simulate",
  },
  {
    name: "Radar Room",
    desc: "Green beam outlines with long phosphor trails",
    filters: [
      f("Vector Display", { beam: "GREEN", levels: 5, trail: 0.9, glow: 1.1 }),
      f("Vignette"),
    ],
    category: "Simulate",
  },
  {
    name: "Liquid Droplets",
    desc: "Bright areas swell into clear glass that bends what is under it",
    filters: [f("Liquid Glass", { shape: "IMAGE", refraction: 1.8, smoothness: 0.7, fringe: 0.6 })],
    category: "Distort",
  },
  {
    name: "Glass Tiles",
    desc: "The picture behind a wall of thick, polished glass blocks",
    filters: [
      f("Liquid Glass", { shape: "TILES", size: 0.5, refraction: 1.6, fringe: 0.8, shine: 1.3 }),
    ],
    category: "Distort",
  },
  {
    name: "Frosted Dock Print",
    desc: "A pane of frosted glass over a one-bit dither",
    filters: [
      f("Grayscale"),
      f("Atkinson", { palette: BLACK_AND_WHITE }),
      f("Liquid Glass", { shape: "DOCK", frost: 0.5, size: 1 }),
    ],
    category: "Distort",
  },
  {
    name: "Colorist Bay",
    desc: "The picture with a black-glass vectorscope in the corner",
    filters: [f("Vectorscope (Black Glass)", { layout: "CORNER", size: 0.45 })],
    category: "Simulate",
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
    name: "Dropped Packets",
    desc: "A JPEG with pieces missing",
    filters: [
      f("Glitch", {
        errors: 2,
        area: "MIDDLE",
        errTranspose: true,
        errDrop: false,
        errSubstitute: false,
        hold: true,
        seed: 12,
      }),
      f("Chromatic aberration", { strength: 3 }),
    ],
    category: "Glitch",
  },
  {
    name: "Zine Page",
    desc: "Two ink colors, slipped plates and paper grain",
    filters: [f("Risograph", { misregX: 6, misregY: 3, grain: 0.4 }), f("Paper Texture")],
    category: "Stylize",
  },
  {
    name: "Midnight Halftone",
    desc: "Neon dots on black with a soft glow",
    filters: [f("Halftone", { size: 5 }), f("Bloom", { threshold: 110, strength: 0.8, radius: 8 })],
    category: "Stylize",
  },
  {
    name: "Blue Hour Dither",
    desc: "Fine blue-noise dots in deep blue and warm cream",
    filters: [
      f("Grayscale"),
      f("Ordered", { thresholdMap: "BLUE_NOISE_64X64", palette: BLACK_AND_WHITE }),
      f("Duotone", {
        shadowColor: [14, 24, 74],
        highlightColor: [255, 214, 170],
        paperColor: [255, 236, 214],
      }),
    ],
    category: "Dithering",
  },
  {
    name: "Final Blow",
    desc: "An impact frame with black rush lines",
    filters: [f("Speed Lines", { impact: "FLASH", ink: [0, 0, 0], clear: 0.5, count: 160 })],
    category: "Anime & Paint-over",
  },
  {
    name: "Weekly Manga",
    desc: "A page in five panels on cheap paper",
    filters: [f("Manga Page", { layout: "FIVE", dots: 4 }), f("Paper Texture")],
    category: "Anime & Paint-over",
  },
  {
    name: "Magical Girl",
    desc: "Pastel light, sparkles and soft disks",
    filters: [
      f("Anime Color Grade"),
      f("Bloom"),
      f("Anime Sparkles", { amount: 0.6, threshold: 0.35, disks: 0.9 }),
    ],
    category: "Anime & Paint-over",
  },
  {
    name: "Departures Hall",
    desc: "A split-flap board behind glass",
    filters: [f("Split-Flap Board", { flaps: "LETTERS", size: 10 }), f("Bloom")],
    category: "Simulate",
  },
  {
    name: "Glorious Technicolor",
    desc: "A dye-transfer print, projected",
    filters: [f("Technicolor", { dye: 0.8, contrast: 0.5 }), f("Projection film")],
    category: "Photo",
  },
  {
    name: "Holiday Slides",
    desc: "A faded slide from the attic",
    filters: [f("Slide Projector", { film: "FADED", dust: 0.6, focus: 1.6 }), f("Film grain")],
    category: "Photo",
  },
  {
    name: "Stadium Screen",
    desc: "A video wall seen from the stands",
    filters: [f("LED Wall", { pitch: 6.1, moire: 0.35, angle: 5 }), f("Bloom")],
    category: "Simulate",
  },
  {
    name: "Broken Stream",
    desc: "A video call falling apart",
    filters: [f("Macroblock Smear", { damage: 0.7, drag: 1.6 }), f("Chromatic aberration")],
    category: "Glitch",
  },
  {
    name: "Bathroom Window",
    desc: "Ribbed glass with drops on it",
    filters: [f("Fluted Glass", { width: 28, frost: 0.4 }), f("Rain on Glass")],
    category: "Distort",
  },
  {
    name: "Street Corner",
    desc: "Stencils on a brick wall, years ago",
    filters: [
      f("Stencil Spray", { wall: "BRICK", light: 0.68, second: [40, 110, 170], drips: 0.6 }),
      f("Film grain"),
    ],
    category: "Stylize",
  },
  {
    name: "Help Me",
    desc: "A message from a small robot",
    filters: [f("Hologram", { glitch: 0.7 }), f("Bloom")],
    category: "Simulate",
  },
  {
    name: "Cracked Phone",
    desc: "Dropped once too often",
    filters: [f("Broken Screen", { cracks: 22, lines: 0.6 })],
    category: "Glitch",
  },
  {
    name: "Teenage Bedroom",
    desc: "A poster that moved house a few times",
    filters: [f("Technicolor"), f("Folded Poster", { wear: 0.7, age: 0.7 })],
    category: "Photo",
  },
  {
    name: "Saturday Night",
    desc: "A mirror ball over the crowd",
    filters: [f("Mirror Ball", { size: 0.6, spots: 1, dim: 0.85 }), f("Bloom")],
    category: "Distort",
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
    category: "Stylize",
  },
  {
    name: "Old Master",
    desc: "Oil on canvas, dark at the corners",
    filters: [f("Brush Strokes", { size: 12, detail: 0.85, vary: 0.25 }), f("Vignette")],
    category: "Stylize",
  },
  {
    name: "Summer in Arles",
    desc: "Thick yellow and blue under a hot sun",
    filters: [f("Starry Swirls", { size: 10, color: 0.85, relief: 0.6 })],
    category: "Stylize",
  },
  {
    name: "Sunday Afternoon",
    desc: "A park by the river, all in dots",
    filters: [f("Pointillism", { size: 5, divide: 0.6 })],
    category: "Stylize",
  },
  {
    name: "Travel Journal",
    desc: "Quick washes on a torn page",
    filters: [f("Watercolor", { size: 6, water: 0.65 })],
    category: "Stylize",
  },
  {
    name: "Floating World",
    desc: "A print from old Edo",
    filters: [f("Ukiyo-e", { sky: 0.8, grain: 0.6 }), f("Paper Texture")],
    category: "Stylize",
  },
  {
    name: "Golden Phase",
    desc: "Painted faces in a field of gold",
    filters: [f("Gold Leaf", { where: "DARK", amount: 0.42, pattern: 0.8 })],
    category: "Stylize",
  },
  {
    name: "Villa Wall",
    desc: "Buried for two thousand years",
    filters: [f("Fresco", { flaking: 0.5, cracks: 0.7 })],
    category: "Stylize",
  },
  {
    name: "Paris, 1911",
    desc: "The cafe table from every side",
    filters: [f("Cubist", { planes: 14, earth: 0.85, shading: 0.75 })],
    category: "Stylize",
  },
];

/** Shown first, where there is room for only a few. Varied, and good on most pictures. */
export const FEATURED_PRESETS = [
  "Amber Terminal",
  "Tempest Tubes",
  "Risograph",
  "Liquid Droplets",
  "Vaporwave Dither",
  "Torn Bitmap",
  "Retro TV",
  "Cyanotype",
].map((name) => CHAIN_PRESETS.find((preset) => preset.name === name)!);

export const PRESET_CATEGORIES = [...new Set(CHAIN_PRESETS.map((preset) => preset.category))];

export const buildPresetSignatureMap = (resolveDefaults?: DefaultsResolver) =>
  new Map(
    CHAIN_PRESETS.map(
      (preset) => [getPresetSignature(preset.filters, resolveDefaults), preset] as const,
    ),
  );
