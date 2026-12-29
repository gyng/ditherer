import { getActiveAudioVizSnapshot } from "./audioVizBridge";

export function strobePeriod(period: number, bpm: number, limit: number) {
  const base = Math.max(0.5, Number(period) || 2);
  return base * Math.max(1, Math.ceil((bpm * 2) / (60 * limit * base)));
}
// Inject after deserialization, never put the moving values in a look or project.
export function shaderInputs(name: string, options: Record<string, unknown>, time?: number | null) {
  if (name === "Beat Slicer") {
    const clock = getActiveAudioVizSnapshot().showClock;
    return clock ? { ...options, _beats: clock.beats } : options;
  }
  if (name !== "Custom shader" && name !== "Strobe") return options;
  const snapshot = getActiveAudioVizSnapshot();
  const clock = snapshot.showClock;
  const seconds = clock?.seconds ?? time ?? performance.now() / 1000;
  const beats = clock?.beats ?? seconds * 2;
  return {
    ...options,
    ...(name === "Strobe" && {
      period: strobePeriod(Number(options.period), clock?.bpm ?? 120, clock?.limit ?? 3),
    }),
    _signals: snapshot.rawMetrics,
    _seconds: seconds,
    _beats: beats,
    _bar: clock?.bar ?? Math.floor(beats / 4) + 1,
  };
}
