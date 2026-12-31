import { t } from "@src/i18n";
import { BRANCH_BLENDS, type BranchBlend, type FilterBranch } from "@gyng/ditherer-filters";
import type { BranchChange } from "reducers/branches";
import { Disclosure, Field, Select } from "@src/ui";
import { RangeControl } from "@src/ui/controls/RangeControl";
import { BLENDS } from "utils/layers";
import { describeMix, MaskFields, LinearLight, withMask } from "./MixControls";

const NORMAL = "normal";
const BLEND_CHOICES = [
  { value: NORMAL, label: "Normal", desc: "Covers what the chain made" },
  ...BRANCH_BLENDS.map((value) => ({ value, label: BLENDS[value] })),
];
const STARTS = [
  { value: "split", label: "The split", desc: "The picture where the branch leaves the chain" },
  { value: "source", label: "The original", desc: "The picture before any filter" },
];

type BranchControlsProps = {
  remember?: string | undefined;
  branch: FilterBranch;
  onChange: (change: BranchChange) => void;
};

/** How a branch comes back into the chain, shown where it does. */
export const BranchControls = ({ remember, branch, onChange }: BranchControlsProps) => {
  const { from, blend, mix = { strength: 1 } } = branch;
  const summary = [t(blend ? BLENDS[blend] : "Normal"), describeMix(mix, false)]
    .filter(Boolean)
    .join(", ");
  return (
    <Disclosure remember={remember} label={t("Join")} summary={summary}>
      <Field
        label={t("Blend")}
        hint={t("How the branch is laid over the chain.")}
        onReset={blend ? () => onChange({ blend: undefined }) : undefined}
      >
        <Select
          label={t("Blend")}
          value={blend ?? NORMAL}
          options={BLEND_CHOICES}
          onChange={(next) =>
            onChange({ blend: next === NORMAL ? undefined : (next as BranchBlend) })
          }
        />
      </Field>
      <Field
        label={t("Strength")}
        hint={t("How much of the branch shows. At 0 only the chain does.")}
      >
        <RangeControl
          label={t("Branch strength")}
          value={Math.round(mix.strength * 100)}
          min={0}
          max={100}
          onChange={(next) => onChange({ mix: { ...mix, strength: next / 100 } })}
        />
      </Field>
      <Field
        label={t("Starts from")}
        hint={t("The picture that the first filter of the branch gets.")}
        onReset={from ? () => onChange({ from: undefined }) : undefined}
      >
        <Select
          label={t("Starts from")}
          value={from ?? "split"}
          options={STARTS}
          onChange={(next) => onChange({ from: next === "source" ? "source" : undefined })}
        />
      </Field>
      <LinearLight mix={mix} onChange={(next) => onChange({ mix: next })} />
      <MaskFields
        mask={mix.mask}
        hint={t("Limits the branch to parts of the picture, by how the chain made them look.")}
        onChange={(mask) => onChange({ mix: withMask(mix, mask) })}
      />
    </Disclosure>
  );
};
