import { readPreference } from "utils/preferences";
export type Skin = "modern" | "win98" | "xp" | "aero" | "aqua";

export const THEME_STORAGE_KEY = "ditherer-theme";
/** Follows the system light or dark setting. */
export const DEFAULT_THEME = "modern";

export type ThemeOption = { value: string; label: string; group: string; skin: Skin };

export const THEMES: ReadonlyArray<ThemeOption> = [
  { value: DEFAULT_THEME, label: "System", group: "Modern", skin: "modern" },
  { value: "modern-light", label: "Light", group: "Modern", skin: "modern" },
  { value: "modern-dark", label: "Dark", group: "Modern", skin: "modern" },
  { value: "dark-grey", label: "Grey", group: "Modern", skin: "modern" },
  { value: "dark-charcoal", label: "Dark Grey", group: "Modern", skin: "modern" },
  { value: "light-solarized", label: "Solarized Light", group: "Classics", skin: "modern" },
  { value: "light-gruvbox", label: "Gruvbox Light", group: "Classics", skin: "modern" },
  { value: "light-latte", label: "Catppuccin Latte", group: "Classics", skin: "modern" },
  { value: "light-dawn", label: "Rosé Pine Dawn", group: "Classics", skin: "modern" },
  { value: "dark-solarized", label: "Solarized Dark", group: "Classics", skin: "modern" },
  { value: "dark-gruvbox", label: "Gruvbox Dark", group: "Classics", skin: "modern" },
  { value: "dark-dracula", label: "Dracula", group: "Classics", skin: "modern" },
  { value: "dark-mocha", label: "Catppuccin Mocha", group: "Classics", skin: "modern" },
  { value: "dark-tokyo", label: "Tokyo Night", group: "Classics", skin: "modern" },
  { value: "default", label: "Windows 98 Classic", group: "Windows", skin: "win98" },
  { value: "rainy-day", label: "Windows 98 Rainy Day", group: "Windows", skin: "win98" },
  { value: "win98-storm", label: "Windows 98 Storm", group: "Windows", skin: "win98" },
  { value: "win98-desert", label: "Windows 98 Desert", group: "Windows", skin: "win98" },
  { value: "win98-spruce", label: "Windows 98 Spruce", group: "Windows", skin: "win98" },
  { value: "win98-slate", label: "Windows 98 Slate", group: "Windows", skin: "win98" },
  { value: "xp", label: "Windows XP", group: "Windows", skin: "xp" },
  { value: "aero", label: "Windows 7 Aero", group: "Windows", skin: "aero" },
  { value: "aqua-blue", label: "Aqua Blue", group: "Mac OS X", skin: "aqua" },
  { value: "aqua-graphite", label: "Aqua Graphite", group: "Mac OS X", skin: "aqua" },
];

export const readStoredTheme = () => {
  const stored = readPreference(THEME_STORAGE_KEY);
  return THEMES.some((option) => option.value === stored) ? stored! : DEFAULT_THEME;
};

/** index.html applies the same attributes before first paint; keep them in step. */
export const applyTheme = (theme: string) => {
  const root = document.documentElement;
  root.dataset.skin = THEMES.find((option) => option.value === theme)?.skin ?? "modern";
  root.dataset.theme = theme;
  // The title bar of the installed app, and that of a phone's browser, which index.html sets for
  // light and dark.
  const color = theme === DEFAULT_THEME ? "" : getComputedStyle(document.body).backgroundColor;
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    meta.dataset.own ??= meta.content;
    meta.content = color || meta.dataset.own;
  }
};
