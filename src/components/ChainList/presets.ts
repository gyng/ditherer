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
    filters: [f("Ordered (Amber CRT)"), f("Scanline"), f("Bloom")],
    category: "Dithering",
  },
  {
    name: "Ditherpunk Blue Noise",
    desc: "Organic 1-bit blue-noise monochrome with tightened levels",
    filters: [f("Levels", { blackPoint: 8, whitePoint: 246 }), f("Ordered (Blue Noise 1-bit)")],
    category: "Dithering",
  },
  {
    name: "Ditherpunk Detective",
    desc: "Warm cream-and-black mystery-game look with blue-noise texture and vignette",
    filters: [
      f("Levels", { blackPoint: 12, whitePoint: 238 }),
      f("Ordered (Cream Detective)"),
      f("Vignette"),
    ],
    category: "Dithering",
  },
  {
    name: "Gameboy Screen",
    desc: "4-shade green LCD with visible scan lines and edge darkening",
    filters: [f("Ordered (Gameboy)"), f("Scanline"), f("Vignette")],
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
    desc: "Structured Bayer subject marks over a harsh 1-bit adventure-game silhouette",
    filters: [
      f("Levels", { blackPoint: 10, whitePoint: 245 }),
      f("Ordered (Bayer Subject)"),
      f("Edge trace", { renderMode: "OVERLAY", overlayMix: 0.5, lineWidth: 1 }),
    ],
    category: "Dithering",
  },
  {
    name: "PICO-8 Demake",
    desc: "Chunky pixels quantized to the PICO-8 16-color palette",
    filters: [f("Pixelate"), f("Ordered (PICO-8)"), f("Sharpen")],
    category: "Dithering",
  },
  {
    name: "Riemersma Mono",
    desc: "Hilbert-curve error diffusion with organic non-rowlike texture",
    filters: [f("Riemersma"), f("Sharpen")],
    category: "Dithering",
  },
  {
    name: "Vaporwave Dither",
    desc: "Pastel error-diffused dithering with dreamy bloom and color fringe",
    filters: [f("Floyd-Steinberg (Vaporwave test)"), f("Bloom"), f("Chromatic aberration")],
    category: "Dithering",
  },

  {
    name: "Acid Trip",
    desc: "Temporal color cycling through solarized bloom",
    filters: [f("Color Cycle"), f("Solarize"), f("Bloom")],
    category: "Color",
  },
  {
    name: "Cutout",
    desc: "Luminance-based matte cutout with clean graphic separation",
    filters: [f("Luma Matte"), f("Duotone")],
    category: "Color",
  },
  {
    name: "Duotone Poster",
    desc: "Two-tone flat poster with bold tonal contrast",
    filters: [f("Grayscale"), f("Duotone"), f("Posterize", { levels: 2 }), f("Sharpen")],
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
    name: "Hue Bands",
    desc: "Map broad hue families into a deliberate palette while keeping image structure intact",
    filters: [f("Palette Mapper by Hue Bands"), f("Sharpen")],
    category: "Color",
  },
  {
    name: "Infrared Film",
    desc: "False-color IR — white foliage, dark skies, pink cast",
    filters: [f("Infrared photography"), f("Color balance"), f("Film grain")],
    category: "Color",
  },
  {
    name: "Photo Pro",
    desc: "Gentle tonal shaping and sharpening for a polished photographic finish",
    filters: [f("Levels"), f("Curves"), f("Sharpen")],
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
    desc: "Keep one accent hue vivid while the rest falls back toward monochrome",
    filters: [f("Color Pop"), f("Vignette")],
    category: "Color",
  },
  {
    name: "Resonator",
    desc: "Motion-reactive color echo with a glowing amplified difference image",
    filters: [f("Echo Combiner"), f("Bloom"), f("Chromatic aberration")],
    category: "Color",
  },
  {
    name: "Shop Photo",
    desc: "Commercial-style tone cleanup with local contrast and vignette",
    filters: [f("Curves"), f("CLAHE"), f("Vignette")],
    category: "Color",
  },
  {
    name: "Solarized",
    desc: "Sabattier effect — partial tone reversal with boosted contrast",
    filters: [f("Solarize"), f("Levels"), f("Bloom")],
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
    desc: "Daylight environment paint-over with simplified structure, authored value colors, and atmospheric depth",
    filters: [
      f("Bilateral blur"),
      f("Anime Tone Bands", { structureScale: 6, colorSeparation: 0.25, mix: 0.72 }),
      f("Anime Color Grade", { look: "CLEAR_DAY", mix: 0.82 }),
      f("Atmospheric Haze", { strength: 0.35 }),
    ],
    category: "Anime & Paint-over",
  },
  {
    name: "Anime Clean",
    desc: "Edge-preserved smoothing, restrained cel values, balanced grading, and clean structural ink",
    filters: [
      f("Bilateral blur"),
      f("Anime Tone Bands", { structureScale: 4, colorSeparation: 0.2, mix: 0.65 }),
      f("Anime Color Grade", { look: "BALANCED", mix: 0.72 }),
      f("Anime Ink Lines", {
        source: "XDOG",
        threshold: 86,
        textureSuppression: 0.72,
        overlayMix: 0.48,
      }),
    ],
    category: "Anime & Paint-over",
  },
  {
    name: "Anime Ink Grade",
    desc: "Clean color-script pass with bilateral smoothing and restrained XDoG line compositing",
    filters: [
      f("Bilateral blur"),
      f("Anime Color Grade", { look: "BALANCED", mix: 0.8 }),
      f("Anime Ink Lines", {
        source: "XDOG",
        threshold: 82,
        sigma: 1.25,
        textureSuppression: 0.72,
        lineWidth: 0.9,
        overlayMix: 0.58,
      }),
    ],
    category: "Anime & Paint-over",
  },
  {
    name: "Graphic Anime Palette",
    desc: "Graphic ink-and-palette treatment with deliberately separated value colors and clean scale-space contours",
    filters: [
      f("Bilateral blur"),
      f("Anime Tone Bands", { structureScale: 5, colorSeparation: 0.42, mix: 0.85 }),
      f("Palette Mapper by Hue Bands"),
      f("Anime Ink Lines", { source: "XDOG", threshold: 70, lineWidth: 1.2, overlayMix: 0.74 }),
    ],
    category: "Anime & Paint-over",
  },
  {
    name: "Luminous Sky Base",
    desc: "Sky-first environment base with coherent painted clouds, broad light groups, horizon atmosphere, and restrained glow",
    filters: [
      f("Anime Sky", { cloudAmount: 0.58, cloudScale: 5.5, horizonGlow: 0.38, blend: 0.92 }),
      f("Anime Tone Bands", {
        structureScale: 7,
        highlightSteps: 5,
        colorSeparation: 0.22,
        mix: 0.55,
      }),
      f("Anime Color Grade", {
        look: "CLEAR_DAY",
        shadowCool: 0.45,
        highlightWarm: 0.36,
        mix: 0.8,
      }),
      f("Atmospheric Haze", { strength: 0.5, highlightBloom: 0.32 }),
      f("Bloom", { strength: 0.18 }),
    ],
    category: "Anime & Paint-over",
  },
  {
    name: "Soft Anime Paint",
    desc: "Foliage and texture simplification for a soft environment-paint base with a light finishing ink pass",
    filters: [
      f("Foliage Simplifier"),
      f("Kuwahara"),
      f("Anime Color Grade", { look: "BALANCED", mix: 0.7 }),
      f("Anime Ink Lines", {
        source: "XDOG",
        threshold: 104,
        sigma: 1.4,
        textureSuppression: 0.78,
        lineWidth: 0.8,
        overlayMix: 0.38,
      }),
    ],
    category: "Anime & Paint-over",
  },
  {
    name: "Blue Hour Anime",
    desc: "Cool evening color script with violet shadows, cyan edge light, and a restrained luminous finish",
    filters: [
      f("Anime Tone Bands", {
        shadowTint: [72, 76, 143],
        highlightTint: [225, 188, 222],
        colorSeparation: 0.38,
        mix: 0.7,
      }),
      f("Anime Color Grade", {
        look: "BLUE_HOUR",
        shadowCool: 0.58,
        highlightWarm: 0.24,
        mix: 0.9,
      }),
      f("Anime Rim Light", { angle: -42, color: [104, 222, 255], intensity: 0.68, halo: 0.36 }),
      f("Bloom", { strength: 0.12 }),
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
    name: "Ghost",
    desc: "Temporal echo with soft glow — moving subjects leave ghostly trails",
    filters: [f("Long Exposure", { mode: "BLEND", blendFactor: 0.7 }), f("Bloom")],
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
    name: "Band Pass",
    desc: "Middle image frequencies isolated into a technical texture-study view",
    filters: [f("Frequency Filter"), f("Bloom")],
    category: "Advanced",
  },
  {
    name: "Spectral Ghost",
    desc: "Full-strength FFT phase scramble — same frequency signature, scrambled geometry becomes textural noise clouds",
    filters: [f("FFT Phase Scramble", { amount: 1 }), f("Bloom")],
    category: "Advanced",
  },
  {
    name: "Autocorrelation Halo",
    desc: "Full FFT dephase — image collapses into its own autocorrelation, a symmetric feature halo around the origin",
    filters: [f("FFT Dephase", { amount: 1 }), f("Bloom")],
    category: "Advanced",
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
    name: "Weave Killer",
    desc: "Inverted angular wedge on the diagonal — removes 45° weaves while preserving horizontal/vertical structure",
    filters: [f("FFT Angular Wedge", { angle: 45, wedge: 20, invert: true })],
    category: "Advanced",
  },
  {
    name: "Phase Skeleton",
    desc: "FFT phase-only reconstruction — strips magnitude information so only structural edges remain, levels stretch brings them out",
    filters: [f("FFT Phase Only"), f("Levels")],
    category: "Advanced",
  },
  {
    name: "Illumination Flatten",
    desc: "Homomorphic filter removes uneven lighting then a sharpen pass brings detail back",
    filters: [f("FFT Homomorphic"), f("Sharpen")],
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
    name: "Turing Spots",
    desc: "Gray-Scott leopard-spot Turing pattern seeded from the image",
    filters: [f("Reaction-Diffusion", { preset: "SPOTS", mode: "OVERLAY" })],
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
    desc: "Treat the image as glass — bright caustic webs where gradients converge",
    filters: [f("Caustics"), f("Bloom")],
    category: "Advanced",
  },
  {
    name: "Flow Painting",
    desc: "Curl noise streamlines blended with thick painterly strokes",
    filters: [f("Flow field"), f("Oil painting"), f("Bloom")],
    category: "Advanced",
  },
  {
    name: "Fractal Overlay",
    desc: "Mandelbrot fractal with source image colors and edge glow",
    filters: [f("Fractal"), f("Edge glow"), f("Bloom")],
    category: "Advanced",
  },
  {
    name: "Infinite Tunnel",
    desc: "Zooming recursive video feedback with optional rainbow-vortex energy and fractal bloom",
    filters: [f("Video feedback"), f("Bloom")],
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
    name: "Motion Compass",
    desc: "Animated motion arrows reveal direction changes like a technical field overlay",
    filters: [
      f("Motion Vectors", {
        display: "OVERLAY",
        colorMode: "DIRECTION",
        glyphMode: "NEEDLE",
        sourceMode: "LUMA",
        temporalSmoothing: 0.45,
        spatialSmoothing: 0.35,
        backgroundDim: 0.55,
      }),
    ],
    category: "Advanced",
  },
  {
    name: "Stargate",
    desc: "Temporal slit scan with chromatic aberration and glow",
    filters: [f("Slit scan"), f("Chromatic aberration"), f("Bloom")],
    category: "Advanced",
  },
  {
    name: "Traffic Trails",
    desc: "Motion vectors plus glow for a kinetic traffic-map feel on live footage",
    filters: [
      f("Motion Vectors", {
        display: "TRAILS",
        colorMode: "MAGNITUDE",
        glyphMode: "DOT",
        sourceMode: "LUMA",
        temporalSmoothing: 0.55,
        spatialSmoothing: 0.25,
        trailDecay: 0.92,
        backgroundDim: 0.3,
      }),
      f("Bloom"),
      f("Chromatic aberration"),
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
    name: "Heat Shimmer",
    desc: "Motion-reactive heat distortion with glow",
    filters: [f("Wake turbulence"), f("Bloom")],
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
    desc: "Corrupted broadcast — smeared I-frames, split channels, shifted lines",
    filters: [f("Datamosh"), f("Channel separation"), f("Scan line shift")],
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
    name: "Legacy LUT Collapse",
    desc: "Indexed palette table drifts while bitplane bursts erode color significance",
    filters: [f("Palette Index Drift"), f("Bitplane Dropout"), f("Ordered")],
    category: "Glitch",
  },
  {
    name: "Panorama Glitch",
    desc: "Temporal slit scan with JPEG corruption",
    filters: [f("Slit scan"), f("JPEG artifact")],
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
    desc: "Render the image as a grid of ASCII characters sized by luminance",
    filters: [f("ASCII"), f("Sharpen")],
    category: "Stylize",
  },
  {
    name: "Cel Panel",
    desc: "Flat cartoon shading with crisp ink contours",
    filters: [f("Toon / Cel Shade"), f("Vignette")],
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
    desc: "Fixed-pitch impact dots on warm aged paper",
    filters: [
      f("Dot matrix", { dotSize: 2, spacing: 1, inkDensity: 1 }),
      f("Sepia", { intensity: 0.4 }),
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
    name: "Ghost Dance",
    desc: "Chronophotography ghosts with bloom, balancing Marey-style strobing and dreamy color-fringed echoes",
    filters: [f("Chronophotography"), f("Bloom"), f("Chromatic aberration")],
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
    desc: "Warm-toned halftone print with film grain texture",
    filters: [f("Sepia"), f("Halftone"), f("Film grain")],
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
    name: "Neon Afterglow",
    desc: "Neon edges with complementary-colored ghosts",
    filters: [f("Edge glow"), f("After-image"), f("Bloom")],
    category: "Stylize",
  },
  {
    name: "Night City",
    desc: "Posterized neon signage and glowing street-edge contours without the CRT simulation layer",
    filters: [f("Posterize edges"), f("Chromatic aberration"), f("Bloom")],
    category: "Stylize",
  },
  {
    name: "Pixel Art",
    desc: "Chunky pixels quantized to limited colors then upscaled crisp",
    filters: [f("Pixelate"), f("Quantize (No dithering)"), f("Pixel art upscale")],
    category: "Stylize",
  },
  {
    name: "POV Display",
    desc: "Horizontal bands each show a slightly different recent moment",
    filters: [f("POV Bands")],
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
    name: "Sprite Sheet",
    desc: "Game-like chunky color blocks with bold sprite borders",
    filters: [f("Pixelate"), f("Pixel outline"), f("Posterize", { levels: 2 })],
    category: "Stylize",
  },
  {
    name: "Stained Glass",
    desc: "Voronoi cells with dark leading and glowing colored glass",
    filters: [
      f("Stained glass", { cellSize: 14, leadingWidth: 1 }),
      f("Bloom", { threshold: 130 }),
    ],
    category: "Stylize",
  },
  {
    name: "Stop-Mo Comic",
    desc: "Choppy held frames with flatter comic-style tones",
    filters: [f("Stop Motion"), f("Posterize", { levels: 2 })],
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
    desc: "Wet-on-wet pigment diffusion with edge blooms and soft posterization",
    filters: [
      f("Watercolor bleed", { iterations: 18, flow: 0.3, wetness: 0.8, edgeBloom: 0.6 }),
      f("Posterize edges"),
    ],
    category: "Stylize",
  },
  {
    name: "Topographic Map",
    desc: "SDF isolines over a painted fill — feels like a printed contour map",
    filters: [
      f("Gaussian blur"),
      f("SDF Stylize", { mode: "ISOLINES", spacing: 10, thickness: 1 }),
    ],
    category: "Stylize",
  },
  {
    name: "Bevelled Emblem",
    desc: "Distance-field bevel stylisation — the brightest shapes punch out in relief",
    filters: [f("SDF Stylize", { mode: "BEVEL", spacing: 24 })],
    category: "Stylize",
  },
  {
    name: "Silk Flow",
    desc: "Line Integral Convolution along edge tangents — silky directional streaks over colour",
    filters: [f("Line Integral Convolution", { length: 24, steps: 32 })],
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
    desc: "Paper-and-ink flow crosshatch with sepia paper",
    filters: [f("Flow Crosshatch", { spacing: 6 }), f("Sepia")],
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
    name: "CMOS Phone Video",
    desc: "Modern phone-sensor artifacts: demosaic texture, rolling readout skew, and clipped highlight charge",
    filters: [
      f("Bayer Sensor", { method: "EDGE_AWARE", sensorNoise: 0.02 }),
      f("Rolling Shutter", { readout: 0.75, skew: 12, wobble: 1.5 }),
      f("CCD Charge Smear", { threshold: 0.92, strength: 0.35, length: 7 }),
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
    name: "Frame Diff",
    desc: "Technical frame-to-frame motion highlight on a dark background",
    filters: [f("Motion Analysis", { renderMode: "DIFFERENCE", source: "PREVIOUS_FRAME" })],
    category: "Simulate",
  },
  {
    name: "Heat Vision",
    desc: "Motion detection with bloom glow — thermal camera aesthetic",
    filters: [
      f("Motion Analysis", { renderMode: "HEATMAP", source: "EMA" }),
      f("Bloom"),
      f("Color shift"),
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
    name: "Metadata Mistake",
    desc: "Wrong decode assumptions layered over wavelet and block-codec damage with hard edge recovery",
    filters: [
      f("Metadata Mismatch Decode"),
      f("Wavelet Codec", { scale: 4, quality: 28, detailLoss: 0.8 }),
      f("JPEG artifact"),
      f("Sharpen"),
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
    name: "Motion Rain",
    desc: "Motion-mask reveal driving Matrix rain — rain only falls where the camera actually sees movement",
    filters: [
      f("Motion Analysis", { renderMode: "MASK", source: "EMA", threshold: 8, sensitivity: 5 }),
      f("Matrix rain", {
        sourceInfluence: 1,
        classicGreen: true,
        motionSensitivity: 0,
        density: 1.5,
        trailLength: 20,
      }),
    ],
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
    name: "Privacy Mode",
    desc: "Moving areas heavily pixelated and blurred",
    filters: [f("Motion pixelate"), f("Gaussian blur")],
    category: "Simulate",
  },
  {
    name: "Receipt Printer",
    desc: "Narrow thermal receipt — low-res dots with ink fade",
    filters: [f("Thermal printer"), f("Film grain")],
    category: "Simulate",
  },
  {
    name: "Retinal Burn",
    desc: "Bright objects leave complementary-colored after-images",
    filters: [f("After-image"), f("Bloom")],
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
    desc: "Monochrome rolling-shutter feed with an explicit motion-analysis overlay for moving subjects",
    filters: [
      f("Rolling Shutter", { readout: 0.7, skew: 6, wobble: 1 }),
      f("Grayscale"),
      f("Motion Analysis", { renderMode: "MASK", source: "EMA" }),
      f("Scanline"),
      f("Film grain"),
    ],
    category: "Simulate",
  },
  {
    name: "Shutter Smear",
    desc: "Slow-shutter averaging with soft tonal drag across motion",
    filters: [f("Long Exposure", { mode: "SHUTTER", windowSize: 8 }), f("Levels")],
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
    name: "Surveillance Wall",
    desc: "Tiles updating at staggered rates with scanlines and grain",
    filters: [f("Time mosaic"), f("Scanline"), f("Film grain")],
    category: "Simulate",
  },
  {
    name: "Thermal",
    desc: "FLIR-style heat map with posterized temperature bands",
    filters: [f("Thermal camera"), f("Posterize", { levels: 2 }), f("Bloom")],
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
    name: "Wavelet Breakdown",
    desc: "Low-quality wavelet reconstruction pushed through metadata damage and sharp digital recovery",
    filters: [
      f("Wavelet Codec", {
        scale: 8,
        channels: "CHROMA",
        quality: 16,
        detailLoss: 0.9,
        ringing: 0.5,
      }),
      f("Metadata Mismatch Decode"),
      f("Sharpen"),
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
    filters: [f("Atkinson (Mac)"), f("Liquid Glass", { shape: "DOCK", frost: 0.5, size: 1 })],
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
    desc: "A JPEG with pieces missing from one burst of errors",
    filters: [
      f("Glitch", {
        errors: 6,
        area: "BURST",
        errDrop: true,
        errSubstitute: false,
        hold: true,
        seed: 12,
      }),
      f("Chromatic aberration"),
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
      f("Ordered (Blue Noise 1-bit)"),
      f("Duotone", {
        shadowColor: [14, 24, 74],
        highlightColor: [255, 214, 170],
        paperColor: [255, 236, 214],
      }),
    ],
    category: "Dithering",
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
