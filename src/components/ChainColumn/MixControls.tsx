import type { FilterMask, FilterMix } from "@gyng/ditherer-filters";
import { Disclosure, Field, Select, Switch } from "@src/ui";
import { ColorControl } from "@src/ui/controls/ColorControl";
import { RangeControl } from "@src/ui/controls/RangeControl";
import { RangeField } from "@src/ui/controls/RangeField";
import { STRENGTH } from "utils/keyframes";

const ALL = "all";
type Place = typeof ALL | FilterMask["by"];

const PLACES: Array<{ value: Place; label: string }> = [
  { value: ALL, label: "Whole picture" },
  { value: "dark", label: "Dark parts" },
  { value: "light", label: "Light parts" },
  { value: "color", label: "One color" },
];

const START: Record<FilterMask["by"], FilterMask> = {
  dark: { by: "dark", at: 0.4, soft: 0.1 },
  light: { by: "light", at: 0.6, soft: 0.1 },
  color: { by: "color", at: 0.2, soft: 0.1, color: [255, 0, 0] },
};

const REACH = {
  dark: { label: "Up to brightness", hint: "Anything darker than this gets the filter." },
  light: { label: "From brightness", hint: "Anything lighter than this gets the filter." },
  color: { label: "Color range", hint: "How far from the color still counts as the color." },
};

const describe = ({ strength, mask }: FilterMix, animated: boolean) =>
  [
    animated ? "Animated" : strength < 1 ? `${Math.round(strength * 100)}%` : "",
    mask
      ? mask.invert
        ? "All but one color"
        : PLACES.find((p) => p.value === mask.by)?.label
      : "",
  ]
    .filter(Boolean)
    .join(", ");

type MixControlsProps = {
  mix: FilterMix | undefined;
  /** The strength has keyframes. */
  animated: boolean;
  onChange: (mix: FilterMix | null) => void;
};

/** How much of a filter shows, and where. Most people never need it, so it starts closed. */
export const MixControls = ({ mix = { strength: 1 }, animated, onChange }: MixControlsProps) => {
  const { strength, mask } = mix;
  const setMask = (next: FilterMask | undefined) =>
    onChange(next ? { strength, mask: next } : { strength });
  const percent = (label: string, value: number, set: (share: number) => void) => (
    <RangeControl
      label={label}
      value={Math.round(value * 100)}
      min={0}
      max={100}
      onChange={(next) => set(next / 100)}
    />
  );
  const reach = mask && REACH[mask.by];
  return (
    <Disclosure label="Strength and mask" summary={describe(mix, animated)}>
      <RangeField
        name={STRENGTH}
        label="Strength"
        hint="Mixes the filter with the picture before it. At 0 the filter does not show."
        value={Math.round(strength * 100)}
        min={0}
        max={100}
        scale={100}
        onReset={strength < 1 ? () => onChange({ ...mix, strength: 1 }) : undefined}
        onChange={(next) => onChange({ ...mix, strength: next / 100 })}
      />
      <Field
        label="Apply to"
        hint="Limits the filter to parts of the picture, by how they look before it."
        onReset={mask ? () => setMask(undefined) : undefined}
      >
        <Select
          label="Apply to"
          value={mask?.by ?? ALL}
          options={PLACES}
          onChange={(next) => setMask(next === ALL ? undefined : START[next as FilterMask["by"]])}
        />
      </Field>
      {mask && reach ? (
        <>
          {mask.by === "color" ? (
            <>
              <Field label="Color">
                <ColorControl
                  label="Color"
                  value={mask.color ?? [0, 0, 0]}
                  onChange={(color) => setMask({ ...mask, color })}
                />
              </Field>
              <Field label="All other colors" hint="Leaves this color alone instead.">
                <Switch
                  label="All other colors"
                  checked={mask.invert ?? false}
                  onChange={(invert) => setMask({ ...mask, invert })}
                />
              </Field>
            </>
          ) : null}
          <Field label={reach.label} hint={reach.hint}>
            {percent(reach.label, mask.at, (at) => setMask({ ...mask, at }))}
          </Field>
          <Field label="Soft edge" hint="How gradually the filter fades out where its part ends.">
            {percent("Soft edge", mask.soft, (soft) => setMask({ ...mask, soft }))}
          </Field>
        </>
      ) : null}
    </Disclosure>
  );
};
