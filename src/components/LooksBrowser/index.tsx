import { plural, t } from "@src/i18n";
import { filterById, filterIdOf } from "utils/filterIds";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import type { FilterOptionValues } from "@gyng/ditherer-filters";
import { Button, Dialog, IconButton, Select, TextField } from "@src/ui";
import type { ChainPreset } from "components/ChainList/presets";
import { pickedOptions, VIDEO_GLITCH } from "components/ChainList/pickerDefaults";
import { favoriteFilters, favoriteLooks } from "components/favorites";
import {
  useFilterCatalog,
  readRecentIds,
  rememberRecentId,
  type FilterEntry,
} from "components/filterCatalog";
import useMediaQuery from "@src/hooks/useMediaQuery";
import {
  ALL,
  filterCategories,
  findFilters,
  findLooks,
  lookCategories,
  previewSteps,
  resolveFilterOptions,
  savedLookItems,
  type CapabilityChoice,
  type Item,
  type SavedLook,
  type View,
  favoriteKey,
} from "./items";
import LookDetails from "./LookDetails";
import LookGrid from "./LookGrid";
import { usePreview } from "./usePreview";
import s from "./LooksBrowser.module.css";

export type { SavedLook };

export interface LooksBrowserProps {
  onClose: () => void;
  onLoadPreset: (preset: ChainPreset) => void;
  /** `entry.filter.options` already holds the same `options`. */
  onAddFilter: (entry: FilterEntry, options: FilterOptionValues) => void;
  savedChains: readonly SavedLook[];
  onLoadSaved: (name: string) => void;
  onDeleteSaved: (name: string) => void;
  initialView?: View | undefined;
  initialQuery?: string | undefined;
  previewSource?: HTMLImageElement | HTMLCanvasElement | null | undefined;
  previewVideo?: HTMLVideoElement | null | undefined;
}

const VIEWS: { value: View; label: string }[] = [
  { value: "looks", label: "Looks" },
  { value: "filters", label: "Filters" },
];

const CAPABILITIES: { value: CapabilityChoice; label: string }[] = [
  { value: ALL, label: "Any capability" },
  { value: "Animated", label: "Animated" },
  { value: "Temporal", label: "Uses past frames" },
  { value: "GPU", label: "Runs on GPU" },
];

const SAMPLE_IMAGE = `${import.meta.env.BASE_URL}test-assets/image/pepper.png`;

// Matches the details pane, so previews show pixel for pixel.
const DESKTOP_PREVIEW = 304;
const phonePreview = () => Math.min(480, window.innerWidth - 32);

/** Presets, saved chains and filters. Mounted means open; applying closes it. */
const LooksBrowser = (props: LooksBrowserProps) => {
  const { savedChains, previewSource = null, previewVideo = null } = props;
  const [view, setView] = useState<View>(props.initialView ?? "looks");
  const [query, setQuery] = useState(props.initialQuery ?? "");
  const [categories, setCategories] = useState<Record<View, string>>({ looks: ALL, filters: ALL });
  const [capability, setCapability] = useState<CapabilityChoice>(ALL);
  const [selectedIds, setSelectedIds] = useState<Record<View, string | null>>({
    looks: null,
    filters: null,
  });
  const [detailsOpen, setDetailsOpen] = useState(false);
  const filterFavorites = favoriteFilters.use();
  const lookFavorites = favoriteLooks.use();
  const favorites = view === "looks" ? lookFavorites : filterFavorites;
  const { filterByName, archived } = useFilterCatalog();
  const [recents] = useState(readRecentIds);
  /** Options tried on each filter before adding it. */
  const [tried, setTried] = useState<Record<string, FilterOptionValues>>(() => ({
    ...pickedOptions(filterByName.values()),
    ...(previewVideo ? { Glitch: VIDEO_GLITCH } : {}),
  }));
  const [sampleImage, setSampleImage] = useState<HTMLImageElement | null>(null);
  const isPhone = useMediaQuery("(max-width: 960px)");
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);

  const search = useDeferredValue(query);
  const savedItems = useMemo(() => savedLookItems(savedChains), [savedChains]);
  const categoryOptions =
    view === "looks"
      ? lookCategories(savedItems.length > 0)
      : filterCategories(
          recents.some((id) => filterById.has(id)),
          archived,
        );
  const searching = query.trim() !== "";
  // Deleting the last saved chain removes its category.
  const category =
    !searching && categoryOptions.includes(categories[view]) ? categories[view] : ALL;

  const looks = useMemo(
    () => findLooks(savedItems, category, search, lookFavorites),
    [savedItems, category, search, lookFavorites],
  );
  const filters = useMemo(
    () => findFilters(category, search, capability, filterFavorites, recents, archived),
    [category, search, capability, filterFavorites, recents, archived],
  );
  const items = view === "looks" ? looks : filters;
  const otherView = VIEWS.find(({ value }) => value !== view)!;
  const otherCount = view === "looks" ? filters.length : looks.length;

  const selected = items.find((item) => item.id === selectedIds[view]) ?? items[0] ?? null;
  const overrides = selected?.kind === "filter" ? tried[selected.name] : undefined;
  const showDetails = selected !== null && (!isPhone || detailsOpen);

  const steps = useMemo(
    () => (selected && !selected.blocked ? previewSteps(selected, overrides) : null),
    [selected, overrides],
  );
  const source = previewSource ?? sampleImage;
  const [previewFailed, setPreviewFailed] = useState(false);
  const canvasRef = usePreview({
    savedColors: selected?.colors,
    onFailure: setPreviewFailed,
    steps,
    source,
    video: previewVideo,
    maxSize: isPhone ? phonePreview() : DESKTOP_PREVIEW,
  });

  // Something to show before the user has opened an image.
  useEffect(() => {
    if (previewSource) return;
    const image = new Image();
    image.onload = () => setSampleImage(image);
    image.src = SAMPLE_IMAGE;
    return () => {
      image.onload = null;
    };
  }, [previewSource]);

  const select = (item: Item) => setSelectedIds((current) => ({ ...current, [view]: item.id }));

  const openDetails = (item: Item) => {
    select(item);
    setDetailsOpen(true);
  };

  const apply = (item: Item) => {
    if (item.blocked) return;
    if (item.kind === "filter") {
      const options: FilterOptionValues = resolveFilterOptions(item.entry.filter, tried[item.name]);
      rememberRecentId(item.entry.id, recents);
      props.onAddFilter({ ...item.entry, filter: { ...item.entry.filter, options } }, options);
    } else if (item.kind === "saved") props.onLoadSaved(item.name);
    else props.onLoadPreset(item.preset);
    props.onClose();
  };

  const changeView = (next: View) => {
    setView(next);
    setDetailsOpen(false);
  };

  const findLooksUsing = (filterName: string) => {
    changeView("looks");
    setQuery(filterName);
    searchRef.current?.focus();
  };

  // The app re-renders on every video frame. Handlers that never change let the
  // memoized grid, with its hundreds of cells, sit those out.
  const onDeleteSaved = props.onDeleteSaved;
  const handlers = useRef({ apply, select, openDetails, findLooksUsing, onDeleteSaved });
  useEffect(() => {
    handlers.current = { apply, select, openDetails, findLooksUsing, onDeleteSaved };
  });
  const [stable] = useState(() => ({
    apply: (item: Item) => handlers.current.apply(item),
    select: (item: Item) => handlers.current.select(item),
    openDetails: (item: Item) => handlers.current.openDetails(item),
    findLooks: (name: string) => handlers.current.findLooksUsing(name),
    deleteSaved: (name: string) => handlers.current.onDeleteSaved(name),
  }));

  const [toggleFavorite] = useState(
    () => (item: Item) =>
      (item.kind === "filter" ? favoriteFilters : favoriteLooks).toggle(favoriteKey(item)),
  );

  const applyRandom = () => {
    const choices = items.filter((item) => !item.blocked);
    if (choices.length > 0) apply(choices[Math.floor(Math.random() * choices.length)]);
  };

  const changeCategory = (next: string) => {
    setQuery("");
    setCategories((current) => ({ ...current, [view]: next }));
  };

  const findFilter = (filterName: string) => {
    changeView("filters");
    setQuery(filterName);
    setSelectedIds((current) => ({ ...current, filters: `filter:${filterIdOf(filterName)}` }));
    searchRef.current?.focus();
  };

  const focusSelectedCell = () =>
    rootRef.current?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]')?.focus();

  const phoneDetails = isPhone && showDetails;
  const wasPhoneDetails = useRef(false);
  useEffect(() => {
    if (phoneDetails) backRef.current?.focus();
    // Skip when something else, such as the search field, already took focus.
    else if (wasPhoneDetails.current && !rootRef.current?.contains(document.activeElement)) {
      focusSelectedCell();
    }
    wasPhoneDetails.current = phoneDetails;
  }, [phoneDetails]);

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      focusSelectedCell();
    } else if (event.key === "Enter" && !isPhone && selected && search === query) {
      event.preventDefault();
      apply(selected);
    }
  };

  return (
    <Dialog title={t("Looks")} size="large" onClose={props.onClose} initialFocusRef={searchRef}>
      <div ref={rootRef} className={s.root}>
        <div className={s.toolbar} inert={phoneDetails}>
          <TextField
            ref={searchRef}
            type="search"
            className={s.search}
            label={t("Search looks and filters")}
            placeholder={t("Search")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleSearchKeyDown}
          />
          <IconButton
            icon="dice"
            label={view === "looks" ? t("Random look") : t("Random filter")}
            disabled={items.length === 0}
            onClick={applyRandom}
          />
          <div role="group" aria-label={t("Show")} className={s.views}>
            {VIEWS.map(({ value, label }) => (
              <Button
                key={value}
                className={s.choice}
                aria-pressed={view === value}
                onClick={() => changeView(value)}
              >
                {t(label)}
              </Button>
            ))}
          </div>
          <div className={s.selects}>
            {isPhone ? (
              <Select
                label={t("Category")}
                value={category}
                onChange={changeCategory}
                options={categoryOptions.map((value) => ({ value, label: value }))}
              />
            ) : null}
            {view === "filters" ? (
              <Select
                label={t("Capability")}
                value={capability}
                onChange={(value) => setCapability(value as CapabilityChoice)}
                options={CAPABILITIES}
              />
            ) : null}
          </div>
        </div>

        <div className={s.panes}>
          {isPhone ? null : (
            <div role="group" aria-label={t("Category")} className={s.categories}>
              {categoryOptions.map((value) => (
                <Button
                  key={value}
                  className={s.choice}
                  data-part="item"
                  data-selected={category === value}
                  aria-pressed={category === value}
                  onClick={() => changeCategory(value)}
                >
                  {t(value)}
                </Button>
              ))}
            </div>
          )}

          <div className={s.results} inert={phoneDetails}>
            <p role="status" className={items.length > 0 ? s.srOnly : s.empty}>
              {items.length > 0
                ? `${items.length} ${view}`
                : searching
                  ? t("No {view} match “{search}”.", { view, search: search.trim() })
                  : t("No {view} here yet.", { view })}
            </p>
            {items.length > 0 ? (
              <LookGrid
                label={view === "looks" ? t("Looks") : t("Filters")}
                items={items}
                selectedId={selected?.id ?? null}
                source={source}
                listKey={`${view}:${category}:${capability}:${search}`}
                dealKey={`${view}:${search.trim() ? "" : categories[view]}`}
                onSelect={isPhone ? stable.openDetails : stable.select}
                onMove={stable.select}
                onApply={stable.apply}
                favorites={favorites}
                onToggleFavorite={toggleFavorite}
                onFindLooks={stable.findLooks}
                onDeleteSaved={stable.deleteSaved}
              />
            ) : searching && otherCount > 0 ? (
              <Button onClick={() => changeView(otherView.value)}>
                {otherView.value === "looks"
                  ? plural(otherCount, "Show {count} matching look", "Show {count} matching looks")
                  : plural(
                      otherCount,
                      "Show {count} matching filter",
                      "Show {count} matching filters",
                    )}
              </Button>
            ) : null}
          </div>

          {showDetails ? (
            <section className={s.details} aria-label={t("Details")}>
              {isPhone ? (
                <Button ref={backRef} className={s.back} onClick={() => setDetailsOpen(false)}>
                  {t("Back")}
                </Button>
              ) : null}
              {previewFailed && (
                <p role="status">
                  {t("Preview unavailable. Showing the source. Try another look or reload.")}
                </p>
              )}
              <LookDetails
                key={selected.id}
                item={selected}
                canvasRef={canvasRef}
                overrides={overrides}
                favorite={favorites.has(favoriteKey(selected))}
                onOption={(name, value) =>
                  setTried((current) => ({
                    ...current,
                    [selected.name]: { ...current[selected.name], [name]: value },
                  }))
                }
                onApply={apply}
                onToggleFavorite={toggleFavorite}
                onFindLooks={findLooksUsing}
                onFindFilter={findFilter}
                onDeleteSaved={props.onDeleteSaved}
              />
            </section>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
};

export default LooksBrowser;
