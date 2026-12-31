import { t } from "@src/i18n";
import { cx } from "./cx";
import s from "./Chips.module.css";

export type ChipsProps = {
  /** Accessible name, such as "Categories". */
  label: string;
  names: readonly string[];
  /** Null for all of them. */
  value: string | null;
  onChange: (name: string | null) => void;
  className?: string | undefined;
};

/** Pills that narrow the list below them to one group. A second press shows all again. */
export const Chips = ({ label, names, value, onChange, className }: ChipsProps) => {
  const chip = (name: string, next: string | null, isOn: boolean) => (
    <button
      key={name}
      type="button"
      className={s.chip}
      data-part="chip"
      aria-pressed={isOn}
      onClick={() => onChange(next)}
    >
      {t(name)}
    </button>
  );
  return (
    <div
      className={cx(s.chips, className)}
      role="group"
      aria-label={label}
      // Enter would also choose from the list.
      onKeyDown={(event) => event.key === "Enter" && event.stopPropagation()}
    >
      <span className={s.all}>{chip(t("All"), null, value === null)}</span>
      {names.map((name) => chip(name, name === value ? null : name, name === value))}
    </div>
  );
};
