import * as RadixSwitch from "@radix-ui/react-switch";
import { useFieldDescription } from "./Field";
import s from "./Switch.module.css";

export type SwitchProps = {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean | undefined;
};

export const Switch = ({ label, checked, onChange, disabled }: SwitchProps) => (
  <RadixSwitch.Root
    data-part="switch"
    className={s.root}
    aria-label={label}
    aria-describedby={useFieldDescription()}
    checked={checked}
    onCheckedChange={onChange}
    disabled={disabled ?? false}
  >
    <RadixSwitch.Thumb data-part="switch-thumb" className={s.thumb} />
  </RadixSwitch.Root>
);
