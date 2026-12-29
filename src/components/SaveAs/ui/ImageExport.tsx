import type { ReactNode } from "react";
import { Button, Field, RadioGroup } from "@src/ui";
import { IMAGE_FORMATS } from "../constants";
import type { ImageExportProps } from "./types";
import { Actions, CopyButton, ResolutionFields, SliderField } from "./fields";
import s from "./styles.module.css";

export const ImageFields = ({
  seekBar,
  native,
  preparing,
  profile,
  setProfile,
  profileError,
  previewRef,
  format,
  quality,
  resolution,
  customMultiplier,
  exportWidth,
  exportHeight,
  canvasWidth,
  canvasHeight,
  largeExport,
  canvasReady,
  setFormat,
  setQuality,
  setResolution,
  setCustomMultiplier,
}: ImageExportProps & { seekBar: ReactNode }) => (
  <div className={s.fields}>
    <div className={s.screen} data-part="export-preview">
      <canvas
        key={format === "png" ? profile : "auto"}
        data-p3={format === "png" && profile === "display-p3" ? "" : undefined}
        ref={previewRef}
        className={s.preview}
        data-small={canvasWidth <= 200 && canvasHeight <= 200}
        role="img"
        aria-label="Image to be saved"
      />
    </div>
    {seekBar}
    <Field label="Format" stacked>
      <RadioGroup label="Format" value={format} options={IMAGE_FORMATS} onChange={setFormat} />
    </Field>
    {format === "png" ? (
      <>
        <Field
          label="Color profile"
          stacked
          hint="Choose an embedded ICC profile or a 16-bit PNG. Display P3 can process compatible color adjustments directly on an original-size still."
        >
          <RadioGroup
            label="Color profile"
            value={profile}
            options={[
              { label: "Auto", value: "auto" },
              { label: "sRGB ICC", value: "srgb" },
              { label: "Display P3", value: "display-p3" },
              { label: "16-bit sRGB", value: "srgb16" },
              { label: "16-bit HDR (PQ)", value: "pq16" },
            ]}
            onChange={setProfile}
          />
        </Field>
        {(profile === "srgb16" || profile === "pq16") && (
          <p className={s.note}>
            16-bit PNG preserves available precision. An 8-bit result still has 256 source levels
            per channel.{" "}
            {profile === "pq16" &&
              "Rec. 2020 PQ maps white to 203 nits. Use an HDR-aware viewer. The preview stays SDR."}
          </p>
        )}
        {profile === "display-p3" && (
          <p role="status" className={s.note}>
            {preparing
              ? "Preparing Display P3…"
              : native
                ? "Native Display P3 processing"
                : "Converted from sRGB. Native P3 needs a compatible still at 1× without layers or masks."}
          </p>
        )}
        {profileError && (
          <p className={s.warning} role="alert">
            {profileError}
          </p>
        )}
      </>
    ) : (
      <SliderField
        label="Quality"
        value={quality}
        min={0.01}
        max={1}
        step={0.01}
        format={(value) => `${Math.round(value * 100)}%`}
        onChange={setQuality}
      />
    )}
    <ResolutionFields
      resolution={resolution}
      customMultiplier={customMultiplier}
      setResolution={setResolution}
      setCustomMultiplier={setCustomMultiplier}
    />
    <p className={s.note}>
      {canvasReady ? `${exportWidth} × ${exportHeight}` : "No image yet"}
      {canvasReady && exportWidth !== canvasWidth
        ? `, enlarged from ${canvasWidth} × ${canvasHeight}`
        : null}
    </p>
    {largeExport && (
      <p className={s.warning} role="status">
        This is a large image. The export may fail or run out of memory.
      </p>
    )}
  </div>
);

export const ImageActions = ({
  canvasReady,
  copySuccess,
  onSave,
  onCopy,
  preparing,
}: ImageExportProps) => (
  <Actions>
    <CopyButton copied={copySuccess} disabled={!canvasReady} onCopy={onCopy} />
    <Button variant="solid" disabled={!canvasReady || preparing} onClick={onSave}>
      Save
    </Button>
  </Actions>
);
