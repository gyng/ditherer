import { t } from "@src/i18n";
import { Button, ProgressBar } from "@src/ui";
import { formatTime } from "../helpers";
import type { RecordingPanelProps } from "./types";
import {
  Actions,
  CaptureModeField,
  ProgressStatus,
  RangeFields,
  ResultButtons,
  SelectField,
  SliderField,
  SwitchField,
  formatFps,
  renderLabel,
} from "./fields";
import s from "./styles.module.css";

/** The live stream while recording, then the result. */
export const RecordingPreview = ({ capturing, videoPreviewRef }: RecordingPanelProps) => (
  <video
    ref={videoPreviewRef}
    className={s.preview}
    aria-label={t("Recording preview")}
    controls={!capturing}
    autoPlay
    loop
    playsInline
  />
);

/** What stands in the way of a good export, which must not hide with the settings. */
export const RecordingWarnings = ({
  hasSourceVideo,
  videoLoopMode,
  includeVideoAudio,
  reliableVideoSupport,
}: RecordingPanelProps) => {
  if (!hasSourceVideo || videoLoopMode === "realtime" || !reliableVideoSupport) return null;
  const { supported, reason, audio } = reliableVideoSupport;
  if (supported && (audio || !includeVideoAudio)) return null;
  return (
    <p className={s.warning} role="status">
      {supported
        ? t("This browser cannot add the sound of the source, so the video will be silent.")
        : t("{reason} Under Advanced settings, set Capture to Realtime instead.", {
            reason: reason ? t(reason) : t("This browser cannot encode video from a file."),
          })}
    </p>
  );
};

export const RecordingFields = ({
  hasSourceVideo,
  exporting,
  capturing,
  videoLoopMode,
  includeVideoAudio,
  recordingFormats,
  activeRecFormatLabel,
  autoRecordFps,
  recordFps,
  autoBitrate,
  bitrate,
  reliableScope,
  reliableRangeStart,
  reliableRangeEnd,
  videoDuration,
  onSetVideoLoopMode,
  onSetIncludeVideoAudio,
  onSetSelectedRecFormat,
  onSetAutoRecordFps,
  onSetRecordFps,
  onSetAutoBitrate,
  onSetBitrate,
  onSetReliableScope,
  onSetReliableRangeStart,
  onSetReliableRangeEnd,
}: RecordingPanelProps) => {
  const busy = capturing || exporting;
  const offline = hasSourceVideo && videoLoopMode !== "realtime";

  return (
    <>
      {hasSourceVideo && (
        <CaptureModeField value={videoLoopMode} disabled={busy} onChange={onSetVideoLoopMode} />
      )}
      {hasSourceVideo && (
        <SwitchField
          label={t("Source audio")}
          hint={t(
            "Separate from the preview volume. Audio is exported even when playback is muted.",
          )}
          checked={includeVideoAudio}
          disabled={busy}
          onChange={onSetIncludeVideoAudio}
        />
      )}
      {!offline && recordingFormats.length > 0 && (
        <SelectField
          label={t("Codec")}
          value={activeRecFormatLabel}
          disabled={busy}
          options={recordingFormats.map(({ label }) => ({ value: label, label }))}
          onChange={onSetSelectedRecFormat}
        />
      )}
      <SwitchField
        label={offline ? t("Match source frame rate") : t("Automatic frame rate")}
        checked={autoRecordFps}
        disabled={busy}
        onChange={onSetAutoRecordFps}
      />
      {!autoRecordFps && (
        <SliderField
          label={t("Frame rate")}
          value={recordFps}
          min={1}
          max={120}
          format={formatFps}
          disabled={busy}
          onChange={onSetRecordFps}
        />
      )}
      <SwitchField
        label={t("Automatic bitrate")}
        hint={t("Lets the browser choose. A higher bitrate looks better and makes a larger file.")}
        checked={autoBitrate}
        disabled={busy}
        onChange={onSetAutoBitrate}
      />
      {!autoBitrate && (
        <SliderField
          label={t("Bitrate")}
          value={bitrate}
          min={0.5}
          max={20}
          step={0.5}
          format={(value) => `${value} Mbps`}
          disabled={busy}
          onChange={onSetBitrate}
        />
      )}
      {offline && (
        <>
          <RangeFields
            scope={reliableScope}
            start={reliableRangeStart}
            end={reliableRangeEnd}
            duration={videoDuration}
            disabled={busy}
            onScopeChange={onSetReliableScope}
            onStartChange={onSetReliableRangeStart}
            onEndChange={onSetReliableRangeEnd}
          />
        </>
      )}
    </>
  );
};

const RecordingStatus = ({
  hasSourceVideo,
  sourceDuration,
  sourceTime,
  recordingTime,
}: RecordingPanelProps) => {
  const hasSourceTime = hasSourceVideo && sourceDuration > 0;
  return (
    <div className={s.status}>
      <span>
        <span className={s.recording}>{t("Recording")}</span> {formatTime(recordingTime)}
        {hasSourceTime && (
          <span className={s.note}>
            {t(" Source {formatTime} / {formatTime2}", {
              formatTime: formatTime(Math.floor(sourceTime)),
              formatTime2: formatTime(Math.floor(sourceDuration)),
            })}
          </span>
        )}
      </span>
      {hasSourceTime && (
        <ProgressBar label={t("Source")} value={Math.min(1, sourceTime / sourceDuration)} />
      )}
    </div>
  );
};

export const RecordingActions = (props: RecordingPanelProps) => {
  const {
    hasSourceVideo,
    exporting,
    stopping,
    capturing,
    copySuccess,
    videoLoopMode,
    reliableVideoSupport,
    recordedBlob,
    progress,
    progressValue,
    onRecord,
    onRecordLoop,
    onSaveVideo,
    onCopyVideo,
  } = props;
  const realtime = videoLoopMode === "realtime";
  const unsupported = !realtime && !exporting && reliableVideoSupport?.supported === false;

  return (
    <Actions
      status={
        capturing ? (
          <RecordingStatus {...props} />
        ) : (
          <ProgressStatus progress={progress} progressValue={progressValue} />
        )
      }
    >
      {hasSourceVideo && !capturing && (
        <Button
          variant={exporting ? "outline" : realtime || recordedBlob ? "text" : "solid"}
          disabled={unsupported}
          waiting={stopping}
          onClick={onRecordLoop}
        >
          {realtime ? t("Record one loop") : renderLabel(exporting, stopping)}
        </Button>
      )}
      {realtime && (
        <Button
          variant={capturing ? "outline" : recordedBlob ? "text" : "solid"}
          disabled={exporting}
          onClick={onRecord}
        >
          {capturing ? t("Stop") : t("Record")}
        </Button>
      )}
      {!capturing && !exporting && (
        <ResultButtons
          blob={recordedBlob}
          copied={copySuccess}
          onSave={onSaveVideo}
          onCopy={onCopyVideo}
        />
      )}
    </Actions>
  );
};
