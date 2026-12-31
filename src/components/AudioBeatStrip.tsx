import { t } from "@src/i18n";
import { useSyncExternalStore } from "react";

import { getSignalSnapshot, subscribeAudioViz, type AudioVizChannel } from "utils/audioVizBridge";

type Props = {
  channel: AudioVizChannel;
  boxes?: number;
  height?: number;
  title?: string;
  mode?: "bar" | "beat";
};

const AudioBeatStrip = ({ channel, boxes = 4, height = 10, title, mode = "bar" }: Props) => {
  const snapshot = useSyncExternalStore(subscribeAudioViz, () => getSignalSnapshot(channel));
  const rawPhase =
    mode === "bar"
      ? (snapshot.rawMetrics.barPhase ?? snapshot.rawMetrics.tempoPhase ?? 0)
      : (snapshot.rawMetrics.tempoPhase ?? 0);
  const phase = Math.min(1, Math.max(0, rawPhase));
  const pulse = Math.min(1, Math.max(0, snapshot.rawMetrics.beat ?? 0));
  const hasTempo = snapshot.detectedBpm != null && snapshot.detectedBpm > 0;
  const head = phase * boxes;
  const active = Math.min(boxes - 1, Math.floor(head));

  return (
    <div
      data-part="meter"
      data-tip={
        title ??
        (hasTempo
          ? t("{detectedBpm} BPM — current beat {value} of {boxes}", {
              detectedBpm: Math.round(snapshot.detectedBpm!),
              value: active + 1,
              boxes,
            })
          : t("No detected BPM yet"))
      }
      style={{ display: "flex", gap: 2, width: "100%" }}
    >
      {Array.from({ length: boxes }).map((_, i) => {
        let intensity: number;
        if (!hasTempo) {
          intensity = 0;
        } else {
          const distance = head - (i + 0.5);
          if (distance < -0.5) {
            intensity = 0;
          } else if (distance <= 0.5) {
            intensity = 1 - Math.abs(distance);
          } else {
            intensity = Math.max(0, 0.55 - distance * 0.18);
          }
        }
        const mix = Math.round(intensity * (0.6 + pulse * 0.4) * 100);
        return (
          <div
            key={i}
            style={{
              flex: 1,
              height,
              background: `color-mix(in srgb, var(--ui-fg) ${mix}%, var(--ui-line))`,
            }}
          />
        );
      })}
    </div>
  );
};

export default AudioBeatStrip;
