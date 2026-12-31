import { plural, t } from "@src/i18n";
import { useLayoutEffect, useRef, useState } from "react";
import { Command } from "cmdk";
import {
  ARCHIVED_THEMES,
  getThemeDescription,
  getThemeName,
  THEME_CATEGORIES,
  THEMES,
} from "@gyng/ditherer-filters";
import { showArchivedPalettes } from "../editorSettings";
import { PALETTE_GROUPS } from "./paletteGroups";
import { SAVED_PALETTE_PREFIX, type PaletteColor } from "./paletteHelpers";
import { Caret } from "../Caret";
import { Chips } from "../Chips";
import { cx } from "../cx";
import { FavoriteStar } from "../FavoriteStar";
import { Popover } from "../Popover";
import surface from "../surface.module.css";
import s from "./ThemePicker.module.css";

type ThemePickerProps = {
  /** Key in THEMES, or null when the colors match no theme. */
  current: string | null;
  favorites: string[];
  recents: string[];
  onFavorite: (name: string) => void;
  onSelect: (name: string) => void;
};

const themeLabel = (key: string) =>
  key.startsWith(SAVED_PALETTE_PREFIX) ? key.slice(SAVED_PALETTE_PREFIX.length) : getThemeName(key);

const categoryOf = new Map(
  Object.entries(THEME_CATEGORIES).flatMap(([category, entries]) =>
    entries.map(({ key }) => [key, category] as const),
  ),
);

/** What it is, how many colors it has and where it is listed. */
export const themeTip = (key: string) => {
  const count = THEMES[key]?.length ?? 0;
  const facts = [
    plural(count, "{count} color", "{count} colors"),
    key.startsWith(SAVED_PALETTE_PREFIX)
      ? t("Saved in this browser")
      : ARCHIVED_THEMES[key]
        ? t("Archived")
        : t(categoryOf.get(key) ?? ""),
  ];
  const about = getThemeDescription(key);
  return [about && t(about), facts.filter(Boolean).join(" · ")].filter(Boolean).join("\n");
};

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

const SAVED = "Saved";
const ARCHIVED = "Archived";
const PERSONAL = new Set(["Favorites", "Recent"]);
const groupOf = new Map(
  Object.entries(PALETTE_GROUPS).flatMap(([group, categories]) =>
    categories.map((category) => [category, group] as const),
  ),
);

type Section = { label: string; group: string | null; keys: string[] };

/** What the list can show, under the headings it shows them. */
const themeSections = (favorites: string[], recents: string[], archived: boolean): Section[] => {
  const isThere = (key: string) =>
    Object.prototype.hasOwnProperty.call(THEMES, key) && (archived || !ARCHIVED_THEMES[key]);
  const categories = Object.entries(THEME_CATEGORIES).map(([label, entries]) => ({
    label,
    group: groupOf.get(label) ?? null,
    keys: entries.map((entry) => entry.key),
  }));
  const order = Object.keys(PALETTE_GROUPS);
  return [
    { label: "Favorites", group: null, keys: [...favorites].reverse() },
    { label: "Recent", group: null, keys: recents },
    {
      label: SAVED,
      group: SAVED,
      keys: Object.keys(THEMES).filter((key) => key.startsWith(SAVED_PALETTE_PREFIX)),
    },
    ...order.flatMap((group) => categories.filter((entry) => entry.group === group)),
    ...categories.filter((entry) => !entry.group),
    { label: ARCHIVED, group: ARCHIVED, keys: Object.keys(ARCHIVED_THEMES) },
  ]
    .map((section) => ({ ...section, keys: section.keys.filter(isThere) }))
    .filter((section) => section.keys.length > 0);
};

const PaletteList = ({ current, favorites, recents, onFavorite, onSelect }: ThemePickerProps) => {
  const archived = showArchivedPalettes.use();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  // As of opening, so that a star does not move the rows under the pointer.
  const [listed] = useState(favorites);
  const sections = themeSections(listed, recents, archived);
  const home = sections.find(({ group, keys }) => group && current && keys.includes(current));
  const [group, setGroup] = useState(home?.group ?? null);
  const [value, setValue] = useState(home ? `${home.label}/${current}` : "");
  const [announcement, setAnnouncement] = useState("");
  const groups = [...new Set(sections.flatMap((section) => section.group ?? []))];

  const pickGroup = (name: string | null) => {
    setGroup(name);
    const first = sections.find((section) => !name || section.group === name);
    setValue(first ? `${first.label}/${first.keys[0]}` : "");
    inputRef.current?.focus();
    listRef.current?.scrollTo?.({ top: 0 });
  };
  const toggle = (key: string) => {
    setAnnouncement(
      favorites.includes(key)
        ? t("{name} is no longer a favorite.", { name: themeLabel(key) })
        : t("{name} is a favorite.", { name: themeLabel(key) }),
    );
    onFavorite(key);
  };

  // Open on the palette in use, with its neighbors around it.
  useLayoutEffect(() => {
    const list = listRef.current;
    const row = list?.querySelector<HTMLElement>(`[data-current="true"]`);
    if (!list || !row) return;
    const offset = row.getBoundingClientRect().top - list.getBoundingClientRect().top;
    list.scrollTop += offset - list.clientHeight / 2;
  }, []);

  const needle = query.trim().toLowerCase();
  const about = (key: string) => getThemeDescription(key) ?? "";
  const matches = (key: string, label: string) =>
    // Also by the key that links and agents use, such as NEON_MAP.
    `${themeLabel(key)} ${key} ${key.replace(/_/g, " ")} ${label} ${t(label)} ${about(key)} ${t(about(key))}`
      .toLowerCase()
      .includes(needle);
  const seen = new Set<string>();
  const found = needle
    ? sections.flatMap((section) =>
        PERSONAL.has(section.label)
          ? []
          : section.keys
              .filter((key) => !seen.has(key) && matches(key, section.label) && seen.add(key))
              .map((key) => ({ key, section })),
      )
    : [];
  const inside = found.filter(({ section }) => !group || section.group === group);
  const outside = found.filter(({ section }) => group && section.group !== group);

  const renderTheme = (key: string, section: Section) => (
    <Command.Item
      key={`${section.label}/${key}`}
      value={`${section.label}/${key}`}
      data-part="item"
      className={cx(surface.item, s.item)}
      data-current={key === current && !PERSONAL.has(section.label)}
      data-tip={themeTip(key)}
      // Below it would cover the next one.
      data-tip-side="left"
      onSelect={() => onSelect(key)}
    >
      <span className={s.bands} style={{ background: bands(THEMES[key]) }} />
      <span className={s.name}>{themeLabel(key)}</span>
      {key === current ? (
        <span className={s.note}>{t("Current")}</span>
      ) : needle ? (
        <span className={s.note}>{t(section.label)}</span>
      ) : null}
      <FavoriteStar isOn={favorites.includes(key)} onToggle={() => toggle(key)} />
    </Command.Item>
  );

  return (
    <Command
      className={s.command}
      label={t("Palette themes")}
      shouldFilter={false}
      loop
      value={value}
      onValueChange={setValue}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || !event.shiftKey || event.nativeEvent.isComposing) return;
        event.preventDefault();
        const key = value.slice(value.lastIndexOf("/") + 1);
        if (Object.prototype.hasOwnProperty.call(THEMES, key)) toggle(key);
      }}
    >
      <Command.Input
        ref={inputRef}
        className={s.search}
        placeholder={t("Search palettes")}
        aria-description={t("Shift and Enter makes the palette a favorite, or no longer one.")}
        value={query}
        onValueChange={setQuery}
      />
      <Chips label={t("Palette groups")} names={groups} value={group} onChange={pickGroup} />
      <Command.List ref={listRef} className={cx(surface.titles, s.list)} label={t("Palettes")}>
        {needle ? (
          <>
            {inside.map(({ key, section }) => renderTheme(key, section))}
            {outside.length > 0 ? (
              <Command.Group heading={t("In other groups")} className={surface.titled}>
                {outside.map(({ key, section }) => renderTheme(key, section))}
              </Command.Group>
            ) : null}
            {found.length === 0 ? (
              <p className={s.empty} role="status">
                {t("No palettes match “{query}”.", { query: query.trim() })}
              </p>
            ) : null}
          </>
        ) : (
          sections
            .filter((section) => !group || section.group === group)
            .map((section) => (
              <Command.Group
                key={section.label}
                heading={t(section.label)}
                className={surface.titled}
              >
                {section.keys.map((key) => renderTheme(key, section))}
              </Command.Group>
            ))
        )}
      </Command.List>
      <p className={s.srOnly} aria-live="polite">
        {announcement}
      </p>
    </Command>
  );
};

export const ThemePicker = (props: ThemePickerProps) => {
  const [open, setOpen] = useState(false);
  const { current, onSelect } = props;
  const label = current ? themeLabel(current) : t("Custom");
  return (
    <Popover
      label={t("Palette theme")}
      align="end"
      flush
      open={open}
      onOpenChange={setOpen}
      trigger={
        <button
          type="button"
          data-part="select"
          className={s.trigger}
          aria-label={t("Palette theme, {label}", { label })}
        >
          <span className={s.current}>{label}</span>
          <Caret />
        </button>
      }
    >
      <PaletteList
        {...props}
        onSelect={(key) => {
          onSelect(key);
          setOpen(false);
        }}
      />
    </Popover>
  );
};
