import { t } from "@src/i18n";
import { useId, type ReactNode } from "react";
import * as RadixSelect from "@radix-ui/react-select";
import { Caret } from "./Caret";
import { cx } from "./cx";
import { useFieldDescription } from "./Field";
import { usePortalContainer } from "./usePortalContainer";
import surface from "./surface.module.css";
import s from "./Select.module.css";

export type SelectOption = {
  value: string;
  label: string;
  /** Explains the choice, under its name. */
  hint?: string | undefined;
  /** Shown before the name. Decorative. */
  picture?: ReactNode;
  disabled?: boolean | undefined;
  /** Its label is a name, such as that of a look or a file, and is not translated. */
  named?: boolean | undefined;
};
export type SelectOptionGroup = { label: string; options: SelectOption[] };

export type SelectProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean | undefined;
  options: (SelectOption | SelectOptionGroup)[];
};

// Radix reserves "" for "nothing selected", so every value is prefixed internally.
const encode = (value: string) => `=${value}`;
const decode = (value: string) => value.slice(1);

const Item = ({ value, label, hint, picture, disabled, named }: SelectOption) => {
  const hintId = useId();
  return (
    <RadixSelect.Item
      data-part="item"
      className={cx(surface.item, s.item)}
      value={encode(value)}
      disabled={disabled ?? false}
      aria-describedby={hint ? hintId : undefined}
    >
      {picture ? <span className={s.picture}>{picture}</span> : null}
      <span className={s.label}>
        <RadixSelect.ItemText>{named ? label : t(label)}</RadixSelect.ItemText>
      </span>
      {hint ? (
        <span id={hintId} className={s.hint}>
          {t(hint)}
        </span>
      ) : null}
    </RadixSelect.Item>
  );
};

export const Select = ({ label, value, onChange, disabled, options }: SelectProps) => {
  const container = usePortalContainer();
  const description = useFieldDescription();
  const selected = options
    .flatMap((option) => ("options" in option ? option.options : [option]))
    .find((option) => option.value === value);
  return (
    <RadixSelect.Root
      value={selected ? encode(value) : ""}
      onValueChange={(next) => onChange(decode(next))}
      disabled={disabled ?? false}
    >
      <RadixSelect.Trigger
        data-part="select"
        className={s.trigger}
        aria-label={label}
        aria-describedby={description}
      >
        {selected?.picture}
        <span className={s.value}>
          <RadixSelect.Value placeholder={value}>
            {selected && (selected.named ? selected.label : t(selected.label))}
          </RadixSelect.Value>
        </span>
        <Caret />
      </RadixSelect.Trigger>
      <RadixSelect.Portal container={container}>
        <RadixSelect.Content
          data-part="surface"
          className={cx(surface.surface, s.content)}
          position="popper"
          align="end"
          sideOffset={4}
          collisionPadding={8}
        >
          <RadixSelect.Viewport className={cx(surface.titles, s.viewport)}>
            {options.map((option) =>
              "options" in option ? (
                <RadixSelect.Group key={`group:${option.label}`}>
                  <RadixSelect.Label className={surface.title}>{t(option.label)}</RadixSelect.Label>
                  {option.options.map((entry) => (
                    <Item key={entry.value} {...entry} />
                  ))}
                </RadixSelect.Group>
              ) : (
                <Item key={option.value} {...option} />
              ),
            )}
          </RadixSelect.Viewport>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  );
};
