// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  computeAdaptiveRange,
  createAudioAnalysis,
  findDominantTempo,
  SPECTRUM_MAX_DB,
  SPECTRUM_MIN_DB,
  spectralCentroid,
  stereoStats,
  zeroCrossRate,
} from "utils/audioAnalysis";

const BINS = 1024;
// Only loudness is read from the waveform, so a short one does.
const SAMPLES = 256;
const WAVE = Float64Array.from({ length: SAMPLES }, (_, n) => Math.sin(n / 20));
const toByte = (db: number) =>
  Math.round(((db - SPECTRUM_MIN_DB) / (SPECTRUM_MAX_DB - SPECTRUM_MIN_DB)) * 255);

/** A kick on every beat, louder on the first of four, as the analyser would report it. */
const drums = (bpm: number) => (now: number) => {
  const period = 60000 / bpm;
  const age = now % period;
  const isFirst = Math.floor(now / period) % 4 === 0;
  return -age / 6 + (isFirst ? -20 : -28);
};
const silence = () => -100;

/** Plays a loudness curve in decibels to the analysis. */
const play = (
  analysis: ReturnType<typeof createAudioAnalysis>,
  loudness: (now: number) => number,
  { from = 0, seconds = 20, hz = 60, bpmOverride = null as number | null } = {},
  each?: (now: number, result: ReturnType<typeof analysis.process>) => void,
) => {
  const spectrum = new Uint8Array(BINS);
  const time = new Uint8Array(SAMPLES);
  let result!: ReturnType<typeof analysis.process>;
  for (let i = 1; i <= seconds * hz; i++) {
    const now = from + (i * 1000) / hz;
    const db = Math.max(-100, loudness(now));
    spectrum.fill(toByte(db), 0, 12);
    spectrum.fill(toByte(Math.max(-100, db - 30)), 12);
    const swing = db <= -90 ? 0 : 100 * 10 ** (db / 20);
    for (let n = 0; n < SAMPLES; n++) time[n] = 128 + Math.round(swing * WAVE[n]);
    result = analysis.process({
      now,
      spectrum,
      time,
      left: time,
      right: time,
      sampleRate: 48000,
      bpmOverride,
    });
    each?.(now, result);
  }
  return result;
};

describe("audio analysis", () => {
  it.each([
    [60, 100],
    [60, 128],
    [120, 128],
    [144, 90],
    [30, 120],
  ])("finds the tempo at %i frames a second: %i BPM", (hz, bpm) => {
    const result = play(createAudioAnalysis(), drums(bpm), { hz });
    expect(Math.abs(result.detectedBpm! - bpm)).toBeLessThan(1);
  });

  it("fires on the beats, and finds the first of the bar", () => {
    const beats: { off: number; bar: number; slot: number }[] = [];
    const period = 500;
    let previous = 0;
    play(createAudioAnalysis(), drums(120), {}, (now, { metrics }) => {
      if (now > 12000 && metrics.beat === 1 && previous < 1) {
        const beat = Math.round(now / period);
        beats.push({
          off: Math.abs(now - beat * period),
          bar: beat % 4,
          slot: Math.round(metrics.barBeat * 3),
        });
      }
      previous = metrics.beat;
    });
    expect(beats.length).toBeGreaterThanOrEqual(15);
    expect(beats.length).toBeLessThanOrEqual(17);
    for (const { off, bar, slot } of beats) {
      expect(off).toBeLessThan(60);
      expect(slot).toBe(bar);
    }
  });

  it("hears no tempo in silence, and forgets it after the music ends", () => {
    const analysis = createAudioAnalysis();
    expect(play(analysis, silence, { seconds: 8 }).detectedBpm).toBeNull();
    expect(play(analysis, drums(120), { from: 8000 }).detectedBpm).not.toBeNull();
    const after = play(analysis, silence, { from: 28000 });
    expect(after.detectedBpm).toBeNull();
    expect(after.isAudible).toBe(false);
  });

  it("counts beats for a tempo set by hand, from the tap", () => {
    const analysis = createAudioAnalysis();
    play(analysis, silence, { seconds: 1.2, bpmOverride: 120 });
    analysis.tap(1200);
    const slots: number[] = [];
    play(analysis, silence, { from: 1200, seconds: 1.9, bpmOverride: 120 }, (now, { metrics }) => {
      if ((now - 1200) % 500 < 480)
        slots.push(Math.round(metrics.barBeat * 3) - Math.floor((now - 1200) / 500));
    });
    expect(new Set(slots)).toEqual(new Set([0]));
  });
});

describe("computeAdaptiveRange", () => {
  it("scales to the recent range, and reads zero when nothing moves", () => {
    expect(computeAdaptiveRange(0).normalized).toBe(0);
    expect(computeAdaptiveRange(0.7).normalized).toBe(0);
    expect(computeAdaptiveRange(0.6, 0.2, 0.6).normalized).toBeCloseTo(1);
    // The same time passes in one long step as in many short ones.
    let short = { low: 0, high: 1 };
    for (let i = 0; i < 10; i++) short = computeAdaptiveRange(0.5, short.low, short.high, 100);
    expect(short.high).toBeCloseTo(computeAdaptiveRange(0.5, 0, 1, 1000).high);
  });
});

describe("stereoStats", () => {
  it("tells mono, opposite, and one-sided sound apart", () => {
    const wave = Uint8Array.from({ length: 64 }, (_, i) => 128 + Math.round(60 * Math.sin(i / 3)));
    const opposite = wave.map((value) => 256 - value);
    const quiet = new Uint8Array(64).fill(128);
    expect(stereoStats(wave, wave)).toEqual({ width: 0, balance: 0.5 });
    expect(stereoStats(wave, opposite).width).toBeCloseTo(1);
    expect(stereoStats(wave, quiet).balance).toBe(1);
  });
});

describe("zeroCrossRate", () => {
  it("counts sign changes around the 128 midpoint", () => {
    // alternating 0, 255 → 4 crossings (between every pair) / 5 samples
    const arr = new Uint8Array([0, 255, 0, 255, 0]);
    expect(zeroCrossRate(arr)).toBeCloseTo(4 / 5, 5);
  });

  it("is zero for a DC signal at 128", () => {
    const arr = new Uint8Array(64).fill(128);
    expect(zeroCrossRate(arr)).toBe(0);
  });

  it("handles constant non-center signal without false crossings", () => {
    const arr = new Uint8Array(32).fill(50);
    expect(zeroCrossRate(arr)).toBe(0);
  });
});

describe("spectralCentroid", () => {
  it("returns 0 for a zero spectrum", () => {
    expect(spectralCentroid(new Uint8Array(32))).toBe(0);
  });

  it("lands near the low end when only low bins have energy", () => {
    const arr = new Uint8Array(32);
    arr[0] = 255;
    arr[1] = 255;
    // Weighted mean of indices [0,1] normalized by length-1 (31) → ~0.5/31
    expect(spectralCentroid(arr)).toBeLessThan(0.05);
  });

  it("lands near the high end when only high bins have energy", () => {
    const arr = new Uint8Array(32);
    arr[30] = 255;
    arr[31] = 255;
    expect(spectralCentroid(arr)).toBeGreaterThan(0.9);
  });

  it("lands near the middle for a flat spectrum", () => {
    const arr = new Uint8Array(32).fill(128);
    const value = spectralCentroid(arr);
    expect(value).toBeGreaterThan(0.45);
    expect(value).toBeLessThan(0.55);
  });
});

describe("findDominantTempo", () => {
  const makeNoveltyBuffer = (bufferLen: number, periodSamples: number, pulseWidth = 1) => {
    const buf = new Float32Array(bufferLen);
    for (let i = 0; i < bufferLen; i++) {
      const phase = i % periodSamples;
      buf[i] = phase < pulseWidth ? 1 : 0;
    }
    return buf;
  };

  it("returns null when the buffer is not filled enough", () => {
    const buffer = new Float32Array(200);
    const result = findDominantTempo({
      buffer,
      filled: 10,
      bufferIndex: 10,
      hopMs: 23,
      minBpm: 60,
      maxBpm: 180,
      minFrames: 100,
    });
    expect(result).toBeNull();
  });

  it("returns null when the signal has no variance", () => {
    const buffer = new Float32Array(300).fill(0.3);
    const result = findDominantTempo({
      buffer,
      filled: 300,
      bufferIndex: 0,
      hopMs: 23,
      minBpm: 60,
      maxBpm: 180,
      minFrames: 100,
    });
    expect(result).toBeNull();
  });

  it("recovers a 120 BPM periodic signal", () => {
    // At hopMs=23ms, 120 BPM = 500ms period = ~21.74 samples
    const periodSamples = Math.round(500 / 23); // 22 samples
    const buffer = makeNoveltyBuffer(350, periodSamples);
    const result = findDominantTempo({
      buffer,
      filled: 350,
      bufferIndex: 0,
      hopMs: 23,
      minBpm: 60,
      maxBpm: 180,
      minFrames: 200,
    });
    expect(result).not.toBeNull();
    // 22 samples * 23ms = 506ms → 60000/506 ≈ 118.58 BPM
    expect(result!.bpm).toBeGreaterThan(110);
    expect(result!.bpm).toBeLessThan(130);
    expect(result!.confidence).toBeGreaterThan(0);
  });

  it("recovers a 90 BPM periodic signal", () => {
    // 90 BPM = 666.66ms → 29 samples at 23ms hop
    const periodSamples = 29;
    const buffer = makeNoveltyBuffer(350, periodSamples);
    const result = findDominantTempo({
      buffer,
      filled: 350,
      bufferIndex: 0,
      hopMs: 23,
      minBpm: 60,
      maxBpm: 180,
      minFrames: 200,
    });
    expect(result).not.toBeNull();
    // 29 * 23 = 667ms → ~89.9 BPM
    expect(result!.bpm).toBeGreaterThan(82);
    expect(result!.bpm).toBeLessThan(98);
  });
});
