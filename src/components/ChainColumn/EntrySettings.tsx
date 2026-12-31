import { t } from "@src/i18n";
import { filterIdOf } from "utils/filterIds";
import { ariaKeys, withKey } from "utils/shortcuts";
import { Icon } from "@src/ui/Icon";
import { TextField } from "@src/ui";
import s from "./styles.module.css";
import { useMemo, useState, type ReactNode, type RefObject } from "react";
import type { ChainEditor } from "components/ChainList/useChainEditor";
import { useCalmFilter } from "context/useFilter";
import { AnimationContext, FilterControls, type Animation } from "@src/ui/controls";
import type { ChainEntry } from "reducers/filters";
import { STRENGTH, withKeys } from "utils/keyframes";
import { isLiveVideo } from "utils/liveVideo";
import { MixControls } from "./MixControls";
import { PictureHandles } from "./PictureHandles";

/** All there is to set about a filter in the chain. */
export const EntrySettings = ({
  entry,
  editor,
  inspector,
  pins,
  pinButton,
  preview,
  first,
}: {
  entry: ChainEntry;
  editor: ChainEditor;
  inspector?: RefObject<HTMLDivElement | null>;
  pins?: string[];
  pinButton?: ReactNode;
  preview?: ReactNode;
  first?: string[];
}) => {
  const compact = !!inspector;
  const { state, actions } = useCalmFilter();
  const { video } = state;
  const [query, setQuery] = useState("");
  const { id, keys, mix, displayName } = entry;
  const animation = useMemo<Animation | null>(
    () =>
      video && !isLiveVideo(video)
        ? {
            now: () => video.currentTime,
            keysOf: (name) => keys?.[name],
            setKeys: (name, next) => actions.chainSetKeys(id, withKeys(keys, name, next)),
          }
        : null,
    [video, keys, id, actions],
  );
  if (pins) {
    const index = editor.allFilters.findIndex((e) => e.id === id);
    if (index < 0) return null;
    return (
      <AnimationContext value={animation}>
        <FilterControls
          only={pins}
          inputCanvas={editor.inputCanvas}
          options={entry.filter.options ?? {}}
          optionTypes={entry.filter.optionTypes ?? {}}
          onSetFilterOption={(name, value) => actions.setFilterOption(name, value, index)}
          onSetPaletteOption={(name, value) => actions.setFilterPaletteOption(name, value, index)}
          onAddPaletteColor={(color) => actions.addPaletteColor(color, index)}
        />
      </AnimationContext>
    );
  }
  return (
    <AnimationContext value={animation}>
      <PictureHandles entry={entry} />
      {Object.keys(entry.filter.optionTypes ?? {}).length > 0 ? (
        <div className={s.search}>
          {compact ? <Icon name="search" /> : null}
          <TextField
            type="search"
            label={t("Search active filter settings")}
            data-filter-search=""
            aria-keyshortcuts={ariaKeys("search-settings")}
            data-tip={withKey(t("Search settings"), "search-settings")}
            placeholder={
              compact ? t("Search {displayName}…", { displayName }) : t("Search settings…")
            }
            value={query}
            onChange={(event) => {
              if (inspector?.current) inspector.current.scrollTop = 0;
              setQuery(event.target.value);
            }}
          />
          {pinButton}
        </div>
      ) : null}
      {!query.trim() ? preview : null}
      <FilterControls
        first={first}
        query={query}
        key={displayName}
        inputCanvas={editor.inputCanvas}
      />
      <div hidden={!"strength and mask linear light".includes(query.toLowerCase().trim())}>
        <MixControls
          remember={compact ? "ditherer-mix-" + filterIdOf(displayName) : undefined}
          mix={mix}
          animated={Boolean(animation && keys?.[STRENGTH])}
          onChange={(next) => editor.setMix(id, next)}
        />
      </div>
    </AnimationContext>
  );
};
