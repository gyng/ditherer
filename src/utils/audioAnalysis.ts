/**
 * Turns audio samples into the sounds the mixer offers. It holds no browser
 * objects and works from timestamps, so it behaves the same at any frame rate
 * and can be tested on synthesized audio.
 */

/** The decibel range the analyser's bytes cover. */
export const SPECTRUM_MIN_DB = -100;
export const SPECTRUM_MAX_DB = -10;

export type AudioFrame = {
  /** Milliseconds. */
  now: number;
  /** Unsmoothed spectrum, in the decibel range above. */
  spectrum: Uint8Array;
  time: Uint8Array;
  left: Uint8Array;
  right: Uint8Array;
  sampleRate: number;
  bpmOverride: number | null;
};

export const TEMPO_MIN_BPM = 60;
export const TEMPO_MAX_BPM = 180;
const BPM_SCALE_MAX = 240;
const BEATS_PER_BAR = 4;

const HOP_MS = 10;
const HISTORY_HOPS = 1000;
const TEMPO_MIN_HOPS = 500;
const TEMPO_EVAL_MS = 400;
/** A pause this long, as in a hidden tab, leaves nothing to compare with. */
const MAX_GAP_MS = 500;
/** Keeps the tempo through a breakdown, but not after the music has ended. */
const TEMPO_HOLD_MS = 3000;
const TEMPO_LOCK_CONFIDENCE = 0.3;
/** Hum and hiss also repeat, but never this strongly. */
const MIN_ONSET_STRENGTH = 0.15;
/** How far an onset shows up behind the sound, from the length of the spectrum's window. */
const ONSET_DELAY_MS = 25;
const FLUX_SPAN_MS = 20;
const FLUX_FLOOR_DB = -65;
const FLUX_BANDS = 24;
const MIN_ONSET_GAP_MS = 260;
/** Between a quiet room and quiet music. */
const AUDIBLE_DB = -50;

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

/** Moves toward a target at a speed set in milliseconds, whatever the frame rate. */
const follow = (from: number, to: number, elapsed: number, rise: number, fall = rise) =>
  from + (to - from) * (1 - Math.exp(-elapsed / (to > from ? rise : fall)));

const rmsOf = (samples: Uint8Array) => {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += ((samples[i] - 128) / 128) ** 2;
  return Math.sqrt(sum / Math.max(1, samples.length));
};

export const zeroCrossRate = (samples: Uint8Array) => {
  let crossings = 0;
  for (let i = 1; i < samples.length; i++) {
    if (samples[i - 1] >= 128 !== samples[i] >= 128) crossings += 1;
  }
  return crossings / samples.length;
};

export const spectralCentroid = (spectrum: Uint8Array) => {
  let weighted = 0;
  let total = 0;
  for (let i = 0; i < spectrum.length; i++) {
    weighted += i * spectrum[i];
    total += spectrum[i];
  }
  return total > 0 ? weighted / (total * Math.max(1, spectrum.length - 1)) : 0;
};

/** Width is 0 for mono and 1 for opposite channels. Balance is 1 for all left and 0 for all right. */
export const stereoStats = (left: Uint8Array, right: Uint8Array) => {
  let mid = 0;
  let side = 0;
  for (let i = 0; i < left.length; i++) {
    mid += (left[i] + right[i] - 256) ** 2;
    side += (left[i] - right[i]) ** 2;
  }
  const spread = Math.sqrt(mid) + Math.sqrt(side);
  const leftRms = rmsOf(left);
  const total = leftRms + rmsOf(right);
  return {
    width: spread > 0 ? Math.sqrt(side) / spread : 0,
    balance: total > 0 ? leftRms / total : 0.5,
  };
};

const RANGE_RELEASE_MS = 4200;
const RANGE_MIN_SPAN = 0.08;

/** Scales a value to the range it covered lately, which widens at once and narrows slowly. */
export const computeAdaptiveRange = (
  value: number,
  previousLow = value,
  previousHigh = value,
  elapsed = 1000 / 60,
) => {
  const low = follow(previousLow, value, elapsed, RANGE_RELEASE_MS, 0);
  const high = follow(previousHigh, value, elapsed, 0, RANGE_RELEASE_MS);
  return { normalized: clamp01((value - low) / Math.max(RANGE_MIN_SPAN, high - low)), low, high };
};

/** Finds the lag at which the onsets best repeat, over the newest `filled` entries of a ring. */
export const findDominantTempo = ({
  buffer,
  filled,
  bufferIndex,
  hopMs,
  minBpm,
  maxBpm,
  minFrames,
}: {
  buffer: Float32Array;
  filled: number;
  bufferIndex: number;
  hopMs: number;
  minBpm: number;
  maxBpm: number;
  minFrames: number;
}): { bpm: number; confidence: number } | null => {
  if (filled < minFrames) return null;
  const recent = new Float32Array(filled);
  let mean = 0;
  for (let i = 0; i < filled; i++) {
    recent[i] = buffer[(bufferIndex - filled + i + buffer.length) % buffer.length];
    mean += recent[i] / filled;
  }
  let power = 0;
  for (let i = 0; i < filled; i++) {
    recent[i] -= mean;
    power += recent[i] ** 2 / filled;
  }
  if (power < 1e-6) return null;

  const similarity = new Map<number, number>();
  const similarityAt = (lag: number) => {
    const known = similarity.get(lag);
    if (known !== undefined) return known;
    let sum = 0;
    for (let i = lag; i < filled; i++) sum += recent[i] * recent[i - lag];
    const result = sum / (filled - lag) / power;
    similarity.set(lag, result);
    return result;
  };
  // A real beat also repeats after two and four beats. Without those, a
  // syncopated rhythm can win.
  const scoreAt = (lag: number) => {
    let score = 0;
    let weights = 0;
    for (const [multiple, weight] of [
      [1, 1],
      [2, 0.6],
      [4, 0.4],
    ]) {
      if (lag * multiple > filled * 0.6) continue;
      score += similarityAt(lag * multiple) * weight;
      weights += weight;
    }
    // Half and double time fit equally well, so prefer what people would tap.
    const octaves = Math.log2(60000 / (lag * hopMs) / 120);
    return weights > 0 ? (score / weights) * Math.exp(-0.5 * (octaves / 0.9) ** 2) : 0;
  };

  const minLag = Math.max(2, Math.floor(60000 / (maxBpm * hopMs)));
  const maxLag = Math.ceil(60000 / (minBpm * hopMs));
  let best = minLag;
  for (let lag = minLag; lag <= maxLag; lag++) if (scoreAt(lag) > scoreAt(best)) best = lag;
  if (scoreAt(best) <= 0) return null;

  // Four beats measure the period four times as finely as one.
  let multiple = 1;
  for (const next of [2, 4]) if (best * next * 1.05 < filled * 0.6) multiple = next;
  let peak = best * multiple;
  const reach = multiple;
  for (let lag = best * multiple - reach; lag <= best * multiple + reach; lag++) {
    if (similarityAt(lag) > similarityAt(peak)) peak = lag;
  }
  const [before, at, after] = [similarityAt(peak - 1), similarityAt(peak), similarityAt(peak + 1)];
  const curve = before - 2 * at + after;
  const offset = curve < 0 ? Math.max(-0.5, Math.min(0.5, (before - after) / (2 * curve))) : 0;
  return {
    bpm: (60000 * multiple) / ((peak + offset) * hopMs),
    confidence: clamp01(similarityAt(best)),
  };
};

const wrap = (value: number, size: number) => ((value % size) + size) % size;

export const createAudioAnalysis = () => {
  let lastAt: number | null = null;
  let edges: number[] = [];
  let past: { at: number; bands: Float32Array; kick: number }[] = [];

  // Followers
  let bass = 0;
  let mid = 0;
  let treble = 0;
  let subKick = 0;
  let bassEnvelope = 0;
  let midEnvelope = 0;
  let trebleEnvelope = 0;
  let levelAverage = 0;
  let loudnessDb = SPECTRUM_MIN_DB;
  let peakDecay = 0;
  let fluxAverage = 0;
  let centroid = 0;
  let harmonic = 0;
  let beat = 0;
  let beatHold = 0;

  // Onset strength on an even time grid, and that of the low end alone.
  const strength = new Float32Array(HISTORY_HOPS);
  const kickStrength = new Float32Array(HISTORY_HOPS);
  let index = 0;
  let filled = 0;
  let gridAt = 0;
  let previousFlux = { all: 0, low: 0, kick: 0 };

  // Tempo and beat grid
  let bpm: number | null = null;
  let confidence = 0;
  let evaluatedAt = 0;
  let confirmedAt = 0;
  let rival: { bpm: number; count: number } | null = null;
  /** When the newest beat of the grid fell. */
  let beatAt: number | null = null;
  let beatNumber = 0;
  let downbeat = 0;
  let phaseMisses = 0;
  let tapped = false;
  let lastPulseAt = Number.NEGATIVE_INFINITY;

  const resetTempo = () => {
    strength.fill(0);
    kickStrength.fill(0);
    index = 0;
    filled = 0;
    bpm = null;
    confidence = 0;
    evaluatedAt = 0;
    rival = null;
    beatAt = null;
    beatNumber = 0;
    downbeat = 0;
    phaseMisses = 0;
    tapped = false;
    beat = 0;
    beatHold = 0;
  };

  const pulse = (now: number) => {
    beat = 1;
    beatHold = 1;
    lastPulseAt = now;
  };

  /**
   * The rise since a moment ago: in decibels, over all bands plus the lowest
   * again, and as plain loudness of the low end, which tells big kicks from small.
   */
  const measureFlux = (now: number, spectrum: Uint8Array, sampleRate: number) => {
    const binHz = sampleRate / 2 / spectrum.length;
    if (edges.length === 0) {
      for (let i = 0; i <= FLUX_BANDS; i++) {
        const bin = Math.round((40 * 400 ** (i / FLUX_BANDS)) / binHz);
        edges.push(Math.min(spectrum.length, Math.max(bin, (edges[i - 1] ?? 0) + 1)));
      }
    }
    const bands = new Float32Array(FLUX_BANDS);
    const lowBands = Math.max(1, edges.filter((edge) => edge * binHz <= 160).length);
    for (let i = 0; i < FLUX_BANDS; i++) {
      bands[i] = Math.max(FLUX_FLOOR_DB, bandDecibels(spectrum, edges[i], edges[i + 1]));
    }
    const kick = 10 ** (bandDecibels(spectrum, edges[0], edges[lowBands]) / 20);
    const earlier = past.filter((entry) => now - entry.at >= FLUX_SPAN_MS - 1).pop();
    past = [...past.filter((entry) => now - entry.at < FLUX_SPAN_MS * 3), { at: now, bands, kick }];
    if (!earlier) return { all: 0, low: 0, kick: 0 };
    let all = 0;
    let low = 0;
    for (let i = 0; i < FLUX_BANDS; i++) {
      const rise = Math.max(0, bands[i] - earlier.bands[i]);
      all += rise;
      if (i < lowBands) low += rise;
    }
    return {
      all: clamp01(all / FLUX_BANDS / 20),
      low: clamp01(low / lowBands / 20),
      kick: Math.max(0, kick - earlier.kick),
    };
  };

  const record = (now: number, flux: typeof previousFlux, elapsed: number) => {
    if (gridAt === 0 || elapsed > MAX_GAP_MS) {
      gridAt = now;
      filled = 0;
    }
    while (gridAt + HOP_MS <= now) {
      gridAt += HOP_MS;
      const blend = clamp01(1 - (now - gridAt) / Math.max(1, elapsed));
      const at = (key: keyof typeof flux) =>
        previousFlux[key] + (flux[key] - previousFlux[key]) * blend;
      strength[index] = at("all") + at("low");
      kickStrength[index] = at("kick");
      index = (index + 1) % HISTORY_HOPS;
      filled = Math.min(HISTORY_HOPS, filled + 1);
    }
    previousFlux = flux;
  };

  const updateTempo = (now: number) => {
    const isRhythmic = strength.some((value) => value > MIN_ONSET_STRENGTH);
    const found = !isRhythmic
      ? null
      : findDominantTempo({
          buffer: strength,
          filled,
          bufferIndex: index,
          hopMs: HOP_MS,
          minBpm: TEMPO_MIN_BPM,
          maxBpm: TEMPO_MAX_BPM,
          minFrames: TEMPO_MIN_HOPS,
        });
    confidence += ((found?.confidence ?? 0) - confidence) * (bpm === null ? 1 : 0.3);
    if (!found || found.confidence < TEMPO_LOCK_CONFIDENCE) {
      if (bpm !== null && now - confirmedAt > TEMPO_HOLD_MS) resetTempo();
      return;
    }
    const isNear = (a: number, b: number) => Math.abs(a / b - 1) < 0.04;
    if (bpm === null) {
      bpm = found.bpm;
    } else if (isNear(found.bpm, bpm)) {
      bpm += (found.bpm - bpm) * 0.3;
    } else if (!isNear(found.bpm, bpm * 2) && !isNear(found.bpm, bpm / 2)) {
      // A different tempo has to hold for a moment before it takes over.
      rival =
        rival && isNear(found.bpm, rival.bpm)
          ? { bpm: found.bpm, count: rival.count + 1 }
          : { bpm: found.bpm, count: 1 };
      if (rival.count < 4) return;
      bpm = found.bpm;
      tapped = false;
    }
    rival = null;
    confirmedAt = now;
  };

  /** Strength of the beats that a grid with this period and offset would hit, newest first. */
  const strengthsOnGrid = (history: Float32Array, offset: number, period: number) => {
    const strengths: number[] = [];
    for (let back = offset; back < Math.min(filled, 800) - 1; back += period) {
      const whole = Math.floor(back);
      const at = (hops: number) => history[wrap(index - 1 - hops, HISTORY_HOPS)];
      strengths.push(at(whole) + (at(whole + 1) - at(whole)) * (back - whole));
    }
    return strengths;
  };

  const updateBeatGrid = (now: number, periodMs: number) => {
    const period = periodMs / HOP_MS;
    if (filled < period * 4) return;
    let best = 0;
    let bestScore = -1;
    let total = 0;
    const offsets = Math.floor(period);
    for (let offset = 0; offset < offsets; offset++) {
      const strengths = strengthsOnGrid(strength, offset, period);
      const score = strengths.reduce((sum, value) => sum + value, 0) / strengths.length;
      total += score / offsets;
      if (score > bestScore) {
        bestScore = score;
        best = offset;
      }
    }
    // Without a clear beat to follow, the grid keeps running on its own.
    if (bestScore < 0.05 || bestScore < total * 2) return;
    let heardAt = gridAt - best * HOP_MS - ONSET_DELAY_MS;
    if (heardAt > now) heardAt -= periodMs;
    if (beatAt === null) {
      beatAt = heardAt;
    } else {
      const error = wrap((heardAt - beatAt) / periodMs + 0.5, 1) - 0.5;
      if (Math.abs(error) < 0.2) {
        beatAt += error * periodMs * 0.4;
        phaseMisses = 0;
      } else if (!tapped && ++phaseMisses >= 3) {
        beatAt = now - wrap(now - heardAt, periodMs);
        phaseMisses = 0;
      }
    }
    if (tapped) return;

    // Guess the first beat of the bar from the heaviest low end.
    const sums = [0, 0, 0, 0];
    const newest = beatNumber + Math.round((heardAt - beatAt) / periodMs);
    strengthsOnGrid(kickStrength, best, period).forEach((value, back) => {
      sums[wrap(newest - back, BEATS_PER_BAR)] += value;
    });
    const heaviest = sums.indexOf(Math.max(...sums));
    if (sums[heaviest] > sums[wrap(downbeat, BEATS_PER_BAR)] * 1.2) downbeat = heaviest;
  };

  const process = (frame: AudioFrame) => {
    const { now, spectrum, time, sampleRate } = frame;
    const elapsed = lastAt === null ? 1000 / 60 : Math.max(0.1, now - lastAt);
    lastAt = now;

    const level = clamp01(rmsOf(time) * 1.8);
    levelAverage = follow(levelAverage, level, elapsed, 84);
    const surge = clamp01((level - levelAverage) * 5);
    peakDecay = follow(peakDecay, level, elapsed, 1, 230);

    const binHz = sampleRate / 2 / spectrum.length;
    const bandLevel = (from: number, to: number) => {
      const start = Math.max(1, Math.round(from / binHz));
      const end = Math.min(spectrum.length, Math.max(start + 1, Math.round(to / binHz)));
      return clamp01((bandDecibels(spectrum, start, end) + 54) / 48);
    };
    const bassNow = bandLevel(20, 250);
    const midNow = bandLevel(250, 4000);
    const trebleNow = bandLevel(4000, 16000);
    // From the spectrum, since byte samples are too coarse for quiet audio. It
    // falls slowly, to bridge the gaps between sparse beats.
    const totalDb = bandDecibels(spectrum, 1, Math.round(16000 / binHz));
    loudnessDb = follow(loudnessDb, Math.max(SPECTRUM_MIN_DB, totalDb), elapsed, 20, 2500);
    const isAudible = loudnessDb > AUDIBLE_DB;
    const presence = clamp01((totalDb - AUDIBLE_DB) / 10);
    // Straight up, and down slowly enough not to flicker.
    subKick = follow(subKick, bandLevel(20, 90), elapsed, 5, 80);
    bass = follow(bass, bassNow, elapsed, 5, 80);
    mid = follow(mid, midNow, elapsed, 5, 80);
    treble = follow(treble, trebleNow, elapsed, 5, 80);
    bassEnvelope = follow(bassEnvelope, bassNow, elapsed, 60, 250);
    midEnvelope = follow(midEnvelope, midNow, elapsed, 60, 250);
    trebleEnvelope = follow(trebleEnvelope, trebleNow, elapsed, 60, 250);

    const flux = measureFlux(now, spectrum, sampleRate);
    fluxAverage = follow(fluxAverage, flux.all, elapsed, 400);
    const onset = clamp01((flux.all - fluxAverage * 1.5) * 4);
    record(now, flux, elapsed);

    const override = frame.bpmOverride !== null && frame.bpmOverride > 0 ? frame.bpmOverride : null;
    if (now - evaluatedAt >= TEMPO_EVAL_MS) {
      evaluatedAt = now;
      updateTempo(now);
      const current = override ?? bpm;
      if (current !== null) updateBeatGrid(now, 60000 / current);
    }

    beat = follow(beat, 0, elapsed, 50);
    beatHold = follow(beatHold, 0, elapsed, 160);
    const currentBpm = override ?? bpm;
    let tempoPhase = 0;
    let barPhase = 0;
    if (currentBpm !== null) {
      const periodMs = 60000 / currentBpm;
      if (beatAt === null) {
        beatAt = now;
        pulse(now);
      }
      const passed = Math.floor((now - beatAt) / periodMs);
      if (passed > 0) {
        beatAt += passed * periodMs;
        beatNumber += passed;
        if (override !== null || isAudible) pulse(now);
      }
      tempoPhase = clamp01((now - beatAt) / periodMs);
      barPhase = (wrap(beatNumber - downbeat, BEATS_PER_BAR) + tempoPhase) / BEATS_PER_BAR;
    } else if (onset > 0.5 && now - lastPulseAt >= MIN_ONSET_GAP_MS) {
      pulse(now);
    }

    centroid = follow(centroid, spectralCentroid(spectrum), elapsed, 80);
    harmonic = follow(harmonic, tonality(spectrum) * presence, elapsed, 120);
    const crossings = zeroCrossRate(time) * presence;
    const stereo = stereoStats(frame.left, frame.right);

    return {
      detectedBpm: currentBpm === null ? null : Math.round(currentBpm * 10) / 10,
      warmupProgress: clamp01(filled / TEMPO_MIN_HOPS),
      isAudible,
      metrics: {
        level,
        bass,
        mid,
        treble,
        pulse: surge,
        beat,
        bpm: clamp01((currentBpm ?? 0) / BPM_SCALE_MAX),
        beatHold,
        onset,
        spectralCentroid: centroid,
        spectralFlux: clamp01(flux.all * 2),
        bandRatio: bass + treble > 0 ? bass / (bass + treble) : 0,
        stereoWidth: clamp01(stereo.width * 1.6),
        stereoBalance: stereo.balance,
        zeroCrossing: clamp01(crossings * 4),
        subKick,
        bassEnvelope,
        midEnvelope,
        trebleEnvelope,
        peakDecay,
        roughness: clamp01((crossings * 1.5 + treble * 0.7) / 2.2),
        harmonic,
        percussive: clamp01(onset * 0.7 + surge * 0.3),
        tempoPhase,
        barPhase,
        barBeat: Math.min(BEATS_PER_BAR - 1, Math.floor(barPhase * BEATS_PER_BAR)) / 3,
        beatConfidence: override !== null ? 1 : confidence,
      },
    };
  };

  return {
    process,
    resetTempo,
    /** Marks this moment as the first beat of a bar. */
    tap: (now: number) => {
      beatAt = now;
      downbeat = beatNumber;
      tapped = true;
      pulse(now);
    },
    /** For the browser diagnostics API. */
    inspect: () => ({ bpm, confidence, filled, capacity: HISTORY_HOPS }),
  };
};

/** The power in a range of bins, where a full-scale sine is 0 dB. */
const bandDecibels = (spectrum: Uint8Array, start: number, end: number) => {
  let power = 0;
  for (let i = start; i < end; i++) if (spectrum[i] > 0) power += BYTE_POWER[spectrum[i]];
  // The window of the analyser takes 11.2 dB off.
  return power > 0 ? 10 * Math.log10(power) + 11.2 : Number.NEGATIVE_INFINITY;
};

const BYTE_POWER = Float64Array.from(
  { length: 256 },
  (_, byte) => 10 ** ((SPECTRUM_MIN_DB + (byte / 255) * (SPECTRUM_MAX_DB - SPECTRUM_MIN_DB)) / 10),
);

/** From 0 for noise to 1 for a few clear tones, by how unevenly the spectrum is filled. */
const tonality = (spectrum: Uint8Array) => {
  const end = Math.ceil(spectrum.length / 3);
  let logs = 0;
  let sum = 0;
  for (let i = 1; i < end; i++) {
    logs += Math.log10(BYTE_POWER[spectrum[i]]);
    sum += BYTE_POWER[spectrum[i]];
  }
  const flatness = 10 * (logs / (end - 1)) - 10 * Math.log10(sum / (end - 1));
  return clamp01((-flatness - 3) / 35);
};
