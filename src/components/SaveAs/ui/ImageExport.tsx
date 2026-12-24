import type { ReactNode } from "react";
import { Button, Field, RadioGroup } from "@src/ui";
import { IMAGE_FORMATS } from "../constants";
import type { ImageExportProps } from "./types";
import { Actions, CopyButton, ResolutionFields, SliderField } from "./fields";
import s from "./styles.module.css";

export const ImageFields = ({
  seekBar,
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
    <SliderField
      label="Quality"
      disabled={format === "png"}
      value={format === "png" ? 1 : quality}
      min={0.01}
      max={1}
      step={0.01}
      format={(value) => (format === "png" ? "Lossless" : `${Math.round(value * 100)}%`)}
      onChange={setQuality}
    />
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

export const ImageActions = ({ canvasReady, copySuccess, onSave, onCopy }: ImageExportProps) => (
  <Actions>
    <CopyButton copied={copySuccess} disabled={!canvasReady} onCopy={onCopy} />
    <Button variant="solid" disabled={!canvasReady} onClick={onSave}>
      Save
    </Button>
  </Actions>
);
