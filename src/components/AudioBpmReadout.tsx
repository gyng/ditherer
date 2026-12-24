import { useEffect, useState } from "react";

import {
  getAudioVizSnapshot,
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
    () => externalSnapshot ?? getAudioVizSnapshot(channel),
  );
  useEffect(() => {
    if (externalSnapshot) return undefined;
    return subscribeAudioViz((ch) => {
      if (ch === channel) setLocalSnapshot(getAudioVizSnapshot(channel));
    });
  }, [channel, externalSnapshot]);

  const snapshot = externalSnapshot ?? localSnapshot;
  const { detectedBpm, bpmOverride, tempoStatus, tempoWarmupProgress, status, enabled } = snapshot;

  if (detectedBpm != null) {
    return (
      <span className={s.readout}>
        {Math.round(detectedBpm)}
        {showUnit ? " BPM" : ""}
        {bpmOverride != null ? <span className={s.suffix}> override</span> : null}
      </span>
    );
  }

  const icon = (label: string, isHeard: boolean) => (
    <span className={s.muted} role="img" aria-label={label} data-tip={label}>
      <Icon name={isHeard ? "sound" : "quiet"} />
    </span>
  );

  if (!enabled || status === "idle") {
    if (compact) return icon("Not listening", false);
    return <span className={s.muted}>Off</span>;
  }

  if (status === "error") {
    if (compact) return icon("Audio error", false);
    return <span className={s.muted}>Error</span>;
  }

  const pct = Math.round(tempoWarmupProgress * 100);
  const tooltip =
    status === "connecting"
      ? "Connecting to audio source"
      : tempoStatus === "silent"
        ? "Signal too quiet for tempo lock"
        : tempoStatus === "warmup"
          ? `Listening, ${pct}%. Needs about 5 seconds of audio`
          : tempoStatus === "searching"
            ? "Searching for tempo"
            : "Waiting for tempo";

  if (compact) return icon(tooltip, status !== "connecting" && tempoStatus !== "silent");

  return (
    <span className={s.muted} data-tip={tooltip}>
      {tempoStatus === "warmup"
        ? `Listening ${pct}%`
        : tempoStatus === "silent"
          ? "Too quiet"
          : tempoStatus === "searching"
            ? "Searching"
            : "Waiting"}
    </span>
  );
};

export default AudioBpmReadout;
