import type { FilterOptionDefinitions, FilterOptionValues } from "@gyng/ditherer-filters";

export type ControlSetter = (optionName: string, value: unknown, chainIndex?: number) => void;
export type PaletteColorSaver = (name: string, colors: number[][]) => void;
export type PaletteColorDeleter = (name: string) => void;

export interface NestedControlsProps {
  optionTypes?: FilterOptionDefinitions;
  options?: FilterOptionValues;
  inputCanvas?: HTMLCanvasElement | null;
  onSetFilterOption?: ControlSetter;
  onSetPaletteOption?: ControlSetter;
  onAddPaletteColor?: (color: number[]) => void;
  onSaveColorPalette?: PaletteColorSaver;
  onDeleteColorPalette?: PaletteColorDeleter;
}

export interface PaletteValue extends FilterOptionValues {
  name: string;
  optionTypes?: FilterOptionDefinitions;
  options?: FilterOptionValues;
}
