import { t } from "@src/i18n";
import { useEffect, useState } from "react";

import {
  getSignalSnapshot,
  subscribeAudioViz,
  type AudioVizChannel,
  type AudioVizSnapshot,
} from "utils/audioVizBridge";

import { Icon } from "@src/ui";
import s from "./AudioBpmReadout.module.css";

type Props = {
  channel: AudioVizChannel;
  showUnit?: boolean;
  /** Shows an icon until there is a tempo. Its tooltip says what is going on. */
  compact?: boolean;
  snapshot?: AudioVizSnapshot;
};

const AudioBpmReadout = ({
  channel,
  showUnit = true,
  compact = false,
  snapshot: externalSnapshot,
}: Props) => {
  const [localSnapshot, setLocalSnapshot] = useState(
    () => externalSnapshot ?? getSignalSnapshot(channel),
  );
  useEffect(() => {
    if (externalSnapshot) return undefined;
    return subscribeAudioViz((ch) => {
      if (ch === channel) setLocalSnapshot(getSignalSnapshot(channel));
    });
  }, [channel, externalSnapshot]);

  const snapshot = externalSnapshot ?? localSnapshot;
  const { detectedBpm, bpmOverride, tempoStatus, tempoWarmupProgress, status, enabled } = snapshot;

  if (detectedBpm != null) {
    return (
      <span className={s.readout}>
        {Math.round(detectedBpm)}
        {showUnit ? " BPM" : ""}
        {bpmOverride != null ? <span className={s.suffix}> {t("override")}</span> : null}
      </span>
    );
  }

  const icon = (label: string, isHeard: boolean) => (
    <span className={s.muted} role="img" aria-label={label} data-tip={label}>
      <Icon name={isHeard ? "sound" : "quiet"} />
    </span>
  );

  if (!enabled || status === "idle") {
    if (compact) return icon(t("Not listening"), false);
    return <span className={s.muted}>{t("Off")}</span>;
  }

  if (status === "error") {
    if (compact) return icon(t("Audio error"), false);
    return <span className={s.muted}>{t("Error")}</span>;
  }

  const pct = Math.round(tempoWarmupProgress * 100);
  const tooltip =
    status === "connecting"
      ? t("Connecting to audio source")
      : tempoStatus === "silent"
        ? t("Signal too quiet for tempo lock")
        : tempoStatus === "warmup"
          ? t("Listening, {pct}%. Needs about 5 seconds of audio", { pct })
          : tempoStatus === "searching"
            ? t("Searching for tempo")
            : t("Waiting for tempo");

  if (compact) return icon(tooltip, status !== "connecting" && tempoStatus !== "silent");

  return (
    <span className={s.muted} data-tip={tooltip}>
      {tempoStatus === "warmup"
        ? t("Listening {pct}%", { pct })
        : tempoStatus === "silent"
          ? t("Too quiet")
          : tempoStatus === "searching"
            ? t("Searching")
            : t("Waiting")}
    </span>
  );
};

export default AudioBpmReadout;
