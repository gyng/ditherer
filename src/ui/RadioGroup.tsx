import { t } from "@src/i18n";
import { useId } from "react";
import { useFieldDescription } from "./Field";
import s from "./RadioGroup.module.css";

type RadioGroupProps<T extends string> = {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  disabled?: boolean | undefined;
};

/** A few choices, all in sight. */
export const RadioGroup = <T extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
}: RadioGroupProps<T>) => {
  const name = useId();
  const description = useFieldDescription();
  return (
    <div className={s.group} role="radiogroup" aria-label={label} aria-describedby={description}>
      {options.map((option) => (
        <label key={option.value} className={s.option} data-disabled={disabled || undefined}>
          <input
            type="radio"
            className={s.radio}
            data-part="radio"
            name={name}
            value={option.value}
            checked={option.value === value}
            disabled={disabled}
            onChange={() => onChange(option.value)}
          />
          {t(option.label)}
        </label>
      ))}
    </div>
  );
};
