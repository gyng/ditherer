import { midiAction } from "@src/live/notes";
// @vitest-environment node
import { expect, it } from "vitest";
import { flashWindow, targetScreen, usableFrame } from "@src/live/output";

it("limits abrupt full-frame changes in any rolling second, including saturated colours", () => {
  let times: number[] = [];
  const black = [0, 0, 0],
    red = [255, 0, 0];
  for (const at of [0, 300, 800]) times = flashWindow(times, at, black, red, 3)!;
  expect(flashWindow(times, 999, red, black, 3)).toBeNull();
  expect(flashWindow(times, 999, red, [250, 0, 0], 3)).toEqual(times);
  expect(flashWindow(times, 1000, red, black, 3)).toEqual([300, 800, 1000]);
});
it("never uses a WebGL diagnostic as a live frame", () => {
  expect(usableFrame([{ backend: "GL-unavailable (WebGL2 required but unavailable)" }])).toBe(
    false,
  );
  expect(usableFrame([{ backend: "GL" }])).toBe(true);
});
it("places the output on a different display, including to the left", () => {
  const left = { availLeft: -1200, availTop: 0, availWidth: 1200, availHeight: 800 };
  const right = { ...left, availLeft: 0 };
  expect(targetScreen({ currentScreen: right, screens: [right, left] })).toEqual(left);
  expect(targetScreen({ currentScreen: right, screens: [right] })).toBeUndefined();
});
it("fires safety pads on note-on across channels and ignores releases", () => {
  expect(midiAction([0x99, 36, 100])).toBe("blackout");
  expect(midiAction([0x90, 39, 100])).toBe("takeover");
  for (const event of [
    [0x90, 36, 0],
    [0x80, 36, 127],
    [0xb0, 36, 127],
    [0x90, 38],
  ])
    expect(midiAction(event)).toBeNull();
});

it("limits opposing changes across the picture even when the average stays constant", () => {
  const white = [255, 255, 255, 255],
    black = [0, 0, 0, 255];
  expect(flashWindow([10, 50, 80], 100, [...white, ...black], [...black, ...white], 3)).toBeNull();
  expect(
    flashWindow(
      [10, 50, 80],
      100,
      [...white, ...black, ...black, ...black],
      [...black, ...black, ...black, ...black],
      3,
    ),
  ).not.toBeNull();
});

it("a learned note replaces its old use, including after clearing and reloading", async () => {
  const { assignNote, readNotes } = await import("@src/live/notes");
  let notes = assignNote(readNotes(null), "safe", 36);
  expect(midiAction([0x92, 36, 100], notes)).toBe("safe");
  expect(midiAction([0x92, 38, 100], notes)).toBeNull();
  notes = readNotes(JSON.stringify(assignNote(notes, "safe", null)));
  expect(midiAction([0x92, 36, 100], notes)).toBeNull();
  expect(midiAction([0x92, 39, 100], notes)).toBe("takeover");
});
