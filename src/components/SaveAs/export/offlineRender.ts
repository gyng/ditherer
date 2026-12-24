export type OfflineFrameSample = {
  timestampUs: number;
  durationUs: number;
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
};

export type OfflineTimelineFrame = {
  index: number;
  timeSec: number;
  timestampUs: number;
  durationUs: number;
};

const FRAME_END_EPSILON_SEC = 0.0005;

export const buildOfflineTimeline = (
  durationSec: number,
  fps: number,
  startTimeSec = 0,
  endTimeSec = durationSec,
): OfflineTimelineFrame[] => {
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error("Offline export requires a finite positive duration.");
  }
  const clampedStartSec = Math.max(0, Math.min(durationSec, startTimeSec || 0));
  const clampedEndSec = Math.max(
    clampedStartSec + FRAME_END_EPSILON_SEC,
    Math.min(durationSec, endTimeSec || durationSec),
  );
  const exportDurationSec = clampedEndSec - clampedStartSec;
  if (!Number.isFinite(exportDurationSec) || exportDurationSec <= 0) {
    throw new Error("Offline export requires a positive time range.");
  }

  const safeFps = fps > 0 ? fps : 1;
  const frameDurationSec = 1 / safeFps;
  const frameCount = Math.max(1, Math.ceil(exportDurationSec * safeFps - 1e-6));
  const frames: OfflineTimelineFrame[] = [];

  for (let index = 0; index < frameCount; index += 1) {
    const nominalTimeSec = index * frameDurationSec;
    const targetTimeSec = Math.min(
      Math.max(
        clampedStartSec,
        clampedEndSec - Math.min(FRAME_END_EPSILON_SEC, frameDurationSec * 0.5),
      ),
      clampedStartSec + nominalTimeSec,
    );
    const remainingSec = Math.max(0, clampedEndSec - (clampedStartSec + nominalTimeSec));
    const durationForFrameSec =
      index === frameCount - 1
        ? Math.max(remainingSec || frameDurationSec, FRAME_END_EPSILON_SEC)
        : frameDurationSec;

    frames.push({
      index,
      timeSec: targetTimeSec,
      timestampUs: Math.round(nominalTimeSec * 1_000_000),
      durationUs: Math.max(1, Math.round(durationForFrameSec * 1_000_000)),
    });
  }

  return frames;
};
