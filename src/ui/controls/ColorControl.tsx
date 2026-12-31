import { t } from "@src/i18n";
import { HexColorInput, HexColorPicker } from "react-colorful";
import { hexToRgb, rgbToHex } from "./helpers";
import { IconButton } from "../IconButton";
import { Popover } from "../Popover";
import { randomColor } from "./randomColors";
import s from "./FilterControls.module.css";

type ColorControlProps = {
  label: string;
  value: string | number[];
  onChange: (rgb: number[]) => void;
};

type PickColorProps = { label: string; hex: string; onChange: (hex: string) => void };

/** The picker on its own, for a control that opens it in its own way. */
export const PickColor = ({ label, hex, onChange }: PickColorProps) => (
  <div className={s.picker}>
    <HexColorPicker color={hex} onChange={onChange} />
    <HexColorInput
      type="text"
      data-part="text-field"
      className={s.fill}
      aria-label={t("{label} hex", { label })}
      color={hex}
      prefixed
      onChange={onChange}
    />
  </div>
);

export const ColorControl = ({ label, value, onChange }: ColorControlProps) => {
  const hex = Array.isArray(value) ? rgbToHex(value) : value || "#000000";
  const change = (next: string) => onChange(hexToRgb(next));
  return (
    <span className={s.colorRow}>
      <IconButton
        icon="dice"
        label={t("Random {label}", { label: label.toLowerCase() })}
        tip={t("Random color")}
        onClick={() => onChange(randomColor())}
      />
      <Popover
        label={label}
        align="end"
        trigger={
          <button type="button" className={s.color} aria-label={`${label}, ${hex}`}>
            {hex}
            <span className={s.chip} style={{ background: hex }} />
          </button>
        }
      >
        <PickColor label={label} hex={hex} onChange={change} />
      </Popover>
    </span>
  );
};
