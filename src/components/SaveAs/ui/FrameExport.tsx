import { t } from "@src/i18n";
import { Button } from "@src/ui";
import { fastestRate } from "../constants";
import type { FrameFormat } from "../export/exportFrames";
import type { FrameExportPanelProps } from "./types";
import {
  Actions,
  ProgressStatus,
  RangeFields,
  ResultButtons,
  SliderField,
  SwitchField,
  formatFps,
  renderLabel,
} from "./fields";
import s from "./styles.module.css";

const PREVIEW_LABELS: Record<FrameFormat, string> = {
  gif: "GIF export preview",
  apng: "Animated PNG export preview",
  sequence: "",
  contact: "Contact sheet export preview",
};

export const FramePreview = ({ result, resultUrl }: FrameExportPanelProps) =>
  result && resultUrl ? (
    <img src={resultUrl} className={s.preview} alt={t(PREVIEW_LABELS[result.format])} />
  ) : null;

/** How much to export, when the source does not say. Keeps its place while there is nothing to ask. */
export const FrameCountFields = ({
  hasSourceVideo,
  exporting,
  videoFormat,
  frames,
  contactColumns,
  onSetFrames,
  onSetContactColumns,
}: FrameExportPanelProps) => {
  const isContact = videoFormat === "contact";
  return (
    <div className={s.counts}>
      {(isContact || (!hasSourceVideo && videoFormat !== "recording")) && (
        <SliderField
          label={t("Frames")}
          value={frames}
          min={1}
          max={isContact ? 64 : 240}
          disabled={exporting}
          onChange={onSetFrames}
        />
      )}
      {isContact && (
        <SliderField
          label={t("Columns")}
          value={contactColumns}
          min={1}
          max={Math.max(1, frames)}
          disabled={exporting}
          onChange={onSetContactColumns}
        />
      )}
    </div>
  );
};

export const FrameFields = ({
  hasSourceVideo,
  exporting,
  videoFormat,
  loopAutoFps,
  gifFps,
  videoDuration,
  loopExportScope,
  loopRangeStart,
  loopRangeEnd,
  onSetLoopAutoFps,
  onSetGifFps,
  onSetLoopExportScope,
  onSetLoopRangeStart,
  onSetLoopRangeEnd,
}: FrameExportPanelProps) => {
  const isContact = videoFormat === "contact";

  return (
    <>
      {!isContact && (
        <>
          {hasSourceVideo && (
            <SwitchField
              label={t("Match source frame rate")}
              checked={loopAutoFps}
              disabled={exporting}
              onChange={onSetLoopAutoFps}
            />
          )}
          {(!loopAutoFps || !hasSourceVideo) && (
            <SliderField
              label={t("Frame rate")}
              value={Math.min(gifFps, fastestRate(videoFormat))}
              min={1}
              max={fastestRate(videoFormat)}
              format={formatFps}
              disabled={exporting}
              onChange={onSetGifFps}
            />
          )}
        </>
      )}
      {hasSourceVideo && (
        <RangeFields
          scope={loopExportScope}
          start={loopRangeStart}
          end={loopRangeEnd}
          duration={videoDuration}
          disabled={exporting}
          onScopeChange={onSetLoopExportScope}
          onStartChange={onSetLoopRangeStart}
          onEndChange={onSetLoopRangeEnd}
        />
      )}
    </>
  );
};

export const FrameActions = ({
  exporting,
  stopping,
  copySuccess,
  result,
  progress,
  progressValue,
  onAbortExport,
  onVideoExport,
  onSaveFrames,
  onCopyFrames,
}: FrameExportPanelProps) => (
  <Actions status={<ProgressStatus progress={progress} progressValue={progressValue} />}>
    <Button
      variant={exporting ? "outline" : result ? "text" : "solid"}
      waiting={stopping}
      onClick={exporting ? onAbortExport : onVideoExport}
    >
      {renderLabel(exporting, stopping)}
    </Button>
    {!exporting && (
      <ResultButtons
        blob={result?.blob ?? null}
        copied={copySuccess}
        onSave={onSaveFrames}
        onCopy={onCopyFrames}
      />
    )}
  </Actions>
);
