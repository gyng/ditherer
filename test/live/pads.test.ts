import { expect, it } from "vitest";
import { clipRange, mediaURL } from "@src/live/media";
import { cueLook, parameter, atBeat, readPad } from "@src/live/looks";

it("keeps the editor's filter defaults untouched across an interrupted beat ramp", () => {
  const look = cueLook({ filters: [{ name: "Posterize", options: { levels: 4 } }] });
  const ramp = parameter(look, { index: 0, option: "levels", target: 20, beats: 4 }, 1);
  expect(atBeat(ramp, 3)[0].filter.options?.levels).toBe(12);
  const second = parameter(ramp, { index: 0, option: "levels", target: 8, beats: 2 }, 3);
  expect(atBeat(second, 4)[0].filter.options?.levels).toBe(10);
  expect(atBeat(second, 9)[0].filter.options?.levels).toBe(8);
  expect(atBeat(look, 9)[0].filter.options?.levels).toBe(4);
  expect(() => parameter(look, { index: 0, option: "levels", target: 44 }, 0)).toThrow();
  expect(() =>
    parameter(look, { index: 0, option: "palette", target: "red", beats: 2 }, 0),
  ).toThrow();
});

it("rejects malformed or ambiguous pad definitions and unknown filter options", () => {
  for (const input of [
    null,
    [],
    { action: "tempo" },
    { action: "media", media: "a", loop: "true" },
    { action: "media", media: "a", speed: -2 },
    { action: "look", preset: "Amber Terminal", saved: "other" },
    { action: "look", filters: [{ name: "Posterize", options: { bogus: 1 } }] },
    { action: "look", filters: [{ name: "Posterize", enabled: "yes" }] },
    { action: "look", preset: "Amber Terminal", transition: Infinity },
  ])
    expect(() => readPad(input)).toThrow();
  expect(readPad({ action: "look", preset: "Amber Terminal", transition: 0 })).toHaveProperty(
    "transition",
    0,
  );
});

it("accepts only network or media data URLs and respects the half-open playback range", () => {
  for (const url of [
    "file:///a",
    "javascript:alert(0)",
    "data:text/html;base64,AA==",
    "blob:file:a",
    "../x",
  ])
    expect(() => mediaURL(url)).toThrow();
  expect(mediaURL("https://a.example/video.mp4")).toContain("https");
  expect(clipRange({ in: 1, out: 3 }, 4)).toMatchObject({ start: 1, speed: 1, loop: true });
  for (const input of [
    { in: -1 },
    { in: 3, out: 3 },
    { start: 4 },
    { out: 5 },
    { in: 1, start: 0 },
    { speed: 0 },
  ])
    expect(() => clipRange(input, 4)).toThrow();
});

it("keeps a filter's own strength independent from its share in the mix", () => {
  const look = cueLook({ filters: [{ name: "Solarize" }] });
  const changed = parameter(look, { index: 0, option: "strength", target: 0.4 }, 0);
  const mixed = parameter(changed, { index: 0, option: "@strength", target: 50 }, 0);
  expect(atBeat(mixed, 1)[0]).toMatchObject({
    mix: { strength: 0.5 },
    filter: { options: { strength: 0.4 } },
  });
});

it("plays a saved chain without writing back a changed parameter", () => {
  const key = "_chain_Rehearsal";
  const original = JSON.stringify({
    name: "Rehearsal",
    stateJson: JSON.stringify({ v: 2, chain: [{ n: "Posterize", o: { levels: 4 } }] }),
  });
  localStorage.setItem(key, original);
  try {
    const look = cueLook({ saved: "Rehearsal" });
    const changed = parameter(look, { index: 0, option: "levels", target: 9 }, 0);
    expect(atBeat(changed, 1)[0].filter.options?.levels).toBe(9);
    expect(localStorage.getItem(key)).toBe(original);
  } finally {
    localStorage.removeItem(key);
  }
});
