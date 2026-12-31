import { t, useLanguage } from "@src/i18n";
import { memo, useCallback, useLayoutEffect, useMemo, useRef } from "react";
import type { KeyboardEvent, MouseEvent } from "react";
import { ContextMenu, MenuItem, MenuSeparator, MenuSub, useContextMenu } from "@src/ui";
import { deal } from "@src/ui/deal";
import Thumbnail, { type ThumbSize } from "components/ChainList/Thumbnail";
import { AtlasThumbnail } from "components/ChainList/AtlasThumbnail";
import { ATLAS, atlasTile } from "components/ChainList/lookAtlas";
import { FILTER_ATLAS, filterTile } from "components/FilterPicker/filterAtlas";
import { filterByName } from "components/filterCatalog";
import { FavoriteStar } from "@src/ui/FavoriteStar";
import { favoriteKey, type Item } from "./items";
import s from "./LooksBrowser.module.css";

const THUMB_SIZE: ThumbSize = { width: 160, height: 100 };

type Source = HTMLImageElement | HTMLCanvasElement | null;

type CellProps = {
  item: Item;
  selected: boolean;
  source: Source;
  onSelect: (item: Item) => void;
  onApply: (item: Item) => void;
  favorite: boolean;
  onToggleFavorite: (item: Item) => void;
  onMenu: (event: MouseEvent, item: Item) => void;
};

const Cell = memo((props: CellProps) => {
  useLanguage();
  const { item, selected, source, onSelect, onApply, favorite, onToggleFavorite, onMenu } = props;
  // A chain that works on motion shows little on the one frame there is of the source.
  const tile = useMemo(
    () => (item.kind === "filter" ? filterTile(item.entry.id) : atlasTile(item.preset.filters)),
    [item],
  );
  const atlas = item.kind === "filter" ? FILTER_ATLAS : ATLAS;
  return (
    <button
      type="button"
      role="option"
      className={s.cell}
      data-look={item.id}
      aria-selected={selected}
      aria-disabled={item.blocked ? true : undefined}
      data-tip={item.blocked ? t(item.blocked) : undefined}
      tabIndex={selected ? 0 : -1}
      onClick={() => onSelect(item)}
      onDoubleClick={() => onApply(item)}
      onContextMenu={(event) => onMenu(event, item)}
    >
      {tile && (tile.frames > 1 || !source) ? (
        <AtlasThumbnail tile={tile} atlas={atlas} className={s.thumbnail} />
      ) : (
        <Thumbnail
          className={s.thumbnail}
          savedColors={item.colors}
          cacheKey={item.id}
          chain={item.thumbnail}
          filterByName={filterByName}
          source={source}
          size={THUMB_SIZE}
          pending={
            tile ? <AtlasThumbnail tile={tile} atlas={atlas} className={s.thumbnail} /> : undefined
          }
        />
      )}
      <span className={s.name}>{item.name}</span>
      <FavoriteStar className={s.star} isOn={favorite} onToggle={() => onToggleFavorite(item)} />
    </button>
  );
});
Cell.displayName = "Cell";

const columnCount = (cells: HTMLCollection) => {
  const top = (cells[0] as HTMLElement).offsetTop;
  let count = 1;
  while (count < cells.length && (cells[count] as HTMLElement).offsetTop === top) count += 1;
  return count;
};

type GridProps = {
  label: string;
  items: Item[];
  selectedId: string | null;
  source: Source;
  /** Changing this scrolls back to the top. */
  listKey: string;
  /** Changing this deals the pictures anew. Not for a search, which changes with every letter. */
  dealKey: string;
  onSelect: (item: Item) => void;
  /** Arrow keys moved to this item. */
  onMove: (item: Item) => void;
  onApply: (item: Item) => void;
  favorites: ReadonlySet<string>;
  onToggleFavorite: (item: Item) => void;
  onFindLooks: (filterName: string) => void;
  onDeleteSaved: (name: string) => void;
};

const LookGrid = ({
  label,
  items,
  selectedId,
  source,
  listKey,
  dealKey,
  onSelect,
  onMove,
  onApply,
  favorites,
  onToggleFavorite,
  onFindLooks,
  onDeleteSaved,
}: GridProps) => {
  useLanguage();
  const menu = useContextMenu<Item>();
  const menuRef = useRef({ menu, onMove });
  menuRef.current = { menu, onMove };
  // Always the same, as there are hundreds of cells.
  const openMenu = useCallback((event: MouseEvent, item: Item) => {
    menuRef.current.menu.open(event, item);
    menuRef.current.onMove(item);
  }, []);
  const chosen = menu.at?.target;
  const ref = useRef<HTMLDivElement>(null);

  // Before the pictures are dealt, which looks at what is in view.
  useLayoutEffect(() => {
    ref.current?.scrollTo({ top: 0 });
  }, [listKey]);

  useLayoutEffect(() => {
    if (ref.current) deal(ref.current.children);
  }, [dealKey]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const cells = event.currentTarget.children;
    const index = Array.prototype.indexOf.call(cells, event.target);
    if (index < 0) return;
    if (event.key === "Enter") {
      event.preventDefault();
      if (!event.repeat) onApply(items[index]);
      return;
    }
    const moves: Record<string, () => number> = {
      ArrowLeft: () => index - 1,
      ArrowRight: () => index + 1,
      ArrowUp: () => index - columnCount(cells),
      ArrowDown: () => index + columnCount(cells),
      Home: () => 0,
      End: () => items.length - 1,
    };
    const next = moves[event.key]?.();
    if (next === undefined) return;
    event.preventDefault();
    if (!items[next]) return;
    (cells[next] as HTMLElement).focus();
    onMove(items[next]);
  };

  return (
    <>
      <div
        ref={ref}
        data-long-press
        role="listbox"
        aria-label={label}
        aria-orientation="horizontal"
        className={s.grid}
        onKeyDown={handleKeyDown}
      >
        {items.map((item) => (
          <Cell
            key={item.id}
            item={item}
            selected={item.id === selectedId}
            source={source}
            onSelect={onSelect}
            onApply={onApply}
            favorite={favorites.has(favoriteKey(item))}
            onToggleFavorite={onToggleFavorite}
            onMenu={openMenu}
          />
        ))}
      </div>
      {menu.at && chosen ? (
        <ContextMenu
          at={menu.at}
          onClose={menu.close}
          label={t("{name} actions", { name: chosen.name })}
        >
          <MenuItem disabled={chosen.blocked !== null} onSelect={() => onApply(chosen)}>
            {chosen.kind === "filter" ? t("Add to chain") : t("Use look")}
          </MenuItem>
          <MenuItem onSelect={() => onToggleFavorite(chosen)}>
            {favorites.has(favoriteKey(chosen))
              ? t("Remove from favorites")
              : t("Add to favorites")}
          </MenuItem>
          {chosen.kind === "filter" ? (
            <MenuItem onSelect={() => onFindLooks(chosen.name)}>
              {t("Find looks using this")}
            </MenuItem>
          ) : null}
          {chosen.kind === "saved" ? (
            <>
              <MenuSeparator />
              <MenuSub label={t("Delete")}>
                <MenuItem danger onSelect={() => onDeleteSaved(chosen.name)}>
                  {t("Delete for good")}
                </MenuItem>
              </MenuSub>
            </>
          ) : null}
        </ContextMenu>
      ) : null}
    </>
  );
};

export default memo(LookGrid);
