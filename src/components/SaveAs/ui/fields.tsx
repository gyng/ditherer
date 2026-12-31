import { t } from "@src/i18n";
import type { ReactNode } from "react";
import { Button, Field, ProgressBar, RadioGroup, Select, Slider, Switch, TextField } from "@src/ui";
import { cx } from "@src/ui/cx";
import { CAPTURE_MODES, EXPORT_RANGES, SIZES, type CaptureMode } from "../constants";
import { canWriteClipboard } from "../helpers";
import type { ResolutionProps } from "./types";
import { clampRangeEnd, clampRangeStart } from "./range";
import s from "./styles.module.css";

type FieldProps = { label: string; hint?: string; disabled?: boolean };

const hintProps = (hint: string | undefined) => (hint ? { hint } : {});

export const SelectField = <T extends string>({
  label,
  hint,
  disabled = false,
  value,
  options,
  onChange,
}: FieldProps & {
  value: T;
  options: { value: T; label: string; hint?: string }[];
  onChange: (value: T) => void;
}) => (
  <Field label={label} {...hintProps(hint)}>
    <Select
      label={label}
      value={value}
      options={options}
      disabled={disabled}
      onChange={(next) => onChange(next as T)}
    />
  </Field>
);

export const SwitchField = ({
  label,
  hint,
  disabled = false,
  checked,
  onChange,
}: FieldProps & { checked: boolean; onChange: (checked: boolean) => void }) => (
  <Field label={label} {...hintProps(hint)}>
    <Switch label={label} checked={checked} disabled={disabled} onChange={onChange} />
  </Field>
);

export const SliderField = ({
  label,
  hint,
  disabled = false,
  value,
  min,
  max,
  step = 1,
  format = String,
  onChange,
}: FieldProps & {
  value: number;
  min: number;
  max: number;
  step?: number;
  format?: (value: number) => string;
  onChange: (value: number) => void;
}) => (
  <Field label={label} {...hintProps(hint)}>
    <div className={s.slider}>
      <Slider
        label={label}
        value={value}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        onChange={onChange}
      />
    </div>
    <span className={s.value}>{format(value)}</span>
  </Field>
);

export const formatFps = (value: number) => t("{value} fps", { value });

export const ResolutionFields = ({
  disabled = false,
  resolution,
  customMultiplier,
  setResolution,
  setCustomMultiplier,
}: ResolutionProps & { disabled?: boolean }) => (
  <Field label={t("Resolution")}>
    {/* Keeps its place, so that the choices stay where they are. */}
    <TextField
      label={t("Custom resolution multiplier")}
      className={cx(s.number, resolution !== "custom" && s.away)}
      type="number"
      disabled={disabled}
      min={1}
      max={8}
      step={1}
      value={customMultiplier}
      onChange={(event) =>
        setCustomMultiplier(Math.max(1, Math.min(8, parseInt(event.target.value) || 1)))
      }
    />
    <RadioGroup
      label={t("Resolution")}
      value={resolution}
      options={SIZES}
      disabled={disabled}
      onChange={setResolution}
    />
  </Field>
);

const CAPTURE_MODE_HINT =
  "Every frame reads the file itself, so slow filters cannot drop or repeat a frame. " +
  "Realtime records the result as it plays, with any stutter.";

export const CaptureModeField = ({
  value,
  disabled,
  onChange,
}: {
  value: CaptureMode;
  disabled: boolean;
  onChange: (value: CaptureMode) => void;
}) => (
  <SelectField
    label={t("Capture")}
    hint={CAPTURE_MODE_HINT}
    value={value}
    disabled={disabled}
    options={CAPTURE_MODES}
    onChange={onChange}
  />
);

export const formatSeconds = (value: number) => `${value.toFixed(2)} s`;

/** Whole video or a start and end time, in seconds. */
export const RangeFields = ({
  scope,
  start,
  end,
  duration,
  disabled,
  onScopeChange,
  onStartChange,
  onEndChange,
}: {
  scope: "loop" | "range";
  start: number;
  end: number;
  duration: number;
  disabled: boolean;
  onScopeChange: (value: "loop" | "range") => void;
  onStartChange: (value: number) => void;
  onEndChange: (value: number) => void;
}) => (
  <>
    <SelectField
      label={t("Range")}
      value={scope}
      disabled={disabled}
      options={EXPORT_RANGES}
      onChange={onScopeChange}
    />
    {scope === "range" && (
      <>
        <SliderField
          label={t("Start")}
          value={clampRangeStart(start, end)}
          min={0}
          max={Math.max(0, duration)}
          step={0.01}
          format={formatSeconds}
          disabled={disabled}
          onChange={(value) => onStartChange(clampRangeStart(value, end))}
        />
        <SliderField
          label={t("End")}
          value={clampRangeEnd(end, start, duration)}
          min={0.01}
          max={Math.max(0.01, duration)}
          step={0.01}
          format={formatSeconds}
          disabled={disabled}
          onChange={(value) => onEndChange(clampRangeEnd(value, start, duration))}
        />
      </>
    )}
  </>
);

/** What a render button does now. It says so when it takes a moment to stop. */
export const renderLabel = (exporting: boolean, stopping: boolean) =>
  stopping ? t("Stopping…") : exporting ? t("Stop") : t("Render");

/** The dialog footer: what is happening on the left, what you can do on the right. */
export const Actions = ({ status, children }: { status?: ReactNode; children: ReactNode }) => (
  <div className={s.actions}>
    {status}
    <div className={s.buttons}>{children}</div>
  </div>
);

export const ProgressStatus = ({
  progress,
  progressValue,
}: {
  progress: string | null;
  progressValue: number | null;
}) => {
  const working = progressValue !== null;
  return (
    <div className={s.status}>
      {/* Only the outcome is read out, and not each frame. */}
      <span role="status">{working ? "" : progress}</span>
      {working && (
        <>
          <span>{progress}</span>
          <ProgressBar label={t("Export progress")} value={progressValue} />
        </>
      )}
    </div>
  );
};

export const CopyButton = ({
  copied,
  disabled = false,
  onCopy,
}: {
  copied: boolean;
  disabled?: boolean;
  onCopy: () => void | Promise<void>;
}) =>
  canWriteClipboard() ? (
    <Button disabled={disabled} onClick={() => void onCopy()}>
      <span aria-live="polite">{copied ? t("Copied") : t("Copy")}</span>
    </Button>
  ) : null;

/** Save and copy, once there is a result. */
export const ResultButtons = ({
  blob,
  copied,
  onSave,
  onCopy,
}: {
  blob: Blob | null;
  copied: boolean;
  onSave: () => void;
  onCopy: () => void | Promise<void>;
}) =>
  blob ? (
    <>
      <CopyButton copied={copied} onCopy={onCopy} />
      <Button variant="solid" onClick={onSave}>
        {t("Save")}
      </Button>
    </>
  ) : null;
