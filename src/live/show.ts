import type { Layout, Surface } from "./projection";
import { oscillate, type Oscillator, type Rotation, type Choice } from "./automation";
import type { Effect } from "./fader";
import type { Visual } from "./looks";
import { METRIC_KEYS, type AudioVizMetric, type AudioVizMetricValues } from "utils/audioVizBridge";

export type Driver = "agent" | "person" | "midi";
type Source = "none" | "clock" | "audio";
type Feed = {
  detectedBpm?: number | null;
  rawMetrics: Partial<AudioVizMetricValues>;
  normalizedMetrics: Partial<AudioVizMetricValues>;
};
export type Change =
  | { action: "projection"; surfaces: Surface[]; screen?: Omit<Layout, "surfaces"> }
  | Visual
  | ({ action: "lfo"; signal: AudioVizMetric } & Oscillator)
  | { action: "unlfo"; signal: AudioVizMetric }
  | { action: "play"; mode: "hold" }
  | { action: "play"; mode: "rotate"; pool: Choice[]; every: number }
  | { action: "midiClock"; device: string }
  | { action: "tempo"; bpm: number; section?: true }
  | { action: "meter"; beatsPerBar: number }
  | { action: "source"; source: Source }
  | { action: "auto" | "start" | "stop" | "tap" | "downbeat" | "remember" }
  | { action: "nudge"; beats: number }
  | { action: "transition"; beats: number; effect?: Effect }
  | { action: "fader"; value: number; beats?: number; effect?: Effect }
  | { action: "blackout" | "freeze" | "safe"; on: boolean }
  | { action: "hold"; signal: AudioVizMetric; value: number }
  | { action: "ramp"; signal: AudioVizMetric; value: number; beats: number }
  | { action: "pulse"; signal: AudioVizMetric; value: number; pattern: string }
  | { action: "release"; signal: AudioVizMetric };
export type Request = Change & {
  when?: "now" | "nextBeat" | "nextBar" | "inBars" | "atBar";
  bars?: number;
  bar?: number;
};
type Override = {
  driver: Driver;
  start: number;
  from: number;
  value: number;
  pattern?: string;
  beats?: number;
};
type Cue = { id: number; driver: Driver; request: Request; due: number; bar?: number };
export type Result = Cue & {
  at: number;
  status: "rendering" | "done" | "cancelled" | "failed";
  error?: string;
};
export type Show = {
  now: number;
  beats: number;
  running: boolean;
  bpm: number;
  clockInput: { id: string; driver: Driver; token: number; shift?: number } | null;
  tempoFrom: Driver | "midiClock" | "tap" | "source" | "default";
  lastTap: number | null;
  phaseSet?: boolean;
  beatsPerBar: number;
  firstBeat: number;
  firstBar: number;
  source: Source;
  lfos: Partial<Record<AudioVizMetric, Oscillator & { driver: Driver; start: number }>>;
  rotation: Rotation | null;
  overrides: Partial<Record<AudioVizMetric, Override>>;
  blackout: boolean;
  freeze: boolean;
  safe: boolean;
  emergency?: number;
  remember: number;
  transition: number;
  effect?: Effect;
  nextId: number;
  queue: Cue[];
  results: Result[];
  agent: "idle" | "playing" | "blocked";
};

export const initialShow = (now: number): Show => ({
  now,
  beats: 0,
  running: true,
  bpm: 120,
  clockInput: null,
  tempoFrom: "default",
  lastTap: null,
  beatsPerBar: 4,
  firstBeat: 0,
  firstBar: 1,
  source: "none",
  overrides: {},
  lfos: {},
  rotation: null,
  blackout: false,
  freeze: false,
  safe: false,
  remember: 0,
  transition: 0.5,
  nextId: 1,
  queue: [],
  results: [],
  agent: "idle",
});

export const position = (s: Show) => {
  const since = Math.max(0, s.beats - s.firstBeat);
  return {
    bar: s.firstBar + Math.floor(since / s.beatsPerBar),
    beat: 1 + Math.floor(since % s.beatsPerBar),
    phase: since % 1,
    barPhase: (since % s.beatsPerBar) / s.beatsPerBar,
  };
};

const valueAt = (o: Override, beats: number) => {
  const elapsed = Math.max(0, beats - o.start);
  if (o.beats) return o.from + (o.value - o.from) * Math.min(1, elapsed / o.beats);
  if (o.pattern)
    return o.pattern[Math.floor(elapsed) % o.pattern.length] === "1" && elapsed % 1 < 0.25
      ? o.value
      : 0;
  return o.value;
};

type Signal = { value: number; normalized: number; driver: Driver | Source; mode: string };
export const signalsAt = (s: Show, feed?: Feed) => {
  const { phase, barPhase, beat } = position(s);
  const pulse = s.running && phase < 0.15 ? 1 : 0;
  const clock: Partial<AudioVizMetricValues> = {
    bpm: Math.min(1, s.bpm / 240),
    tempoPhase: phase,
    barPhase,
    barBeat: (beat - 1) / Math.max(1, s.beatsPerBar - 1),
    beat: pulse,
    beatHold: s.running ? Math.exp(-5 * phase) : 0,
    beatConfidence: s.running ? 1 : 0,
    ...(s.source === "clock" ? { level: pulse, bass: pulse, pulse, onset: pulse } : {}),
  };
  const signals = {} as Record<AudioVizMetric, Signal>;
  for (const key of METRIC_KEYS) {
    const override = s.overrides[key];
    const lfo = s.lfos[key];
    const onClock =
      key === "bpm" ||
      key === "tempoPhase" ||
      key === "barBeat" ||
      key === "barPhase" ||
      (clock[key] !== undefined &&
        (!s.running || (s.tempoFrom !== "source" && s.tempoFrom !== "default")));
    const fromFeed = !onClock && s.source === "audio" && feed?.rawMetrics[key] !== undefined;
    const value = override
      ? valueAt(override, s.beats)
      : lfo
        ? oscillate(lfo, Math.max(0, s.beats - lfo.start))
        : fromFeed
          ? feed.rawMetrics[key]!
          : (clock[key] ?? 0);
    signals[key] = {
      value,
      normalized: !override && !lfo && fromFeed ? (feed.normalizedMetrics[key] ?? value) : value,
      driver:
        override?.driver ??
        lfo?.driver ??
        (fromFeed ? "audio" : clock[key] !== undefined ? "clock" : "none"),
      mode: override
        ? override.pattern
          ? "pulse"
          : override.beats && s.beats < override.start + override.beats
            ? "ramp"
            : "hold"
        : lfo
          ? "lfo"
          : "source",
    };
  }
  return signals;
};

const held = (s: Show, driver: Driver, value: number): Override => ({
  driver,
  start: s.beats,
  value,
  from: value,
});

const sortCues = (a: Cue, b: Cue) => a.due - b.due || a.id - b.id;
const beatOf = (s: Show, bar: number) => s.firstBeat + (bar - s.firstBar) * s.beatsPerBar;
const result = (s: Show, cue: Cue, status: Result["status"], error?: string): Show => ({
  ...s,
  results: [...s.results.slice(-255), { ...cue, at: s.now, status, ...(error ? { error } : {}) }],
});

const apply = (s: Show, cue: Cue, feed?: Feed): Show => {
  const { request: r, driver } = cue;
  // A played visual or a queued cue starts a new interval. Moving a
  // continuous controller must not keep postponing automatic play.
  if (
    s.rotation &&
    ((r.when && r.when !== "now") || ["look", "media", "pad", "editor"].includes(r.action))
  )
    s = { ...s, rotation: { ...s.rotation, nextBar: position(s).bar + s.rotation.every } };
  const next = result(s, cue, "done");
  switch (r.action) {
    case "projection":
    case "fader":
    case "pad":
    case "media":
    case "look":
    case "mix":
    case "mapping":
    case "parameter":
    case "editor":
      return result(s, cue, "rendering");
    case "play":
      return {
        ...next,
        rotation:
          r.mode === "hold"
            ? null
            : {
                driver,
                pool: r.pool,
                every: r.every,
                cursor: 0,
                nextBar: position(s).bar + r.every,
              },
      };
    case "lfo": {
      const { shape, beats, phase, depth } = r;
      return {
        ...next,
        lfos: { ...s.lfos, [r.signal]: { shape, beats, phase, depth, driver, start: s.beats } },
      };
    }
    case "unlfo": {
      if (!s.lfos[r.signal]) return next;
      const lfos = { ...s.lfos };
      delete lfos[r.signal];
      // A hand override above the oscillator remains in charge.
      if (s.overrides[r.signal]) return { ...next, lfos };
      const value = signalsAt(s, feed)[r.signal].value;
      return { ...next, lfos, overrides: { ...s.overrides, [r.signal]: held(s, driver, value) } };
    }
    case "midiClock":
      return {
        ...next,
        clockInput: { id: r.device, driver, token: cue.id },
        running: true,
        lastTap: null,
        tempoFrom: "midiClock",
      };
    case "auto":
      return { ...next, clockInput: null, tempoFrom: "default", lastTap: null, phaseSet: false };
    case "tempo":
      if (r.section && s.clockInput)
        return result(s, cue, "cancelled", "Following MIDI clock. Section tempo skipped.");
      return { ...next, clockInput: null, lastTap: null, bpm: r.bpm, tempoFrom: driver };
    case "tap": {
      const gap = s.lastTap === null ? 0 : s.now - s.lastTap;
      return {
        ...next,
        clockInput: null,
        ...(s.clockInput && { tempoFrom: "tap" as const }),
        lastTap: s.now,
        ...(gap >= 200 && gap <= 3000
          ? { bpm: Math.round(600000 / gap) / 10, tempoFrom: "tap" as const }
          : {}),
      };
    }
    case "start":
    case "stop":
      return {
        ...next,
        ...(s.clockInput && { clockInput: null, tempoFrom: driver }),
        running: r.action === "start",
      };
    case "source":
      return { ...next, source: r.source };
    case "nudge":
      return { ...next, phaseSet: true, beats: Math.max(0, s.firstBeat, s.beats + r.beats) };
    case "downbeat":
    case "meter": {
      const { bar, barPhase } = position(s);
      const changed = {
        ...next,
        firstBar: bar,
        firstBeat: r.action === "downbeat" ? s.beats : s.beats - barPhase * s.beatsPerBar,
        beatsPerBar: r.action === "meter" ? r.beatsPerBar : s.beatsPerBar,
      };
      if (r.action === "downbeat") {
        changed.phaseSet = true;
        if (s.clockInput)
          changed.clockInput = {
            ...s.clockInput,
            shift: (s.clockInput.shift ?? 0) - position(s).phase,
          };
        changed.overrides = { ...s.overrides };
        for (const signal of METRIC_KEYS) {
          const override = s.overrides[signal];
          if (override?.pattern) changed.overrides[signal] = { ...override, start: s.beats };
        }
      }
      changed.queue = s.queue
        .map((c) => {
          if (c.due <= s.beats) return c;
          if (c.bar) return { ...c, due: beatOf(changed, c.bar) };
          return r.action === "downbeat" ? { ...c, due: s.beats + 1 } : c;
        })
        .sort(sortCues);
      return changed;
    }
    case "transition":
      return { ...next, transition: r.beats, ...(r.effect && { effect: r.effect }) };
    case "remember":
      return { ...next, remember: cue.id };
    case "blackout":
    case "freeze":
      return {
        ...next,
        [r.action]: r.on,
        ...(r.on && driver !== "agent" ? { emergency: cue.id } : {}),
      };
    case "safe":
      return r.on
        ? {
            ...next,
            safe: true,
            ...(driver !== "agent" ? { emergency: cue.id } : {}),
            freeze: false,
            blackout: false,
          }
        : { ...next, safe: false };
    case "release": {
      const overrides = { ...s.overrides };
      delete overrides[r.signal];
      return { ...next, overrides };
    }
    case "pulse":
    case "ramp":
    case "hold": {
      const override: Override = {
        driver,
        start: s.beats,
        value: r.value,
        from: signalsAt(s, feed)[r.signal].value,
      };
      if (r.action === "ramp") override.beats = r.beats;
      if (r.action === "pulse") {
        override.start -= position(s).phase;
        override.pattern = r.pattern;
      }
      return { ...next, overrides: { ...s.overrides, [r.signal]: override } };
    }
  }
};

// Integrate up to each cue separately. A delayed animation frame must use the
// tempo that applied to each interval, including stops and changes of meter.
export const advance = (state: Show, now: number, feed?: Feed): Show => {
  let s = state;
  while (s.queue.length) {
    const [cue] = s.queue;
    const distance = Math.max(0, cue.due - s.beats);
    if (distance && !s.running) break;
    const at = s.now + (distance * 60000) / s.bpm;
    if (at > now + 1e-6) break;
    s = apply({ ...s, now: at, beats: s.beats + distance, queue: s.queue.slice(1) }, cue, feed);
  }
  const beats = s.beats + (s.running ? (Math.max(0, now - s.now) * s.bpm) / 60000 : 0);
  const next = { ...s, now: Math.max(now, s.now), beats };
  const bpm = s.source === "audio" ? feed?.detectedBpm : null;
  if ((s.tempoFrom === "default" || s.tempoFrom === "source") && bpm && bpm >= 20 && bpm <= 300) {
    // Lock the clock to the measured beat once. Repeated samples (including
    // frames from a faster projector) must not drag the clock back, or undo
    // a nudge or a downbeat. Shift future grid cues, never elapsed ramp time.
    const measured = feed?.rawMetrics.tempoPhase;
    if (
      s.running &&
      !s.phaseSet &&
      s.tempoFrom === "default" &&
      measured !== undefined &&
      measured >= 0 &&
      measured < 1
    ) {
      const shift = position(next).phase - measured;
      next.firstBeat += shift;
      next.queue = s.queue.map((c) => ({ ...c, due: c.due + shift }));
    }
    return { ...next, bpm, tempoFrom: "source" };
  }
  return next;
};

export const submit = (
  s: Show,
  request: Request,
  driver: Driver,
  feed?: Feed,
  replace?: number,
): Show => {
  if (driver === "agent" && s.agent === "blocked")
    throw new Error("A person took over. Ask them to allow agents in Live.");
  const { when = "now" } = request;
  const here = position(s);
  const bar =
    when === "atBar"
      ? request.bar
      : when === "inBars"
        ? here.bar + request.bars!
        : when === "nextBar"
          ? here.bar + 1
          : undefined;
  const due =
    bar !== undefined ? beatOf(s, bar) : when === "nextBeat" ? s.beats + 1 - here.phase : s.beats;
  if (replace !== undefined && !s.queue.some((c) => c.id === replace && c.driver === driver))
    throw new Error("No pending cue of yours with that id");

  const cue: Cue = { id: replace ?? s.nextId, request, driver, due, ...(bar ? { bar } : {}) };
  if (when === "atBar" && due <= s.beats) {
    // A rejected edit leaves the pending original intact.
    if (replace !== undefined) throw new Error("That bar has already started");
    return result({ ...s, nextId: s.nextId + 1 }, cue, "failed", "That bar has already started");
  }
  const queue = replace === undefined ? s.queue : s.queue.filter((c) => c.id !== replace);
  const next: Show = {
    ...s,
    nextId: s.nextId + Number(replace === undefined),
    queue,
    agent: driver === "agent" ? "playing" : s.agent,
  };
  if (when === "now") return advance(apply(next, cue, feed), s.now, feed);
  if (queue.length >= 256) throw new Error("The cue queue is full");
  return { ...next, queue: [...queue, cue].sort(sortCues) };
};

export const cancel = (s: Show, id: number, driver: Driver): Show => {
  const cue = s.queue.find((c) => c.id === id);
  if (!cue || (driver === "agent" && cue.driver !== driver))
    throw new Error("No pending cue of yours with that id");
  if (s.rotation)
    s = { ...s, rotation: { ...s.rotation, nextBar: position(s).bar + s.rotation.every } };
  return result({ ...s, queue: s.queue.filter((c) => c !== cue) }, cue, "cancelled");
};
export const takeover = (s: Show, now = s.now, feed?: Feed): Show => {
  let next = s;
  for (const cue of s.queue) if (cue.driver === "agent") next = cancel(next, cue.id, "person");
  // Cancel future agent cues before sampling the clock at the actual handoff.
  next = advance(next, now, feed);
  const signals = signalsAt(next, feed);
  const lfos = { ...next.lfos };
  const overrides = { ...next.overrides };
  for (const key of METRIC_KEYS) {
    if (lfos[key]?.driver === "agent") delete lfos[key];
    if (signals[key].driver === "agent") overrides[key] = held(next, "person", signals[key].value);
  }
  return {
    ...next,
    lfos,
    overrides,
    rotation: next.rotation?.driver === "agent" ? null : next.rotation,
    ...(next.clockInput?.driver === "agent" && { clockInput: null, tempoFrom: "person" as const }),
    agent: "blocked",
  };
};
