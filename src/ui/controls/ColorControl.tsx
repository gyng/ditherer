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

export const ColorControl = ({ label, value, onChange }: ColorControlProps) => {
  const hex = Array.isArray(value) ? rgbToHex(value) : value || "#000000";
  const change = (next: string) => onChange(hexToRgb(next));
  return (
    <span className={s.colorRow}>
      <IconButton
        icon="dice"
        label={`Random ${label.toLowerCase()}`}
        tip="Random color"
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
        <div className={s.picker}>
          <HexColorPicker color={hex} onChange={change} />
          <HexColorInput
            type="text"
            data-part="text-field"
            className={s.fill}
            aria-label={`${label} hex`}
            color={hex}
            prefixed
            onChange={change}
          />
        </div>
      </Popover>
    </span>
  );
};
