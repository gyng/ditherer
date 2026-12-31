import { t } from "@src/i18n";
import { useState } from "react";
import type { Ref } from "react";
import type { FilterOptionValues } from "@gyng/ditherer-filters";
import { Button, Heading } from "@src/ui";
import type { Item } from "./items";
import FilterOptions from "./FilterOptions";
import s from "./LooksBrowser.module.css";

type Props = {
  item: Item;
  canvasRef: Ref<HTMLCanvasElement>;
  overrides: FilterOptionValues | undefined;
  favorite: boolean;
  onOption: (optionName: string, value: unknown) => void;
  onApply: (item: Item) => void;
  onToggleFavorite: (item: Item) => void;
  onFindLooks: (filterName: string) => void;
  onFindFilter: (filterName: string) => void;
  onDeleteSaved: (name: string) => void;
};

/** Key this by item so the delete confirmation never carries over. */
const LookDetails = ({
  item,
  canvasRef,
  overrides,
  favorite,
  onOption,
  onApply,
  onToggleFavorite,
  onFindLooks,
  onFindFilter,
  onDeleteSaved,
}: Props) => {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const isFilter = item.kind === "filter";
  const steps = isFilter ? [] : item.preset.filters;

  return (
    <>
      <div className={s.about}>
        {isFilter || steps.length > 0 ? (
          <canvas
            ref={canvasRef}
            className={s.preview}
            role="img"
            aria-label={t("Preview of {name}", { name: item.name })}
          />
        ) : null}
        <Heading key={item.id} className={s.title}>
          {item.name}
        </Heading>
        {item.description ? <p>{t(item.description)}</p> : null}
        {steps.length > 0 ? (
          <ul className={s.steps} aria-label={t("Filters")}>
            {steps.map((step, index) => (
              <li key={index}>
                <Button className={s.quiet} onClick={() => onFindFilter(step.name)}>
                  {step.name}
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
        {item.blocked ? <p className={s.muted}>{t(item.blocked)}</p> : null}
        {isFilter && !item.blocked ? (
          <FilterOptions entry={item.entry} overrides={overrides} onChange={onOption} />
        ) : null}
      </div>
      <div className={s.actions}>
        <Button variant="solid" disabled={item.blocked !== null} onClick={() => onApply(item)}>
          {isFilter ? t("Add to chain") : t("Use look")}
        </Button>
        <Button className={s.quiet} aria-pressed={favorite} onClick={() => onToggleFavorite(item)}>
          {favorite ? t("Favorited") : t("Favorite")}
        </Button>
        {isFilter ? (
          <Button className={s.quiet} onClick={() => onFindLooks(item.name)}>
            {t("Find looks")}
          </Button>
        ) : null}
        {item.kind === "saved" ? (
          <Button
            className={confirmingDelete ? s.danger : s.quiet}
            onClick={() =>
              confirmingDelete ? onDeleteSaved(item.name) : setConfirmingDelete(true)
            }
          >
            {confirmingDelete ? t("Delete for good") : t("Delete")}
          </Button>
        ) : null}
      </div>
    </>
  );
};

export default LookDetails;
