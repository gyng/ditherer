import { t } from "@src/i18n";
import { useEffect, useRef, useState } from "react";
import { parseRangeEntry } from "./helpers";
import { useFieldDescription } from "../Field";
import { Slider } from "../Slider";
import s from "./FilterControls.module.css";

export type RangeControlProps = {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number | undefined;
  /** Lets a typed value pass the slider, up to this far from zero. */
  entryLimit?: number;
  onChange: (value: number) => void;
  onHold?: ((held: boolean) => void) | undefined;
};

/** Without the noise of binary fractions, as in 1.4000000000000001. */
const format = (value: number) => String(Number(value.toPrecision(6)));

export const RangeControl = ({
  label,
  value,
  min,
  max,
  step,
  entryLimit,
  onChange,
  onHold,
}: RangeControlProps) => {
  const [draft, setDraft] = useState(format(value));
  const entryMin = entryLimit ? -entryLimit : min;
  const entryMax = entryLimit ?? max;
  const cancelled = useRef(false);
  const description = useFieldDescription();

  useEffect(() => setDraft(format(value)), [value]);

  const commit = () => {
    const next =
      cancelled.current || !draft.trim() ? null : parseRangeEntry(draft, entryMin, entryMax);
    cancelled.current = false;
    setDraft(format(next ?? value));
    if (next !== null && !Object.is(next, value)) onChange(next);
  };

  return (
    <>
      <div className={s.slider}>
        <Slider
          label={label}
          value={value}
          min={min}
          max={max}
          step={step}
          onChange={onChange}
          onHold={onHold}
        />
      </div>
      <input
        type="number"
        data-part="number-field"
        className={s.number}
        aria-label={t("{label} value", { label })}
        aria-describedby={description}
        min={entryMin}
        max={entryMax}
        step={step ?? 1}
        inputMode={min < 0 ? "text" : "decimal"}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onFocus={(event) => event.target.select()}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") {
            // Reverts the entry only; a surrounding dialog stays open.
            event.stopPropagation();
            cancelled.current = true;
            event.currentTarget.blur();
          }
        }}
      />
    </>
  );
};
