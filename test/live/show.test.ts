// @vitest-environment node
import { expect, it } from "vitest";
import { advance, initialShow, submit, signalsAt, position, takeover } from "@src/live/show";

it("lands changes at their beats even when a single frame crosses several tempo changes", () => {
  let show = initialShow(0);
  show = submit(show, { action: "tempo", bpm: 60, when: "nextBeat" }, "agent");
  show = submit(
    show,
    { action: "ramp", signal: "bass", value: 1, beats: 4, when: "nextBar" },
    "agent",
  );
  show = submit(show, { action: "tempo", bpm: 120, when: "atBar", bar: 2 }, "agent");
  show = advance(show, 4500);
  expect(position(show)).toMatchObject({ bar: 2, beat: 3 });
  expect(signalsAt(show).bass).toMatchObject({ value: 0.5, driver: "agent" });
  expect(show.queue).toHaveLength(0);
  expect(show.results.map((c) => c.status)).toEqual(["done", "done", "done"]);
  show = submit(show, { action: "stop" }, "person");
  show = advance(show, 9000);
  expect(show.beats).toBe(6);
  show = submit(show, { action: "start" }, "person");
  expect(signalsAt(advance(show, 10000)).bass.value).toBe(1);
});

it("keeps bar cues on downbeats across a meter change and nudges", () => {
  let show = submit(
    initialShow(0),
    { action: "freeze", on: true, when: "inBars", bars: 2 },
    "agent",
  );
  show = submit(show, { action: "meter", beatsPerBar: 3 }, "person");
  show = submit(show, { action: "nudge", beats: 0.25 }, "person");
  expect(advance(show, 2874).freeze).toBe(false);
  expect(advance(show, 2875).freeze).toBe(true);
  expect(position(submit(advance(show, 3100), { action: "downbeat" }, "person")).beat).toBe(1);
});

it("keeps overrides through source loss, then releases raw and normalized values to the source", () => {
  const feed = { rawMetrics: { bass: 0.2 }, normalizedMetrics: { bass: 0.6 } };
  let show = submit(initialShow(0), { action: "source", source: "audio" }, "person");
  show = submit(show, { action: "hold", signal: "bass", value: 1 }, "midi");
  expect(signalsAt(show, feed).bass).toMatchObject({ value: 1, normalized: 1, driver: "midi" });
  expect(signalsAt(show).bass.value).toBe(1);
  show = submit(show, { action: "pulse", signal: "bass", value: 0.8, pattern: "10" }, "agent");
  expect(signalsAt(show).bass.value).toBe(0.8);
  expect(signalsAt(advance(show, 510)).bass.value).toBe(0);
  expect(signalsAt(advance(show, 1010)).bass.value).toBe(0.8);
  show = submit(show, { action: "release", signal: "bass" }, "person");
  expect(signalsAt(show, feed).bass).toMatchObject({
    value: 0.2,
    normalized: 0.6,
    driver: "audio",
  });
  expect(signalsAt(show).bass.driver).toBe("none");
});

it("cancels only agent cues and makes takeover stick", () => {
  let show = submit(initialShow(0), { action: "stop", when: "nextBar" }, "agent");
  show = submit(show, { action: "blackout", on: true, when: "nextBeat" }, "person");
  show = takeover(show);
  expect(show.results[0].status).toBe("cancelled");
  expect(() => submit(show, { action: "start" }, "agent")).toThrow(/person/i);
  expect(advance(show, 3000)).toMatchObject({ running: true, blackout: true });
});

it("keeps beat cues and pulse patterns aligned after a new downbeat", () => {
  let show = advance(initialShow(0), 250);
  show = submit(show, { action: "freeze", on: true, when: "nextBeat" }, "agent");
  show = submit(show, { action: "downbeat" }, "person");
  show = submit(
    advance(show, 400),
    { action: "pulse", signal: "mid", pattern: "11", value: 1 },
    "person",
  );
  expect(advance(show, 500).freeze).toBe(false);
  show = advance(show, 750);
  expect(show.freeze).toBe(true);
  expect(signalsAt(show).mid.value).toBe(1);
});

it("uses tap intervals for tempo, with a fresh first tap after a break", () => {
  let show = submit(initialShow(0), { action: "tap" }, "person");
  show = submit(advance(show, 600), { action: "tap" }, "person");
  expect(show.bpm).toBe(100);
  expect(submit(advance(show, 4900), { action: "tap" }, "person").bpm).toBe(100);
});

it("follows the source until hand, tap or MIDI takes tempo and resumes on reset", () => {
  const sound = { rawMetrics: { bpm: 0.4, bass: 0.25 }, normalizedMetrics: {}, detectedBpm: 96 };
  let s = submit(initialShow(0), { action: "source", source: "audio" }, "person", sound);
  expect(s).toMatchObject({ tempoFrom: "source", bpm: 96 });
  s = submit(s, { action: "tempo", bpm: 144 }, "person", sound);
  expect(signalsAt(s, sound).bpm.value).toBe(0.6);
  s = submit(s, { action: "tap" }, "person", sound);
  s = submit(advance(s, 500), { action: "tap" }, "person", sound);
  expect(s).toMatchObject({ tempoFrom: "tap", bpm: 120 });
  s = submit(s, { action: "tempo", bpm: 80 }, "midi", sound);
  expect(advance(s, 1000, sound)).toMatchObject({ tempoFrom: "midi", bpm: 80 });
  s = submit(s, { action: "auto" }, "person", sound);
  expect(advance(s, 1500)).toMatchObject({ bpm: 96, beats: 2.8 });
});

it("aligns beat cues to the source on tempo lock and keeps a person's subsequent downbeat", () => {
  const input = { detectedBpm: 120, rawMetrics: { tempoPhase: 0.75 }, normalizedMetrics: {} };
  let s = submit(initialShow(0), { action: "source", source: "audio" }, "person");
  s = submit(s, { action: "freeze", on: true, when: "nextBeat" }, "person");
  s = advance(s, 100, input);
  expect(position(s).phase).toBeCloseTo(0.75);
  expect(advance(s, 224, input).freeze).toBe(false);
  expect(advance(s, 226, input).freeze).toBe(true);
  s = submit(s, { action: "downbeat" }, "person", input);
  expect(position(advance(s, 150, input)).phase).toBeCloseTo(0.1);
});

it("keeps all wave shapes on the clock with fractional periods, phase and depth", () => {
  for (const [shape, value] of [
    ["sine", 0.25],
    ["triangle", 0.25],
    ["square", 0.5],
    ["saw", 0.125],
  ] as const) {
    const s = submit(
      initialShow(0),
      { action: "lfo", signal: "mid", shape, depth: 0.5, beats: 0.5, phase: 0.25 },
      "person",
    );
    for (const time of [0, 250, 10000])
      expect(signalsAt(advance(s, time)).mid.value).toBeCloseTo(value);
    expect(signalsAt(takeover(s)).mid.driver).toBe("person");
  }
});

it("takes over the exact values of agent holds, ramps, pulses and LFOs while personal motion continues", () => {
  let s = initialShow(0);
  s = submit(s, { action: "hold", signal: "level", value: 0.7 }, "agent");
  s = submit(s, { action: "ramp", signal: "mid", beats: 4, value: 1 }, "agent");
  s = submit(s, { action: "pulse", signal: "beat", value: 0.9, pattern: "11" }, "agent");
  s = submit(
    s,
    { action: "lfo", signal: "bass", shape: "saw", depth: 1, beats: 2, phase: 0 },
    "agent",
  );
  s = submit(s, { action: "ramp", signal: "treble", value: 1, beats: 4 }, "person");
  s = advance(s, 550);
  const before = signalsAt(s);
  const taken = takeover(s);
  const after = signalsAt(advance(taken, 1350));
  for (const key of ["level", "mid", "beat", "bass"] as const) {
    expect(before[key].value).toBeGreaterThan(0);
    expect(after[key]).toMatchObject({ driver: "person", mode: "hold", value: before[key].value });
  }
  expect(after.treble.value).toBeGreaterThan(before.treble.value);
  expect(signalsAt(submit(taken, { action: "release", signal: "bass" }, "person")).bass.value).toBe(
    0,
  );
});

it("removing an underlying agent LFO leaves a person's override alone", () => {
  let s = submit(
    initialShow(0),
    { action: "lfo", signal: "mid", shape: "sine", depth: 1, beats: 2, phase: 0 },
    "agent",
  );
  s = submit(s, { action: "ramp", signal: "mid", value: 1, beats: 4 }, "person");
  for (const next of [takeover(s), submit(s, { action: "unlfo", signal: "mid" }, "agent")]) {
    expect(next.lfos.mid).toBeUndefined();
    expect(signalsAt(advance(next, 1000)).mid).toMatchObject({
      mode: "ramp",
      driver: "person",
      value: 0.5,
    });
  }
});

it("samples between frames without playing an overdue agent cue", () => {
  let s = submit(initialShow(0), { action: "ramp", signal: "mid", beats: 4, value: 1 }, "agent");
  s = submit(s, { action: "blackout", on: true, when: "nextBeat" }, "agent");
  const locked = takeover(s, 750);
  expect(locked.blackout).toBe(false);
  expect(signalsAt(locked).mid).toMatchObject({ driver: "person", mode: "hold", value: 0.375 });
});
