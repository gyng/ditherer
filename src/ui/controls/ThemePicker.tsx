import { showArchivedPalettes } from "../archiveSettings";
import { useState } from "react";
import { Command } from "cmdk";
import {
  ARCHIVED_THEMES,
  getThemeDescription,
  THEME_CATEGORIES,
  THEMES,
} from "@gyng/ditherer-filters";
import { SAVED_PALETTE_PREFIX, type PaletteColor } from "./paletteHelpers";
import { Caret } from "../Caret";
import { cx } from "../cx";
import { Popover } from "../Popover";
import surface from "../surface.module.css";
import s from "./ThemePicker.module.css";

type ThemePickerProps = {
  /** Key in THEMES, or null when the colors match no theme. */
  current: string | null;
  favorites: string[];
  recents: string[];
  onSelect: (name: string) => void;
};

const themeLabel = (key: string) =>
  key.startsWith(SAVED_PALETTE_PREFIX) ? key.slice(SAVED_PALETTE_PREFIX.length) : key;

/** Hard color bands, so a theme can be recognised without choosing it. */
const bands = (colors: PaletteColor[]) => {
  // As many as can be told apart, taken from all over a large palette.
  const count = Math.min(colors.length, 32);
  const shown = Array.from(
    { length: count },
    (_, index) => colors[Math.floor((index * colors.length) / count)]!,
  );
  const stops = shown.map(
    ([r, g, b], index) =>
      `rgb(${r} ${g} ${b}) ${(index / shown.length) * 100}% ${((index + 1) / shown.length) * 100}%`,
  );
  return stops.length ? `linear-gradient(to right, ${stops.join(", ")})` : "none";
};

const themeGroups = (favorites: string[], recents: string[], query: string, archived: boolean) => {
  const needle = query.trim().toLowerCase();
  const matches = (key: string) =>
    Object.prototype.hasOwnProperty.call(THEMES, key) &&
    (archived || !ARCHIVED_THEMES[key]) &&
    (!needle || `${key} ${getThemeDescription(key) ?? ""}`.toLowerCase().includes(needle));
  return [
    { label: "Favorites", keys: favorites },
    { label: "Recent", keys: recents },
    {
      label: "Saved",
      keys: Object.keys(THEMES).filter((key) => key.startsWith(SAVED_PALETTE_PREFIX)),
    },
    ...Object.entries(THEME_CATEGORIES).map(([label, entries]) => ({
      label,
      keys: entries.map((entry) => entry.key),
    })),
    { label: "Archived", keys: Object.keys(ARCHIVED_THEMES) },
  ]
    .map((group) => ({ ...group, keys: group.keys.filter(matches) }))
    .filter((group) => group.keys.length > 0);
};

export const ThemePicker = ({ current, favorites, recents, onSelect }: ThemePickerProps) => {
  const archived = showArchivedPalettes.use();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const label = current ? themeLabel(current) : "Custom";
  return (
    <Popover
      label="Palette theme"
      align="end"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setQuery("");
      }}
      trigger={
        <button
          type="button"
          data-part="select"
          className={s.trigger}
          aria-label={`Palette theme, ${label}`}
        >
          <span className={s.current}>{label}</span>
          <Caret />
        </button>
      }
    >
      <Command className={s.command} label="Palette themes" shouldFilter={false} loop>
        <Command.Input
          data-part="text-field"
          className={s.search}
          placeholder="Search palettes"
          value={query}
          onValueChange={setQuery}
        />
        <Command.List className={cx(surface.titles, s.list)}>
          <Command.Empty className={s.empty}>No palettes match.</Command.Empty>
          {themeGroups(favorites, recents, query, archived).map((group) => (
            <Command.Group key={group.label} heading={group.label} className={surface.titled}>
              {group.keys.map((key) => (
                <Command.Item
                  key={key}
                  value={`${group.label}/${key}`}
                  data-part="item"
                  className={cx(surface.item, s.item)}
                  data-tip={getThemeDescription(key) ?? undefined}
                  onSelect={() => {
                    onSelect(key);
                    setOpen(false);
                  }}
                >
                  <span className={s.name}>{themeLabel(key)}</span>
                  <span className={s.bands} style={{ background: bands(THEMES[key]) }} />
                </Command.Item>
              ))}
            </Command.Group>
          ))}
        </Command.List>
      </Command>
    </Popover>
  );
};
