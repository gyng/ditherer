import { MACROS } from "../src/utils/audioVizBridge";
import { CHAIN_PRESETS } from "../src/components/ChainList/presets";
import { withArchives } from "../src/components/filterCatalog";
import { TAB_LABELS } from "../src/components/Shell/liveTabs";
import { MENU_GROUPS } from "../src/components/Shell/menuGroups";
import { SOUND_HELP } from "../src/components/App/AudioSounds";
import { transitionExamples } from "../src/live/transitions";
import { shaderExamples } from "@gyng/ditherer-filters";
import { PANELS } from "../src/components/Shell/panels";
import { rowLabel } from "../src/ui/controls/labels";
import { PALETTE_GROUPS } from "../src/ui/controls/paletteGroups";
import { THEMES } from "../src/ui/skin";
import { SCALING_ALGORITHM_OPTIONS } from "../packages/ditherer-filters/src/constants/controlTypes";
import { FIXED } from "../src/components/Shell/ShortcutsDialog";
import { paletteList } from "../packages/ditherer-filters/src/palettes";
import { THEME_CATEGORIES } from "../packages/ditherer-filters/src/palettes/user";

type Option = {
  type?: string;
  label?: string;
  desc?: string;
  options?: (Option & { name?: string; value?: unknown })[];
  default?: { optionTypes?: Record<string, Option> };
};

/** Lists that are too plain for the script to tell from other strings, with what they are. */
export const listedTexts = (): [place: string, texts: string[]][] => [
  ["heading in Menu", MENU_GROUPS],
  ["LooksBrowser, one filter among looks", ["Filter"]],
  [
    "what a hand does with the mouse or on the screen, in Keyboard shortcuts",
    FIXED.slice(1)
      .flatMap(({ rows }) => rows.map(({ keys }) => keys))
      .filter((keys) => / /.test(keys)),
  ],
  ["wave that moves a setting in Live", ["Square##wave"]],
  ["unit of time, in Slideshow", ["seconds", "beats"]],
  ["tab of Live", Object.values(TAB_LABELS)],
  ["panel beside the picture", PANELS.map(({ label }) => label)],
  ["color theme of the app", THEMES.map(({ label }) => label)],
  ["group of color themes of the app", THEMES.map(({ group }) => group)],
  ["group of filters", withArchives.map(({ category }) => category)],
  ["group of looks", CHAIN_PRESETS.map(({ category }) => category)],
  ["way of scaling a picture", SCALING_ALGORITHM_OPTIONS.options.map(({ name }) => name ?? "")],
  ["PatternDialog, what a pattern counts", ["Stitches", "Beads", "Tiles##of a printed pattern"]],
  ["group in a list", ["Favorites", "Recent", "Archived", "Saved", "All"]],
  [
    "state in Live, inside a line of text",
    ["on", "off", "default", "manual", "tap", "auto", "MIDI clock", "person", "agent", "midi"],
  ],
  ["state in Live, inside a line of text", ["source", "none", "clock", "audio"]],
  [
    "what a cue in Live does, in its form and in the log",
    ["pad", "media", "play", "mix", "cut", "hold", "release", "pulse", "lfo", "unlfo", "nudge"],
  ],
  [
    "what a cue in Live does, in its form and in the log",
    ["start", "stop", "downbeat", "remember", "editor"],
  ],
  ["wave that moves a setting in Live", ["sine", "triangle", "saw", "square"]],
  ["state of a connection in Live", ["lost", "stale", "waiting"]],
  // Made from a value in lists that keep English.
  ["knob in Mixer", MACROS.map((name) => `Macro ${name.slice(-1)}`)],
  [
    "BatchDialog, longest side of the pictures",
    [2048, 1024, 512, 256].map((side) => `${side} px at most`),
  ],
  [
    "button in Live that takes over a sound signal",
    ["Hold", "Ramp", "Pulse", "Release"].map((mode) => `${mode} signal`),
  ],
  ["example of a shader", Object.keys(shaderExamples)],
  ["example of a transition between two pictures", Object.keys(transitionExamples)],
  ["printing ink", ["Cyan", "Magenta", "Yellow", "Black"]],
  ["Mixer, help of a sound signal", Object.values(SOUND_HELP)],
  ["pill in the list of palettes", Object.keys(PALETTE_GROUPS)],
  ["heading in the list of palettes", Object.keys(THEME_CATEGORIES)],
];

/** The settings of filters and what is said of filters, looks and palettes, with their places. Not their names. */
export const catalogTexts = () => {
  const texts = new Map<string, string[]>();
  const add = (text: unknown, place: string) => {
    if (typeof text !== "string" || !/[A-Za-z]{2}/.test(text) || /^[A-Z]{2,4}$/.test(text)) return;
    const places = texts.get(text) ?? [];
    if (!places.includes(place)) places.push(place);
    texts.set(text, places);
  };
  const addOptions = (types: Record<string, Option> = {}, owner: string) => {
    for (const [name, option] of Object.entries(types)) {
      const label = rowLabel(option.label || name);
      add(label, `${owner}, setting${option.desc ? `: ${option.desc}` : ""}`);
      add(option.desc, `${owner}, help of ${label}`);
      const addChoice = (choice: Option & { name?: string; value?: unknown }) => {
        if (choice.options) {
          add(choice.label, `${owner}, heading in ${label}`);
          choice.options.forEach(addChoice);
        } else {
          const shown = choice.name || String(choice.value);
          add(shown, `${owner}, choice of ${label}${choice.desc ? `: ${choice.desc}` : ""}`);
          add(choice.desc, `${owner}, help of ${label}: ${shown}`);
        }
      };
      if (Array.isArray(option.options)) option.options.forEach(addChoice);
    }
  };
  for (const { displayName, filter, description } of withArchives) {
    add(description, `${displayName}, about the filter`);
    addOptions(filter.optionTypes as Record<string, Option>, displayName);
  }
  for (const { name, palette } of paletteList) {
    add(name, "kind of palette");
    addOptions(palette.optionTypes as Record<string, Option>, `Palette ${name}`);
  }
  for (const { name, desc } of CHAIN_PRESETS) add(desc, `${name}, about the look`);
  for (const [category, entries] of Object.entries(THEME_CATEGORIES))
    for (const { desc } of entries) add(desc, `about a palette in ${category}`);
  return texts;
};
