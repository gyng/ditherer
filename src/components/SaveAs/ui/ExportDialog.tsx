import { t } from "@src/i18n";
import { useState, type ReactNode } from "react";
import { Dialog, Disclosure, Field, Select, RadioGroup, Tabs } from "@src/ui";
import { VIDEO_FORMATS, fastestRate } from "../constants";
import type { ImageExportProps, VideoExportProps } from "./types";
import { FrameActions, FrameCountFields, FrameFields, FramePreview } from "./FrameExport";
import { ImageActions, ImageFields } from "./ImageExport";
import {
  RecordingActions,
  RecordingFields,
  RecordingPreview,
  RecordingWarnings,
} from "./Recording";
import { ResolutionFields, formatFps, formatSeconds } from "./fields";
import s from "./styles.module.css";

type ExportTab = "image" | "video";

interface ExportDialogProps {
  activeTab: ExportTab;
  onTabChange: (tab: ExportTab) => void;
  showVideoTab: boolean;
  /** Capturing or encoding: the dialog must stay open until it stops. */
  busy: boolean;
  onClose: () => void;
  /** To find a frame, or mark the part to export. */
  seekBar: ReactNode;
  image: ImageExportProps;
  video: VideoExportProps;
}

/** What will be exported, so that nobody has to open the settings to find out. */
const summaryOf = ({ videoFormat, size, recordingPanel, frameExportPanel }: VideoExportProps) => {
  const recording = videoFormat === "recording";
  const panel = recording ? recordingPanel : frameExportPanel;
  const parts = size ? [size] : [];
  if (recording && recordingPanel.videoLoopMode === "realtime") {
    parts.push(t("as it plays"));
  } else if (panel.hasSourceVideo && videoFormat !== "contact") {
    const [match, fps] = recording
      ? [recordingPanel.autoRecordFps, recordingPanel.recordFps]
      : [frameExportPanel.loopAutoFps, frameExportPanel.gifFps];
    const matched = videoFormat === "gif" ? t("source frame rate") : t("every frame");
    parts.push(match ? matched : formatFps(Math.min(fps, fastestRate(videoFormat))));
  } else if (videoFormat !== "contact") {
    parts.push(formatFps(Math.min(frameExportPanel.gifFps, fastestRate(videoFormat))));
  }
  if (panel.hasSourceVideo && !(recording && recordingPanel.videoLoopMode === "realtime")) {
    const [scope, start, end] = recording
      ? [
          recordingPanel.reliableScope,
          recordingPanel.reliableRangeStart,
          recordingPanel.reliableRangeEnd,
        ]
      : [
          frameExportPanel.loopExportScope,
          frameExportPanel.loopRangeStart,
          frameExportPanel.loopRangeEnd,
        ];
    parts.push(
      scope === "range"
        ? t("{formatSeconds} to {formatSeconds2}", {
            formatSeconds: formatSeconds(start),
            formatSeconds2: formatSeconds(end),
          })
        : t("whole video"),
    );
  }
  if (recording && recordingPanel.hasSourceVideo && !recordingPanel.includeVideoAudio)
    parts.push(t("no sound"));
  return parts.join(", ");
};

/** One on each line, to compare them. */
const formatHints = () =>
  VIDEO_FORMATS.map(({ label, hint }) => `${t(label)}: ${t(hint)}`).join("\n");

export const ExportDialog = ({
  activeTab,
  onTabChange,
  showVideoTab,
  busy,
  onClose,
  seekBar,
  image,
  video,
}: ExportDialogProps) => {
  const recording = video.recordingPanel;
  const frames = { ...video.frameExportPanel, videoFormat: video.videoFormat };
  const isRecording = video.videoFormat === "recording";
  const result = isRecording ? recording.recordedUrl : frames.result;
  /** The result that was shown when someone went on to look for another part. */
  const [lookedPast, setLookedPast] = useState<typeof result>(null);
  const seen = !!result && result === lookedPast;
  const showsVideo = isRecording && (recording.capturing || (!!result && !seen));
  const showsResult = !isRecording && !!result && !seen && video.videoFormat !== "sequence";

  const imageFields = (
    <ImageFields {...image} seekBar={seekBar ? <div className={s.seekBar}>{seekBar}</div> : null} />
  );
  const videoFields = (
    <div className={s.fields}>
      <div className={s.screen} data-part="export-preview">
        {showsVideo ? <RecordingPreview {...recording} /> : null}
        {showsResult ? <FramePreview {...frames} /> : null}
        {/* The stage until an export starts, then each frame as it is finished. */}
        <canvas
          ref={video.previewRef}
          className={s.preview}
          role="img"
          aria-label={busy ? t("Frame being exported") : t("Current frame")}
          hidden={showsVideo || showsResult}
        />
      </div>
      {seekBar ? (
        // It is the stage that moves, so the preview goes back to it. The result can still be saved.
        <div
          className={s.seekBar}
          onPointerDownCapture={() => setLookedPast(result)}
          onKeyDownCapture={(event) => event.key !== "Tab" && setLookedPast(result)}
        >
          {seekBar}
        </div>
      ) : null}
      <Field label={t("Format")} stacked hint={formatHints()}>
        <RadioGroup
          label={t("Format")}
          value={video.videoFormat}
          disabled={busy}
          options={VIDEO_FORMATS.filter(({ value }) => video.videoFormats.includes(value))}
          onChange={video.onSetVideoFormat}
        />
      </Field>
      <p className={s.note}>{summaryOf(video)}</p>
      <FrameCountFields {...frames} />
      {isRecording ? <RecordingWarnings {...recording} /> : null}
      {video.largeExport ? (
        <p className={s.warning} role="status">
          {t("These are large frames. The export may be slow or run out of memory.")}
        </p>
      ) : null}
      {video.heavyGif ? (
        <p className={s.warning} role="status">
          {t("This may be too much for a GIF. Choose Video or Animated PNG, or a shorter range.")}
        </p>
      ) : null}
      <Disclosure label={t("Advanced settings")}>
        {video.setSeam &&
          frames.hasSourceVideo &&
          video.videoFormat !== "contact" &&
          (!isRecording || recording.videoLoopMode !== "realtime") && (
            <Field
              label={t("Loop seam")}
              hint={t(
                "Blend the last part into the opening frame. Audio stays unchanged. Ping-pong adds the interior frames in reverse for silent exports, with up to 96 MiB of frames.",
              )}
            >
              <Select
                label={t("Loop seam")}
                disabled={busy}
                value={video.seam ?? "0"}
                onChange={video.setSeam}
                options={[
                  { value: "0", label: t("Cut##between two loops") },
                  { value: "10", label: t("Blend last 10%") },
                  { value: "25", label: t("Blend last 25%") },
                  ...(!isRecording ? [{ value: "reverse", label: t("Ping-pong") }] : []),
                ]}
              />
            </Field>
          )}
        {isRecording ? <RecordingFields {...recording} /> : <FrameFields {...frames} />}
        {video.canResize ? (
          <ResolutionFields
            disabled={busy}
            resolution={video.resolution}
            customMultiplier={video.customMultiplier}
            setResolution={video.setResolution}
            setCustomMultiplier={video.setCustomMultiplier}
          />
        ) : null}
      </Disclosure>
    </div>
  );

  let actions = <ImageActions {...image} />;
  if (activeTab === "video") {
    actions = isRecording ? <RecordingActions {...recording} /> : <FrameActions {...frames} />;
  }

  return (
    <Dialog
      title={t("Export")}
      size="medium"
      onClose={onClose}
      dismissible={!busy}
      footer={actions}
    >
      {showVideoTab ? (
        <Tabs
          label={t("Export type")}
          value={activeTab}
          onChange={(value) => onTabChange(value as ExportTab)}
          tabs={[
            { value: "image", label: t("Image"), content: imageFields },
            { value: "video", label: t("Video"), content: videoFields },
          ]}
        />
      ) : (
        imageFields
      )}
    </Dialog>
  );
};
