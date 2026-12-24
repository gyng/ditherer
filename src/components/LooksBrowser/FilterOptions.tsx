import { ACTION } from "@gyng/ditherer-filters";
import type { FilterOptionValues } from "@gyng/ditherer-filters";
import { FilterControls } from "@src/ui/controls";
import type { PaletteValue } from "@src/ui/controls/types";
import type { FilterEntry } from "components/filterCatalog";
import { resolveFilterOptions } from "./items";

type Props = {
  entry: FilterEntry;
  overrides: FilterOptionValues | undefined;
  onChange: (optionName: string, value: unknown) => void;
};

/** Settings to try on a filter before it joins the chain. */
const FilterOptions = ({ entry, overrides, onChange }: Props) => {
  const options: FilterOptionValues = resolveFilterOptions(entry.filter, overrides);
  // Actions such as Play drive the open project, not this preview.
  const optionTypes = Object.fromEntries(
    Object.entries(entry.filter.optionTypes ?? {}).filter(
      ([name, option]) => option.type !== ACTION && !name.startsWith("_"),
    ),
  );
  const palette = options.palette as PaletteValue | undefined;
  const setPaletteOption = (name: string, value: unknown) =>
    onChange("palette", { ...palette, options: { ...palette?.options, [name]: value } });

  return (
    <FilterControls
      optionTypes={optionTypes}
      options={options}
      onSetFilterOption={onChange}
      onSetPaletteOption={setPaletteOption}
      onAddPaletteColor={(color) => {
        const colors = palette?.options?.colors;
        setPaletteOption("colors", [
          ...(Array.isArray(colors) ? (colors as number[][]) : []),
          color,
        ]);
      }}
    />
  );
};

export default FilterOptions;
