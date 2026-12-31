import { t, useLanguage } from "@src/i18n";
import { applyPaletteColors } from "./paletteHelpers";
import { CodeEditor } from "./CodeEditor";
import { filterCode, knobLabels } from "@gyng/ditherer-filters";
import { memo, useId } from "react";
import type {
  ActionOptionDefinition,
  EnumOptionDefinition,
  FilterOptionDefinitions,
  FilterOptionValues,
  RangeOptionDefinition,
  ThresholdMapPreviewOptionDefinition,
} from "@gyng/ditherer-filters";
import {
  ACTION,
  BOOL,
  COLOR,
  COLOR_ARRAY,
  CURVE,
  ENUM,
  PALETTE,
  paletteList,
  RANGE,
  STRING,
  TEXT,
  THRESHOLD_MAP_PREVIEW,
} from "@gyng/ditherer-filters";
import { valuesMatch, visibleOptionEntries } from "./helpers";
import { rowLabel } from "./labels";
import type { NestedControlsProps, PaletteValue } from "./types";
import { useCalmFilter } from "context/useFilter";
import { Button } from "../Button";
import { Field, TextField } from "../Field";
import { Popover } from "../Popover";
import { Select } from "../Select";
import { Switch } from "../Switch";
import { ColorControl } from "./ColorControl";
import { ReferenceImage } from "./ReferenceImage";
import { CurveControl } from "./CurveControl";
import { PaletteColors } from "./PaletteColors";
import { AnimationContext, RangeField } from "./RangeField";
import { ThresholdPattern } from "./ThresholdPattern";
import s from "./FilterControls.module.css";

export type FilterControlsProps = NestedControlsProps & {
  query?: string;
  only?: string[];
  first?: string[] | undefined;
};

type EnumEntry = { name?: string; value: string | number; desc?: string };

const enumEntry = (option: EnumEntry) => ({
  value: String(option.value),
  label: option.name || String(option.value),
  hint: option.desc,
});

/** Set where the choices of an option are threshold maps, which are easier to pick by eye. */
const patternFor = (
  name: string,
  optionTypes: FilterOptionDefinitions,
  options: FilterOptionValues,
) => {
  const preview = Object.values(optionTypes).find(
    (option) =>
      option.type === THRESHOLD_MAP_PREVIEW &&
      ((option as ThresholdMapPreviewOptionDefinition).sourceOption ?? "thresholdMap") === name,
  ) as ThresholdMapPreviewOptionDefinition | undefined;
  return preview
    ? { polarity: String(options[preview.polarityOption ?? "thresholdPolarity"] ?? "") }
    : null;
};

const paletteOptions = paletteList.map((entry) => ({
  value: entry.palette.name,
  label: entry.name,
}));

/** Settings for a filter, one row per option. Defaults to the selected filter. */
export const FilterControls = memo(function FilterControls(props: FilterControlsProps) {
  useLanguage();
  const id = useId();
  const { state, actions, animating = false } = useCalmFilter();
  const { inputCanvas } = props;
  const filter = state.selected?.filter;
  const optionTypes: FilterOptionDefinitions = props.optionTypes || filter?.optionTypes || {};
  const options: FilterOptionValues = props.options || filter?.options || {};
  const names = typeof options.shader === "string" ? knobLabels(options.shader) : {};
  const onSetFilterOption = props.onSetFilterOption || actions.setFilterOption;
  const onSetPaletteOption = props.onSetPaletteOption || actions.setFilterPaletteOption;
  const onAddPaletteColor: (color: number[]) => void =
    props.onAddPaletteColor || actions.addPaletteColor;
  const onSaveColorPalette: (name: string, colors: number[][]) => void =
    props.onSaveColorPalette || actions.saveCurrentColorPalette;
  const onDeleteColorPalette: (name: string) => void =
    props.onDeleteColorPalette || actions.deleteCurrentColorPalette;

  const query = props.query?.trim().toLowerCase() ?? "";
  const matches = (name: string, label?: string) =>
    [name, names[name], rowLabel(label || name), t(rowLabel(label || name))].some((text) =>
      text?.toLowerCase().includes(query),
    );
  const available = visibleOptionEntries(optionTypes, options, animating);
  const first = props.first;
  if (first?.length)
    available.sort(([a], [b]) => Number(first.includes(b)) - Number(first.includes(a)));
  const rows =
    !query && !props.only
      ? available
      : available.filter(([name, option]) => {
          if (props.only && !props.only.includes(name)) return false;
          if (!query) return true;
          if (option.type === THRESHOLD_MAP_PREVIEW) return false;
          if (matches(name, option.type === COLOR_ARRAY ? "theme colors" : option.label))
            return true;
          if (option.type !== PALETTE) return false;
          const palette = (options[name] ?? option.default) as PaletteValue;
          return visibleOptionEntries(
            palette.optionTypes ?? {},
            palette.options ?? {},
            animating,
          ).some(([key, setting]) =>
            matches(key, setting.type === COLOR_ARRAY ? "theme colors" : setting.label),
          );
        });
  return (
    <div className={s.controls} data-filter-controls="">
      {query && !rows.length && !"strength and mask".includes(query) ? (
        <p role="status">{t("No matching settings")}</p>
      ) : null}
      {available.map((row) => {
        const [name, option] = row;
        // Searching must never discard an uncommitted program or shader draft.
        const hidden = rows !== available && !rows.includes(row);
        if (hidden && (option.type !== TEXT || props.options)) return null;
        const value = options[name] !== undefined ? options[name] : option.default;
        const label = names[name] || t(rowLabel(option.label || name));
        const set = (next: unknown) => onSetFilterOption(name, next);
        const field = {
          label,
          hint: option.desc && t(option.desc),
          onReset:
            option.default !== undefined && !valuesMatch(value, option.default)
              ? () => set(option.default)
              : undefined,
        };

        switch (option.type) {
          case ACTION: {
            const action = option as ActionOptionDefinition;
            const run = () =>
              action.action(actions, inputCanvas ?? null, state.selected?.filter?.func, options);
            if (action.toggle)
              return (
                <Field
                  key={name}
                  label={label}
                  hint={t("Keeps running the filter, so that it moves on a still image too.")}
                >
                  <Switch label={label} checked={animating} onChange={run} />
                </Field>
              );
            return (
              <div key={name} className={s.action}>
                <Button
                  data-tip={action.desc && t(action.desc)}
                  aria-describedby={action.desc ? `${id}-${name}` : undefined}
                  onClick={run}
                >
                  {label}
                </Button>
                {action.desc ? (
                  <>
                    <Popover
                      label={t("About {label}", { label })}
                      align="end"
                      trigger={
                        <Button className={s.quiet} aria-label={t("About {label}", { label })}>
                          {t("About")}
                        </Button>
                      }
                    >
                      <p className={s.note}>{t(action.desc)}</p>
                    </Popover>
                    <span id={`${id}-${name}`} hidden>
                      {t(action.desc)}
                    </span>
                  </>
                ) : null}
              </div>
            );
          }
          case RANGE: {
            const range = option as RangeOptionDefinition;
            return (
              <RangeField
                key={name}
                name={name}
                {...field}
                value={typeof value === "number" ? value : Number(value ?? 0)}
                min={range.range[0]}
                max={range.range[1]}
                step={range.step}
                rate={range.rate}
                onChange={set}
              />
            );
          }
          case BOOL:
            return (
              <Field key={name} {...field}>
                <Switch label={label} checked={Boolean(value)} onChange={set} />
              </Field>
            );
          case ENUM: {
            const pattern = patternFor(name, optionTypes, options);
            const entryOf = (entry: EnumEntry) => {
              const choice = enumEntry(entry);
              return pattern
                ? {
                    ...choice,
                    picture: <ThresholdPattern map={choice.value} polarity={pattern.polarity} />,
                  }
                : choice;
            };
            return (
              <Field
                key={name}
                {...field}
                // Choosing an entry stores its text, so "2" and 2 are the same choice.
                onReset={String(value) === String(option.default) ? undefined : field.onReset}
              >
                <Select
                  label={label}
                  value={String(value ?? "")}
                  onChange={set}
                  options={(option as EnumOptionDefinition).options.map((entry) =>
                    "options" in entry
                      ? { label: entry.label, options: entry.options.map(entryOf) }
                      : entryOf(entry),
                  )}
                />
              </Field>
            );
          }
          case STRING:
            if ("referenceImage" in option && option.referenceImage)
              return (
                <Field key={name} {...field} stacked>
                  <ReferenceImage
                    key={state.chain[state.activeIndex]?.id}
                    source={inputCanvas ?? null}
                    value={String(value ?? "")}
                    set={set}
                  />
                </Field>
              );
            return (
              <Field key={name} {...field}>
                <TextField
                  label={label}
                  className={s.text}
                  value={String(value ?? "")}
                  onChange={(event) => set(event.target.value)}
                />
              </Field>
            );
          case TEXT:
            if (!props.options && filter) {
              const code = filterCode(filter.name, options);
              const entry = state.chain[state.activeIndex];
              if (code && entry)
                return (
                  <div key={name} hidden={hidden}>
                    <CodeEditor
                      key={entry.id + code.text}
                      code={code}
                      origin={entry.codeOrigin ?? "editor"}
                      apply={(text) => {
                        set(text);
                        if (!entry.enabled) actions.chainToggle(entry.id);
                      }}
                    />
                  </div>
                );
            }
            if (hidden) return null;
            return (
              <Field key={name} {...field} stacked>
                <textarea
                  data-part="text-field"
                  className={s.textArea}
                  aria-label={label}
                  aria-description={option.desc && t(option.desc)}
                  value={String(value ?? "")}
                  rows={6}
                  wrap="off"
                  spellCheck={false}
                  onChange={(event) => set(event.target.value)}
                />
              </Field>
            );
          case COLOR:
            return (
              <Field key={name} {...field}>
                <ColorControl
                  label={label}
                  value={Array.isArray(value) ? (value as number[]) : String(value ?? "")}
                  onChange={set}
                />
              </Field>
            );
          case CURVE:
            return (
              <Field key={name} {...field} stacked>
                <CurveControl label={label} value={value} onChange={set} />
              </Field>
            );
          // Drawn in the dropdown of the option it belongs to.
          case THRESHOLD_MAP_PREVIEW:
            return null;
          case PALETTE: {
            const palette = value as PaletteValue;
            return (
              <div key={name} role="group" aria-label={label}>
                <Field label={label} hint={option.desc && t(option.desc)}>
                  <Select
                    label={label}
                    value={palette.name}
                    onChange={(next) => {
                      const chosen = paletteList.find((entry) => entry.palette.name === next);
                      if (chosen) set(chosen.palette);
                    }}
                    options={paletteOptions}
                  />
                </Field>
                {/* Only the settings of the filter itself have keyframes. */}
                <AnimationContext value={null}>
                  <FilterControls
                    {...(inputCanvas !== undefined ? { inputCanvas } : {})}
                    query={matches(name, option.label) ? "" : query}
                    optionTypes={palette.optionTypes ?? {}}
                    options={palette.options ?? {}}
                    onAddPaletteColor={onAddPaletteColor}
                    onSetPaletteOption={onSetPaletteOption}
                    onSetFilterOption={onSetPaletteOption}
                    onSaveColorPalette={onSaveColorPalette}
                    onDeleteColorPalette={onDeleteColorPalette}
                  />
                </AnimationContext>
              </div>
            );
          }
          case COLOR_ARRAY:
            return (
              <PaletteColors
                key={name}
                colors={Array.isArray(options.colors) ? (options.colors as number[][]) : []}
                inputCanvas={inputCanvas}
                onAdd={onAddPaletteColor}
                archivedTheme={options.archivedTheme}
                onChange={(colors, key) =>
                  applyPaletteColors(onSetPaletteOption, options.archivedTheme, colors, key)
                }
                onSave={onSaveColorPalette}
                onDelete={onDeleteColorPalette}
              />
            );
          default:
            return <div key={name}>{t("Unknown setting type")}</div>;
        }
      })}
    </div>
  );
});
