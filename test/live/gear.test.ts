// @vitest-environment node
import { expect, it } from "vitest";
import { clockMessage, clockStatus, emptyClock } from "@src/live/midiClock";
import { lightChanges, padLight, defaultLights } from "@src/live/lights";
import { advance, initialShow, position, submit, takeover } from "@src/live/show";

const follow = () => submit(initialShow(0), { action: "midiClock", device: "dj" }, "person");
it.each([60, 120, 174])("tracks %i BPM with jitter and batched delivery", (bpm) => {
  let clock = emptyClock();
  let s = follow();
  for (let i = 0; i < 160; i++) {
    const time = (i * 2500) / bpm;
    const stamp = time + Math.sin(i * 3) * 2 + 2;
    const now = Math.ceil(stamp / 60) * 60;
    ({ clock, show: s } = clockMessage(clock, advance(s, now), "dj", [248], stamp));
    if (i > 60) expect(Math.abs(s.bpm - bpm)).toBeLessThan(1);
  }
  expect(clockStatus(clock, s, true)).toBe("following");
  const later = advance(s, s.now + 3000);
  expect(clockStatus(clock, later, true)).toBe("lost");
  expect(later.beats - s.beats).toBeCloseTo(s.bpm / 20);
  expect(clockStatus(clock, s, false)).toBe("disconnected");
});
it("ignores other ports, tracks a change of speed, and gives up control on tap, tempo or takeover", () => {
  let clock = emptyClock(),
    show = follow();
  for (let i = 0; i < 150; i++) {
    const stamp = i < 60 ? i * 25 : 1500 + (i - 60) * 12.5;
    ({ show, clock } = clockMessage(clock, advance(show, stamp), "dj", [248], stamp));
    expect(clockMessage(clock, show, "other", [250], stamp).show).toBe(show);
  }
  expect(show.bpm).toBeCloseTo(200, 0);
  for (const manual of [
    submit(show, { action: "tempo", bpm: 88 }, "person"),
    submit(show, { action: "tap" }, "person"),
    takeover(submit(show, { action: "midiClock", device: "dj" }, "agent")),
  ]) {
    expect(clockMessage(clock, manual, "dj", [250], 3000).show).toBe(manual);
  }
});
it("locates from sixteenths on continue, freewheels on stop and resets on start without rewinding ramps", () => {
  let clock = emptyClock(),
    show = advance(follow(), 8000);
  const send = (...data: number[]) => {
    ({ clock, show } = clockMessage(clock, show, "dj", data, show.now));
  };
  send(252);
  show = advance(show, 9000);
  expect(show.beats).toBe(18);
  expect(clockStatus(clock, show, true)).toBe("stopped");
  send(242, 8, 1);
  send(251);
  expect(position(show)).toMatchObject({ bar: 9, beat: 3 });
  send(250);
  expect(position(show)).toMatchObject({ bar: 1, beat: 1 });
  expect(show.beats).toBe(18);
});
it("lights only changes, including a live pad, failures and blackout", () => {
  const s = initialShow(0);
  const queued = submit(s, { action: "pad", pad: 1, when: "nextBar" }, "person");
  expect(padLight(queued, 1, true, false)).toBe("queued");
  expect(padLight(s, 1, false, false)).toBe("empty");
  expect(padLight(s, 1, true, true)).toBe("live");
  expect(padLight({ ...s, blackout: true }, 1, true, true)).toBe("blackout");
  const failed = advance(queued, 2000);
  failed.results[0].status = "failed";
  expect(padLight(failed, 1, true, false)).toBe("failed");
  const config = {
    ...defaultLights,
    first: 42,
    channel: 2,
    kind: "cc" as const,
    live: 77,
    ring: 1,
  };
  const values = lightChanges(config, ["live", "loaded"], 0.5, new Map());
  expect(values).toContainEqual([177, 42, 77]);
  expect(values).toContainEqual([177, 1, 64]);
  const sent = new Map(values.map(([, id, v]) => [id, v]));
  expect(lightChanges(config, ["live", "loaded"], 0.5, sent)).toEqual([]);
  expect(lightChanges(config, ["live", "empty"], 0.5, sent)).toEqual([[177, 43, 0]]);
});

it.each([60, 174])("keeps song position after starting from a different tempo at %i", (bpm) => {
  let clock = emptyClock(),
    show = follow();
  ({ clock, show } = clockMessage(clock, show, "dj", [250], 0));
  for (let i = 0; i <= 192; i++) {
    const stamp = (i * 2500) / bpm;
    ({ clock, show } = clockMessage(clock, advance(show, stamp), "dj", [248], stamp));
  }
  expect(show.beats - show.firstBeat).toBeCloseTo(8, 1);
});

it("remains steady with groups sharing one browser timestamp", () => {
  let clock = emptyClock(),
    show = follow();
  for (let i = 0; i < 180; i++) {
    const at = (Math.floor(i / 3) * 3 * 2500) / 174;
    ({ clock, show } = clockMessage(clock, advance(show, at), "dj", [248], at));
    if (i >= 60) expect(Math.abs(show.bpm - 174)).toBeLessThan(2);
  }
});

it("bounds light traffic, keeps ring and note addresses separate and extinguishes both", async () => {
  const { LightOutput, validLights } = await import("@src/live/lights");
  const sent: number[][] = [];
  const output = new LightOutput((_, data) => sent.push(data));
  const config = { ...defaultLights, first: 40, ring: 40 };
  expect(validLights({ ...config, kind: "cc" })).toBe(false);
  expect(validLights({ ...config, first: 121 })).toBe(false);
  output.set({} as MIDIOutput, config);
  for (let i = 0; i < 100; i++) output.paint(i, ["loaded"], 0.25);
  expect(sent).toEqual([
    [144, 40, 15],
    [176, 40, 32],
  ]);
  output.paint(100, ["live"], 0.25);
  expect(sent).toHaveLength(3);
  output.close();
  expect(sent.slice(-2)).toEqual([
    [144, 40, 0],
    [176, 40, 0],
  ]);
});

it("holds phase for twenty minutes without Start, through a downbeat and after a dropout", () => {
  let clock = emptyClock(),
    show = follow(),
    locked = 0;
  for (let i = 0; i <= 57600; i++) {
    const stamp = (i * 2500) / 120.04 + (i >= 28800 ? 2000 : 0);
    show = advance(show, stamp);
    if (i === 12006) show = submit(show, { action: "downbeat" }, "person");
    ({ clock, show } = clockMessage(clock, show, "dj", [248], stamp));
    const offset = show.beats - show.firstBeat - i / 24;
    if (i === 24 || i === 12006 || i === 28824) locked = offset;
    if (i > 24 && i % 240 === 0 && i !== 28800) expect(offset).toBeCloseTo(locked, 2);
  }
  expect(show.clockInput?.id).toBe("dj");
});
