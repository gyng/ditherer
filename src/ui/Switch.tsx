import * as RadixSwitch from "@radix-ui/react-switch";
import { useFieldDescription } from "./Field";
import s from "./Switch.module.css";

export type SwitchProps = {
  label: string;
  tip?: string | undefined;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean | undefined;
};

export const Switch = ({ label, tip, checked, onChange, disabled }: SwitchProps) => (
  <RadixSwitch.Root
    data-part="switch"
    data-tip={tip}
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
