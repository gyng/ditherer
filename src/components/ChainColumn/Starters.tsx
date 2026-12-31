import { t } from "@src/i18n";
import { filterById } from "utils/filterIds";
import { useLayoutEffect, useRef, useState } from "react";
import { hasTemporalBehavior } from "@gyng/ditherer-filters";
import { Button } from "@src/ui";
import { deal } from "@src/ui/deal";
import { Icon } from "@src/ui/Icon";
import { AtlasThumbnail } from "components/ChainList/AtlasThumbnail";
import { ATLAS, atlasTile, type AtlasTile } from "components/ChainList/lookAtlas";
import { CHAIN_PRESETS, type ChainPreset } from "components/ChainList/presets";
import type { ChainEditor } from "components/ChainList/useChainEditor";
import { FILTER_ATLAS, filterTile } from "components/FilterPicker/filterAtlas";
import { favoriteFilters, favoriteLooks } from "components/favorites";
import { allFilters, canRun, type FilterEntry } from "components/filterCatalog";
import s from "./styles.module.css";

const COUNT = 12;
/** One of this many is a single filter, the others are looks. */
const FILTER_EVERY = 3;

const usable = (item: FilterEntry | ChainPreset) =>
  canRun("filters" in item ? item.filters.map((step) => step.name) : [item.displayName]);

const shuffled = <T,>(list: readonly T[]) => {
  const result = [...list];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
};

/** Shuffled, with one of each category before any comes again. */
const varied = <T extends { category: string }>(list: readonly T[]) => {
  const seen = new Map<string, number>();
  return shuffled(list)
    .map((item) => {
      const round = seen.get(item.category) ?? 0;
      seen.set(item.category, round + 1);
      return { item, round };
    })
    .sort((a, b) => a.round - b.round)
    .map(({ item }) => item);
};

/** What needs motion shows nothing on a still, so it is left out. */
const pick = () => {
  const looks = varied(
    CHAIN_PRESETS.filter((preset) => preset.category !== "Motion" && usable(preset)),
  );
  const filters = varied(
    allFilters.filter(
      (entry) => usable(entry) && !hasTemporalBehavior(entry) && filterTile(entry.id),
    ),
  );
  // Twice as many as there are places, as some can be favorites.
  return Array.from({ length: COUNT * 2 }, (_, index) =>
    index % FILTER_EVERY === FILTER_EVERY - 1 ? filters.shift() : looks.shift(),
  ).filter((item) => item !== undefined);
};

type Starter = {
  key: string;
  name: string;
  isLook: boolean;
  tip?: string | undefined;
  tile: AtlasTile | null;
  atlas?: typeof ATLAS;
  use: () => void;
};

/** What to begin an empty chain with: favorites, then looks and filters by chance. */
export const Starters = ({ editor, onUse }: { editor: ChainEditor; onUse: () => void }) => {
  const looks = favoriteLooks.use();
  const filters = favoriteFilters.use();
  const [chance] = useState(pick);
  const listRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (listRef.current) deal(listRef.current.children);
  }, []);

  const fromPreset = (preset: ChainPreset): Starter => ({
    key: `preset:${preset.id}`,
    name: preset.name,
    isLook: true,
    tip: t(preset.desc),
    tile: atlasTile(preset.filters),
    use: () => editor.loadPreset(preset),
  });

  const fromFilter = (entry: FilterEntry): Starter => ({
    key: `filter:${entry.id}`,
    name: entry.displayName,
    isLook: false,
    tip: entry.description && t(entry.description),
    tile: filterTile(entry.id),
    atlas: FILTER_ATLAS,
    use: () => editor.add(entry),
  });

  // The latest first. One can name what is gone since, such as a deleted look.
  const favorites = [
    ...[...looks].reverse().flatMap((key): Starter[] => {
      const name = key.slice(key.indexOf(":") + 1);
      if (key.startsWith("preset:")) {
        const preset = CHAIN_PRESETS.find((candidate) => candidate.id === name);
        return preset && usable(preset) ? [fromPreset(preset)] : [];
      }
      return editor.savedChains.some((saved) => saved.name === name)
        ? [{ key, name, isLook: true, tile: null, use: () => editor.loadSavedChain(name) }]
        : [];
    }),
    ...[...filters].reverse().flatMap((id): Starter[] => {
      const entry = filterById.get(id);
      return entry && usable(entry) ? [fromFilter(entry)] : [];
    }),
  ];
  const others = chance
    .map((item) => ("filters" in item ? fromPreset(item) : fromFilter(item)))
    .filter(({ key }) => !favorites.some((favorite) => favorite.key === key));

  return (
    <div className={s.starters}>
      <p className={s.hint}>{t("No filters yet. Start from one of these:")}</p>
      <div ref={listRef} className={s.choices}>
        {[...favorites, ...others]
          .slice(0, COUNT)
          .map(({ key, name, isLook, tip, tile, atlas, use }) => (
            <Button
              key={key}
              // The name as well, as a long one is cut off.
              data-tip={tip ? `${name}\n${tip}` : name}
              onClick={() => {
                onUse();
                use();
              }}
            >
              {tile ? (
                <AtlasThumbnail tile={tile} atlas={atlas ?? ATLAS} className={s.starterPicture} />
              ) : (
                <span className={`${s.starterPicture} ${s.noPicture}`}>
                  <Icon name="look" />
                </span>
              )}
              <span className={s.starterName}>
                {isLook ? <Icon name="look" /> : null}
                <span>{name}</span>
              </span>
            </Button>
          ))}
      </div>
      <p className={s.hint}>{t("Or find one:")}</p>
    </div>
  );
};
