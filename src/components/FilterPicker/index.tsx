import {
  startTransition,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from "react";
import { warmShader } from "@gyng/ditherer-filters/client";
import { Command } from "cmdk";
import * as Popover from "@radix-ui/react-popover";
import { glAvailable } from "@gyng/ditherer-filters";
import { AtlasThumbnail } from "components/ChainList/AtlasThumbnail";
import type { FilterChoice } from "components/ChainList/useChainEditor";
import {
  useFilterCatalog,
  randomFilter,
  readRecentNames,
  rememberRecentName,
  type FilterEntry,
} from "components/filterCatalog";
import { normalizeFilterSearchText, searchFilterIndex } from "components/filterSearch";
import { FavoriteStar } from "components/FavoriteStar";
import { favoriteFilters } from "components/favorites";
import { cx } from "@src/ui/cx";
import { Icon } from "@src/ui/Icon";
import surface from "@src/ui/surface.module.css";
import { usePortalContainer } from "@src/ui/usePortalContainer";
import { FILTER_ATLAS, filterTile } from "./filterAtlas";
import s from "./styles.module.css";

const RANDOM = "random";
const RECENTS = 5;
/** Categories to open with, which is more than fits. */
const FIRST = 2;

type FilterPickerProps = {
  /** Accessible name, such as "Add a filter". */
  label: string;
  onSelect: (choice: FilterChoice) => void;
  /** The filter being replaced, marked Current in the list. */
  currentValue?: string | undefined;
  /** Browse from the top instead of opening the current filter's category. */
  startWithAll?: boolean | undefined;
  /** Where focus goes on close. Defaults to the trigger. */
  restoreFocus?: (() => HTMLElement | null) | undefined;
} & (
  | { trigger: ReactElement; anchor?: never; open?: never; onOpenChange?: never }
  | {
      /** Positions the picker without opening it, for use with `open`. */
      anchor: ReactElement;
      trigger?: never;
      open: boolean;
      onOpenChange: (open: boolean) => void;
    }
);

const needsMissingGL = (entry: FilterEntry, hasGL: boolean) =>
  !hasGL && Boolean(entry.filter.requiresGL);

const PickerList = ({
  currentValue,
  startWithAll,
  onSelect,
}: Pick<FilterPickerProps, "currentValue" | "startWithAll" | "onSelect">) => {
  const { allBrowseEntries, allFilters, categoryEntries, filterByName, searchIndex } =
    useFilterCatalog();
  const hintId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState(() =>
    currentValue && !startWithAll ? (filterByName.get(currentValue)?.category ?? null) : null,
  );
  const [value, setValue] = useState(category ? `all:${currentValue}` : RANDOM);
  const [hasGL] = useState(glAvailable);
  // The whole list takes several frames to make, so it opens with its start.
  const [isWhole, setIsWhole] = useState(false);
  useEffect(() => startTransition(() => setIsWhole(true)), []);
  const [recents] = useState(() =>
    readRecentNames()
      .flatMap((name) => filterByName.get(name) ?? [])
      .slice(0, RECENTS),
  );
  const favorites = favoriteFilters.use();
  useEffect(() => {
    const filter = filterByName.get(value.slice(value.indexOf(":") + 1))?.filter;
    if (!filter?.spatialPass || !hasGL || !window.requestIdleCallback) return;
    let idle = 0;
    const timer = window.setTimeout(() => {
      idle = window.requestIdleCallback(() => warmShader(filter.name));
    }, 160);
    return () => {
      clearTimeout(timer);
      if (idle) window.cancelIdleCallback(idle);
    };
  }, [value, filterByName, hasGL]);
  // As of opening, so that a star does not move the rows under the pointer.
  const [listed] = useState(() =>
    [...favorites].flatMap((name) => filterByName.get(name) ?? []).reverse(),
  );
  const [announcement, setAnnouncement] = useState("");
  const toggleFavorite = (name: string) => {
    setAnnouncement(
      `${name} ${favorites.has(name) ? "is no longer a favorite" : "is a favorite"}.`,
    );
    favoriteFilters.toggle(name);
  };
  const normalizedQuery = normalizeFilterSearchText(query);
  const matches = useMemo(
    () => searchFilterIndex(searchIndex, query, allFilters.length).items,
    [query, searchIndex, allFilters.length],
  );
  const shown = categoryEntries.find((entry) => entry.name === category);
  const pickCategory = (name: string | null) => {
    setCategory(name);
    const first = categoryEntries.find((entry) => entry.name === name)?.entries[0];
    setValue(first ? `all:${first.displayName}` : RANDOM);
    inputRef.current?.focus();
    listRef.current?.scrollTo?.({ top: 0 });
  };
  const inside = shown ? matches.filter((entry) => entry.category === shown.name) : matches;
  const outside = shown ? matches.filter((entry) => entry.category !== shown.name) : [];
  const showRandom =
    (!normalizedQuery && !shown) ||
    (normalizedQuery.length > 2 && "random filter".startsWith(normalizedQuery));

  const chooseRandom = () => onSelect(randomFilter(hasGL));

  // Open on the filter being replaced, with its neighbors around it.
  useLayoutEffect(() => {
    if (startWithAll) return;
    const list = listRef.current;
    const current = list?.querySelector<HTMLElement>(`[data-current="true"]`);
    if (!list || !current) return;
    const offset = current.getBoundingClientRect().top - list.getBoundingClientRect().top;
    list.scrollTop += offset - list.clientHeight / 2;
  }, [startWithAll]);

  const renderEntry = (entry: FilterEntry, group: string) => {
    const unavailable = needsMissingGL(entry, hasGL);
    const isCurrent = entry.displayName === currentValue;
    const tile = filterTile(entry.displayName);
    // A category's own rows sit under its heading, so they don't repeat it.
    const note = group === "all" && !normalizedQuery ? null : entry.category;
    return (
      <Command.Item
        key={entry.displayName}
        className={s.item}
        data-part="item"
        value={`${group}:${entry.displayName}`}
        data-current={isCurrent && group === "all"}
        data-tip={entry.description || undefined}
        // Below it would cover the next one.
        data-tip-side="left"
        disabled={unavailable}
        onSelect={() => {
          rememberRecentName(entry.displayName, readRecentNames());
          onSelect({ displayName: entry.displayName, filter: entry.filter });
        }}
      >
        <span className={s.name}>
          {tile ? <AtlasThumbnail tile={tile} atlas={FILTER_ATLAS} className={s.picture} /> : null}
          <span className={s.text}>{entry.displayName}</span>
        </span>
        <span className={s.note}>
          {unavailable ? "Needs WebGL2" : isCurrent ? "Current" : note}
        </span>
        <FavoriteStar
          isOn={favorites.has(entry.displayName)}
          onToggle={() => toggleFavorite(entry.displayName)}
        />
      </Command.Item>
    );
  };

  return (
    <Command
      className={s.command}
      label="Search filters"
      shouldFilter={false}
      loop
      value={value}
      onValueChange={setValue}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || !event.shiftKey || event.nativeEvent.isComposing) return;
        event.preventDefault();
        const name = value.slice(value.indexOf(":") + 1);
        if (filterByName.has(name)) toggleFavorite(name);
      }}
    >
      <p id={hintId} hidden>
        Shift and Enter makes the filter a favorite, or no longer one.
      </p>
      <Command.Input
        ref={inputRef}
        aria-describedby={hintId}
        className={s.input}
        value={query}
        onValueChange={setQuery}
        placeholder={`Search ${allBrowseEntries.length} filters`}
      />
      <div
        className={s.chips}
        role="group"
        aria-label="Categories"
        // Enter would also choose from the list.
        onKeyDown={(event) => event.key === "Enter" && event.stopPropagation()}
      >
        <span className={s.all}>
          <button
            type="button"
            className={s.chip}
            data-part="chip"
            aria-pressed={category === null}
            onClick={() => pickCategory(null)}
          >
            All
          </button>
        </span>
        {categoryEntries.map(({ name }) => (
          <button
            key={name}
            type="button"
            className={s.chip}
            data-part="chip"
            aria-pressed={name === category}
            onClick={() => pickCategory(name === category ? null : name)}
          >
            {name}
          </button>
        ))}
      </div>
      <Command.List ref={listRef} className={cx(surface.titles, s.list)} label="Filters">
        {showRandom ? (
          <Command.Item className={s.item} data-part="item" value={RANDOM} onSelect={chooseRandom}>
            <span className={s.random}>
              <span className={s.picture}>
                <Icon name="dice" />
              </span>
              Random filter
            </span>
          </Command.Item>
        ) : null}
        {normalizedQuery ? (
          <>
            {inside.map((entry) => renderEntry(entry, "all"))}
            {outside.length > 0 ? (
              <Command.Group className={surface.titled} heading="In other categories">
                {outside.map((entry) => renderEntry(entry, "all"))}
              </Command.Group>
            ) : null}
            {matches.length === 0 && !showRandom ? (
              <p className={s.empty} role="status">
                No filters match “{query.trim()}”.
              </p>
            ) : null}
          </>
        ) : shown ? (
          <Command.Group className={surface.titled} heading={shown.name}>
            {shown.entries.map((entry) => renderEntry(entry, "all"))}
          </Command.Group>
        ) : (
          <>
            {listed.length > 0 ? (
              <Command.Group className={surface.titled} heading="Favorites">
                {listed.map((entry) => renderEntry(entry, "favorite"))}
              </Command.Group>
            ) : null}
            {recents.length > 0 ? (
              <Command.Group className={surface.titled} heading="Recent">
                {recents.map((entry) => renderEntry(entry, "recent"))}
              </Command.Group>
            ) : null}
            {categoryEntries.slice(0, isWhole ? undefined : FIRST).map(({ name, entries }) => (
              <Command.Group key={name} className={surface.titled} heading={name}>
                {entries.map((entry) => renderEntry(entry, "all"))}
              </Command.Group>
            ))}
          </>
        )}
      </Command.List>
      <p className={s.srOnly} aria-live="polite">
        {announcement}
      </p>
    </Command>
  );
};

/** Searchable list of every filter, for adding one or replacing one. */
export const FilterPicker = ({
  label,
  onSelect,
  currentValue,
  startWithAll,
  restoreFocus,
  trigger,
  anchor,
  open: controlledOpen,
  onOpenChange,
}: FilterPickerProps) => {
  const container = usePortalContainer();
  const [ownOpen, setOwnOpen] = useState(false);
  const pressedOutsideRef = useRef(false);
  const open = controlledOpen ?? ownOpen;
  const setOpen = onOpenChange ?? setOwnOpen;

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      {trigger ? (
        <Popover.Trigger asChild>{trigger}</Popover.Trigger>
      ) : (
        <Popover.Anchor asChild>{anchor}</Popover.Anchor>
      )}
      <Popover.Portal container={container}>
        <Popover.Content
          data-part="surface"
          data-filter-picker=""
          className={cx(surface.surface, s.surface)}
          align="start"
          sideOffset={4}
          collisionPadding={8}
          aria-label={label}
          onOpenAutoFocus={() => {
            pressedOutsideRef.current = false;
          }}
          onPointerDownOutside={() => {
            pressedOutsideRef.current = true;
          }}
          onCloseAutoFocus={(event) => {
            const target = pressedOutsideRef.current ? null : restoreFocus?.();
            // Radix returns focus on a later tick. A quick second replacement
            // can already have its own search open by then.
            if (document.activeElement?.closest("[data-filter-picker]")) {
              event.preventDefault();
              return;
            }
            if (!target) return;
            event.preventDefault();
            target.focus();
          }}
        >
          <PickerList
            currentValue={currentValue}
            startWithAll={startWithAll}
            onSelect={(choice) => {
              onSelect(choice);
              setOpen(false);
            }}
          />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
};
