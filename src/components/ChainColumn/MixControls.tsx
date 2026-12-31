import { t } from "@src/i18n";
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
  dark: { label: "Up to brightness", hint: "Anything darker than this is taken." },
  light: { label: "From brightness", hint: "Anything lighter than this is taken." },
  color: { label: "Color range", hint: "How far from the color still counts as the color." },
};

export const describeMix = ({ strength, mask, linearLight }: FilterMix, animated: boolean) =>
  [
    animated ? t("Animated") : strength < 1 ? `${Math.round(strength * 100)}%` : "",
    linearLight ? t("Linear light") : "",
    mask
      ? mask.invert
        ? t("All but one color")
        : t(PLACES.find((p) => p.value === mask.by)?.label ?? "")
      : "",
  ]
    .filter(Boolean)
    .join(", ");

type MaskFieldsProps = {
  mask: FilterMask | undefined;
  hint: string;
  onChange: (mask: FilterMask | undefined) => void;
};

const Percent = ({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (share: number) => void;
}) => (
  <RangeControl
    label={label}
    value={Math.round(value * 100)}
    min={0}
    max={100}
    onChange={(next) => onChange(next / 100)}
  />
);

/** Where something shows. */
export const MaskFields = ({ mask, hint, onChange }: MaskFieldsProps) => {
  const reach = mask && REACH[mask.by];
  return (
    <>
      <Field
        label={t("Apply to")}
        hint={hint}
        onReset={mask ? () => onChange(undefined) : undefined}
      >
        <Select
          label={t("Apply to")}
          value={mask?.by ?? ALL}
          options={PLACES}
          onChange={(next) => onChange(next === ALL ? undefined : START[next as FilterMask["by"]])}
        />
      </Field>
      {mask && reach ? (
        <>
          {mask.by === "color" ? (
            <>
              <Field label={t("Color")}>
                <ColorControl
                  label={t("Color")}
                  value={mask.color ?? [0, 0, 0]}
                  onChange={(color) => onChange({ ...mask, color })}
                />
              </Field>
              <Field label={t("All other colors")} hint={t("Leaves this color alone instead.")}>
                <Switch
                  label={t("All other colors")}
                  checked={mask.invert ?? false}
                  onChange={(invert) => onChange({ ...mask, invert })}
                />
              </Field>
            </>
          ) : null}
          <Field label={t(reach.label)} hint={t(reach.hint)}>
            <Percent
              label={t(reach.label)}
              value={mask.at}
              onChange={(at) => onChange({ ...mask, at })}
            />
          </Field>
          <Field label={t("Soft edge")} hint={t("How gradually it fades out where its part ends.")}>
            <Percent
              label={t("Soft edge")}
              value={mask.soft}
              onChange={(soft) => onChange({ ...mask, soft })}
            />
          </Field>
        </>
      ) : null}
    </>
  );
};

export const LinearLight = ({
  mix,
  onChange,
}: {
  mix: FilterMix;
  onChange: (value: FilterMix) => void;
}) => (
  <Field
    label={t("Linear light")}
    hint={t(
      "Blend strength and soft edges in linear RGB for brighter fades. Mask selection stays the same.",
    )}
  >
    <Switch
      label={t("Linear light")}
      checked={mix.linearLight ?? false}
      onChange={(linearLight) => onChange({ ...mix, linearLight })}
    />
  </Field>
);
export function withMask(mix: FilterMix, mask?: FilterMask) {
  const next = { ...mix };
  if (mask) next.mask = mask;
  else delete next.mask;
  return next;
}

type MixControlsProps = {
  remember?: string | undefined;
  mix: FilterMix | undefined;
  /** The strength has keyframes. */
  animated: boolean;
  onChange: (mix: FilterMix | null) => void;
};

/** How much of a filter shows, and where. Most people never need it, so it starts closed. */
export const MixControls = ({
  remember,
  mix = { strength: 1 },
  animated,
  onChange,
}: MixControlsProps) => {
  const { strength, mask } = mix;
  return (
    <Disclosure
      remember={remember}
      label={t("Strength and mask")}
      summary={describeMix(mix, animated)}
    >
      <RangeField
        name={STRENGTH}
        label={t("Strength")}
        hint={t("Mixes the filter with the picture before it. At 0 the filter does not show.")}
        value={Math.round(strength * 100)}
        min={0}
        max={100}
        scale={100}
        onReset={strength < 1 ? () => onChange({ ...mix, strength: 1 }) : undefined}
        onChange={(next) => onChange({ ...mix, strength: next / 100 })}
      />
      <LinearLight mix={mix} onChange={onChange} />
      <MaskFields
        mask={mask}
        hint={t("Limits the filter to parts of the picture, by how they look before it.")}
        onChange={(next) => onChange(withMask(mix, next))}
      />
    </Disclosure>
  );
};
