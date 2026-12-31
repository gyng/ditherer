import { MACROS } from "../src/utils/audioVizBridge";
import { CHAIN_PRESETS } from "../src/components/ChainList/presets";
import { withArchives } from "../src/components/filterCatalog";
import { liveTabs } from "../src/components/Shell/liveTabs";
import { MENU_GROUPS } from "../src/components/Shell/menuGroups";
import { SOUND_HELP } from "../src/components/App/AudioSounds";
import { transitionExamples } from "../src/live/transitions";
import { shaderExamples } from "@gyng/ditherer-filters";
import { PANELS } from "../src/components/Shell/panels";
import { rowLabel } from "../src/ui/controls/labels";
import { PALETTE_GROUPS } from "../src/ui/controls/paletteGroups";
import { THEMES } from "../src/ui/skin";
import { SCALING_ALGORITHM_OPTIONS } from "../packages/ditherer-filters/src/constants/controlTypes";
import { paletteList } from "../packages/ditherer-filters/src/palettes";
import { THEME_CATEGORIES } from "../packages/ditherer-filters/src/palettes/user";

type Option = {
  type?: string;
  label?: string;
  desc?: string;
  options?: (Option & { name?: string; value?: unknown })[];
  default?: { optionTypes?: Record<string, Option> };
};

/** Lists that are too plain for the script to tell from other strings. */
export const listedTexts = () =>
  new Set<string>([
    ...MENU_GROUPS,
    "Filter",
    ...liveTabs,
    ...PANELS.map(({ label }) => label),
    ...THEMES.flatMap(({ label, group }) => [label, group]),
    ...withArchives.map(({ category }) => category),
    ...CHAIN_PRESETS.map(({ category }) => category),
    ...SCALING_ALGORITHM_OPTIONS.options.map(({ name }) => name ?? ""),
    ...["Stitches", "Beads", "Tiles", "Favorites", "Recent", "Archived", "Saved", "All"],
    ...[
      "on",
      "off",
      "default",
      "manual",
      "tap",
      "auto",
      "MIDI clock",
      "person",
      "agent",
      "midi",
      "source",
      "none",
      "clock",
      "audio",
    ],
    ...[
      "pad",
      "media",
      "play",
      "mix",
      "cut",
      "hold",
      "release",
      "pulse",
      "lfo",
      "unlfo",
      "nudge",
      "start",
      "stop",
      "downbeat",
      "remember",
      "editor",
      "sine",
      "triangle",
      "saw",
      "square",
      "lost",
      "stale",
      "waiting",
    ],
    // Made from a value in lists that keep English.
    ...MACROS.map((name) => `Macro ${name.slice(-1)}`),
    ...[2048, 1024, 512, 256].map((side) => `${side} px at most`),
    ...["Hold", "Ramp", "Pulse", "Release"].map((mode) => `${mode} signal`),
    ...Object.keys(shaderExamples),
    ...Object.keys(transitionExamples),
    ...["Cyan", "Magenta", "Yellow", "Black"],
    ...Object.values(SOUND_HELP),
    ...Object.keys(PALETTE_GROUPS),
    ...Object.keys(THEME_CATEGORIES),
  ]);

/** The settings of filters and what is said of filters, looks and palettes. Not their names. */
export const catalogTexts = () => {
  const texts = new Set<string>();
  const add = (text: unknown) => {
    if (typeof text === "string" && /[A-Za-z]{2}/.test(text) && !/^[A-Z]{2,4}$/.test(text))
      texts.add(text);
  };
  const addOptions = (types: Record<string, Option> = {}) => {
    for (const [name, option] of Object.entries(types)) {
      add(rowLabel(option.label || name));
      add(option.desc);
      const addChoice = (choice: Option & { name?: string; value?: unknown }) => {
        if (choice.options) {
          add(choice.label);
          choice.options.forEach(addChoice);
        } else {
          add(choice.name || String(choice.value));
          add(choice.desc);
        }
      };
      if (Array.isArray(option.options)) option.options.forEach(addChoice);
    }
  };
  for (const { filter, description } of withArchives) {
    add(description);
    addOptions(filter.optionTypes as Record<string, Option>);
  }
  for (const { name, palette } of paletteList) {
    add(name);
    addOptions(palette.optionTypes as Record<string, Option>);
  }
  for (const { desc } of CHAIN_PRESETS) add(desc);
  for (const entries of Object.values(THEME_CATEGORIES)) for (const { desc } of entries) add(desc);
  return texts;
};
