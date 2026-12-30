import risograph from "./risograph";
import { motionBrush } from "./kinetic";
import { orphanCleanup, tileRestriction } from "./pixelCraft";
import type { FilterListEntry } from "./types";
import * as palettes from "../palettes/index";
import { THEMES } from "../palettes/user";
import { atkinson, floydSteinberg } from "./errorDiffusing";
import nCandidateDither, {
  ALGO as NC_ALGO_OPT,
  COLORSPACE as NC_COLORSPACE,
} from "./nCandidateDither";
import ordered, {
  BAYER_4X4,
  BAYER_8X8,
  BLUE_NOISE_64X64,
  THRESHOLD_POLARITY,
  WHITE_NOISE_64X64,
} from "./ordered";
import woodcut from "./woodcut";
import colorPop from "./colorPop";
import watercolorBleed from "./watercolorBleed";
import despeckle from "./despeckle";
import fftLogPolar from "./fftLogPolar";

// Historical display names are also keys in saved looks.
export const archivedCatalog = [
  {
    id: "orphan-pixel-cleanup",
    displayName: "Orphan Pixel Cleanup",
    filter: orphanCleanup,
    category: "Archived",
    description: "Merge small isolated islands into neighboring colors",
  },
  {
    id: "tile-palette-restriction",
    displayName: "Tile Palette Restriction",
    filter: tileRestriction,
    category: "Archived",
    description: "Limit the colors available within each tile",
  },
  {
    id: "motion-brush",
    displayName: "Motion Brush",
    filter: motionBrush,
    category: "Archived",
    description: "Layer strokes where the picture moves",
  },

  {
    id: "atkinson-macintosh-ii-color-test",
    displayName: "Atkinson (Macintosh II color test)",
    category: "Archived",
    description: "Atkinson dithering with the original Macintosh II 16-color palette",
    filter: {
      ...atkinson,
      options: {
        palette: {
          ...palettes.user,
          options: { colors: THEMES.MAC2 },
        },
      },
    },
  },
  {
    id: "atkinson-mondrian",
    displayName: "Atkinson (Mondrian)",
    category: "Archived",
    description: "Atkinson dithering with Mondrian's 5-color De Stijl palette",
    filter: {
      ...atkinson,
      options: {
        palette: {
          ...palettes.user,
          options: { colors: THEMES.MONDRIAN },
        },
      },
    },
  },
  {
    id: "floyd-steinberg-cga-test",
    displayName: "Floyd-Steinberg (CGA test)",
    category: "Archived",
    description: "Floyd-Steinberg with the 16-color CGA palette",
    filter: {
      ...floydSteinberg,
      options: {
        palette: {
          ...palettes.user,
          options: { colors: THEMES.CGA },
        },
      },
    },
  },
  {
    id: "floyd-steinberg-synthwave",
    displayName: "Floyd-Steinberg (Synthwave)",
    category: "Archived",
    description: "Floyd-Steinberg with a neon synthwave/outrun palette",
    filter: {
      ...floydSteinberg,
      options: {
        palette: {
          ...palettes.user,
          options: { colors: THEMES.SYNTHWAVE },
        },
      },
    },
  },
  {
    id: "floyd-steinberg-vaporwave-test",
    displayName: "Floyd-Steinberg (Vaporwave test)",
    category: "Archived",
    description: "Floyd-Steinberg with a pastel vaporwave palette",
    filter: {
      ...floydSteinberg,
      options: {
        palette: {
          ...palettes.user,
          options: { colors: THEMES.VAPORWAVE },
        },
      },
    },
  },
  {
    id: "n-candidate-knoll",
    displayName: "N-Candidate (Knoll)",
    category: "Archived",
    description:
      "Thomas Knoll's pattern dither, as used in Photoshop — each candidate compensates for the previous one's error",
    filter: {
      ...nCandidateDither,
      options: { ...nCandidateDither.options, algo: NC_ALGO_OPT.KNOLL },
    },
  },
  {
    id: "n-candidate-yliluoma-2",
    displayName: "N-Candidate (Yliluoma 2)",
    category: "Archived",
    description:
      "Joel Yliluoma's 2011 algorithm #2 as originally published — fraction sweep with a luma-weighted color difference",
    filter: {
      ...nCandidateDither,
      options: {
        ...nCandidateDither.options,
        algo: NC_ALGO_OPT.EMA_SWEEP,
        lumaWeighted: true,
      },
    },
  },
  {
    id: "n-candidate-ema-constant",
    displayName: "N-Candidate (EMA-Constant)",
    category: "Archived",
    description:
      "Simplified Yliluoma with a fixed 0.3 mixing factor — lighter dithering, the cheapest of the family",
    filter: {
      ...nCandidateDither,
      options: { ...nCandidateDither.options, algo: NC_ALGO_OPT.EMA_CONSTANT },
    },
  },
  {
    id: "n-candidate-cga-luma-weighted",
    displayName: "N-Candidate (CGA, luma-weighted)",
    category: "Archived",
    description:
      "N-candidate dithering to the CGA 16-color palette, desaturated first so the match favors green and bright tones",
    filter: {
      ...nCandidateDither,
      options: {
        ...nCandidateDither.options,
        colorspace: NC_COLORSPACE.LIQ,
        palette: { ...palettes.user, options: { colors: THEMES.CGA } },
      },
    },
  },
  {
    id: "ordered-blue-noise-1-bit",
    displayName: "Ordered (Blue Noise 1-bit)",
    category: "Archived",
    description: "Organic 1-bit ordered dithering with a void-and-cluster blue-noise threshold map",
    filter: {
      ...ordered,
      options: {
        ...ordered.options,
        thresholdMap: BLUE_NOISE_64X64,
        thresholdPolarity: THRESHOLD_POLARITY.SHADOW,
        palette: { ...palettes.nearest, options: { levels: 2 } },
      },
    },
  },
  {
    id: "ordered-bayer-subject",
    displayName: "Ordered (Bayer Subject)",
    category: "Archived",
    description:
      "High-structure 1-bit Bayer dither intended for edges, figures, and foreground emphasis",
    filter: {
      ...ordered,
      options: {
        ...ordered.options,
        thresholdMap: BAYER_8X8,
        thresholdPolarity: THRESHOLD_POLARITY.CLASSIC,
        palette: { ...palettes.nearest, options: { levels: 2 } },
      },
    },
  },
  {
    id: "ordered-amber-crt",
    displayName: "Ordered (Amber CRT)",
    category: "Archived",
    description: "Ordered dithering with 4-shade amber phosphor CRT tones",
    filter: {
      ...ordered,
      options: {
        ...ordered.options,
        palette: {
          ...palettes.user,
          options: { colors: THEMES.PHOSPHOR_AMBER },
        },
      },
    },
  },
  {
    id: "ordered-cream-detective",
    displayName: "Ordered (Cream Detective)",
    category: "Archived",
    description: "Cream-and-black 1-bit ordered dithering for monochrome mystery-game art",
    filter: {
      ...ordered,
      options: {
        ...ordered.options,
        thresholdMap: BLUE_NOISE_64X64,
        thresholdPolarity: THRESHOLD_POLARITY.SHADOW,
        palette: {
          ...palettes.user,
          options: {
            colors: [
              [22, 18, 16, 255],
              [236, 218, 176, 255],
            ],
          },
        },
      },
    },
  },
  {
    id: "ordered-fallwell-greenboy",
    displayName: "Ordered (Fallwell Greenboy)",
    category: "Archived",
    description: "Ordered dithering with a muted green Gameboy-style palette",
    filter: {
      ...ordered,
      options: {
        ...ordered.options,
        palette: {
          ...palettes.user,
          options: { colors: THEMES.FALLWELL_GREENBOY },
        },
      },
    },
  },
  {
    id: "ordered-gameboy",
    displayName: "Ordered (Gameboy)",
    category: "Archived",
    description: "Ordered dithering with the 4-shade Gameboy green palette",
    filter: {
      ...ordered,
      options: {
        ...ordered.options,
        palette: {
          ...palettes.user,
          options: { colors: THEMES.GAMEBOY },
        },
      },
    },
  },
  {
    id: "ordered-pico-8",
    displayName: "Ordered (PICO-8)",
    category: "Archived",
    description: "Ordered dithering with the PICO-8 fantasy console 16-color palette",
    filter: {
      ...ordered,
      options: {
        ...ordered.options,
        palette: {
          ...palettes.user,
          options: { colors: THEMES.PICO8 },
        },
      },
    },
  },
  {
    id: "ordered-windows-16-color",
    displayName: "Ordered (Windows 16-color)",
    category: "Archived",
    description: "4x4 Bayer ordered dithering with the classic Windows 16-color palette",
    filter: {
      ...ordered,
      options: {
        ...ordered.options,
        thresholdMap: BAYER_4X4,
        palette: {
          ...palettes.user,
          options: { colors: THEMES.CGA },
        },
      },
    },
  },
  {
    id: "ordered-white-noise-1-bit",
    displayName: "Ordered (White Noise 1-bit)",
    category: "Archived",
    description:
      "Deterministic white-noise threshold dithering — noisy but shader-friendly and repeatable",
    filter: {
      ...ordered,
      options: {
        ...ordered.options,
        thresholdMap: WHITE_NOISE_64X64,
        thresholdPolarity: THRESHOLD_POLARITY.CLASSIC,
        palette: { ...palettes.nearest, options: { levels: 2 } },
      },
    },
  },
  {
    id: "color-pop",
    displayName: "Color Pop",
    filter: colorPop,
    category: "Archived",
    description: "Preserve one hue family while muting the rest toward monochrome",
  },
  {
    id: "watercolor-bleed",
    displayName: "Watercolor bleed",
    filter: watercolorBleed,
    category: "Archived",
    description:
      "Stylized eight-neighbor pigment diffusion with edge deposition and multiscale paper fibers",
  },
  {
    id: "woodcut-ukiyo-e",
    displayName: "Woodcut (Ukiyo-e)",
    category: "Archived",
    description: "Woodcut with Japanese woodblock print colors — sumi ink on cream paper",
    filter: {
      ...woodcut,
      options: {
        ...woodcut.options,
        inkColor: THEMES.UKIYO_E[0].slice(0, 3),
        paperColor: THEMES.UKIYO_E[6].slice(0, 3),
      },
    },
  },
  {
    id: "despeckle",
    displayName: "Despeckle",
    filter: despeckle,
    category: "Archived",
    description: "Adaptive noise removal — smooths noisy areas while preserving structured detail",
  },
  {
    id: "fft-log-polar",
    displayName: "FFT Log-Polar",
    filter: fftLogPolar,
    category: "Archived",
    description:
      "Log-polar remap of the FFT magnitude — rotation/scale invariance up to translation",
  },
  {
    id: "risograph-legacy",
    displayName: "Risograph (legacy)",
    filter: risograph,
    category: "Archived",
    description: "Two ink colors with slipped plates, grain and bleed, and tinted paper",
  },
] satisfies FilterListEntry[];
