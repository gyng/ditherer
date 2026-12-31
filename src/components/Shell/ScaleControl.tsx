import { t } from "@src/i18n";
import { useState } from "react";
import { Button, Slider, TextField } from "@src/ui";
import { parseRangeEntry } from "@src/ui/controls/helpers";
import type { Command } from "./commands";
import s from "./ScaleControl.module.css";

const SLIDER_STEP = 0.01;

type ScaleRange = NonNullable<Command["range"]>;

/** Takes any scale in range, where the slider only offers steps. */
export const ScaleEntry = ({ label, value, min, max, set }: { label: string } & ScaleRange) => {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    const next = draft?.trim() ? parseRangeEntry(draft, min, max) : null;
    if (next !== null && next !== value) set(next);
    setDraft(null);
  };
  return (
    <TextField
      label={t("{label} value", { label })}
      className={s.scale ?? ""}
      inputMode="decimal"
      value={draft ?? String(Math.round(value * 1000) / 1000)}
      onChange={(event) => setDraft(event.target.value)}
      onFocus={(event) => event.target.select()}
      onBlur={commit}
      onKeyDown={(event) => event.key === "Enter" && commit()}
    />
  );
};

/** A scale as a slider, a typed value and a few presets. */
export const ScaleControl = ({
  label,
  hint,
  range,
}: {
  label: string;
  hint?: string | undefined;
  range: ScaleRange;
}) => {
  const { value, min, max, step, set } = range;
  // Even steps in ratio, so 0.5× and 2× sit equally far from 1×.
  const toTrack = (scale: number) => Math.log2(scale);
  const change = (next: number) => {
    const nearest = Math.round(2 ** next / step) * step;
    const moved = next - toTrack(value);
    // One press of an arrow key can be less than a step, and would lead nowhere.
    const stuck =
      nearest === Math.round(value / step) * step && Math.abs(moved) < SLIDER_STEP * 1.5;
    set(Math.min(max, Math.max(min, stuck ? value + Math.sign(moved) * step : nearest)));
  };
  return (
    <div className={s.control}>
      <div className={s.row}>
        <span>{label}</span>
        <ScaleEntry label={label} {...range} />
      </div>
      <Slider
        label={label}
        value={toTrack(value)}
        min={toTrack(min)}
        max={toTrack(max)}
        step={SLIDER_STEP}
        onChange={change}
      />
      <div className={s.presets}>
        {[0.25, 0.5, 1, 2, 4].map((scale) => (
          <Button key={scale} onClick={() => set(scale)} aria-pressed={value === scale}>
            {scale}×
          </Button>
        ))}
      </div>
      {hint ? <p className={s.hint}>{hint}</p> : null}
    </div>
  );
};
