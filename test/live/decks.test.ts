// @vitest-environment node
import { expect, it } from "vitest";
import { faderAt, pickup, endpoint, validateEffect } from "@src/live/fader";
import { mixSize, fit } from "@src/live/mixFrames";
import { waitingInterval } from "@src/live/budget";
import { readPad } from "@src/live/looks";
it("scrubs and reverses on the beat with exact endpoints", () => {
  const move = { from: 0, to: 1, start: 4, beats: 4 };
  expect(faderAt(move, 2)).toBe(0);
  expect(faderAt(move, 6)).toBe(0.5);
  expect(faderAt({ ...move, from: 0.5, to: 0, start: 6 }, 8)).toBe(0.25);
  expect(endpoint(faderAt(move, 9))).toBe("B");
  expect(endpoint(0.99)).toBeNull();
  expect(endpoint(0)).toBe("A");
});
it("picks up a controller only at or across the software position", () => {
  expect(pickup(0.5, null, 0.9)).toBe(false);
  expect(pickup(0.5, 0.9, 0.6)).toBe(false);
  expect(pickup(0.5, 0.6, 0.49)).toBe(true);
  expect(pickup(0.5, null, 64 / 127)).toBe(true);
});
it("keeps spare work within observed headroom", () => {
  expect(waitingInterval(10, 15)).toBe(0);
  expect(waitingInterval(25, 20)).toBeGreaterThan(33);
  expect(waitingInterval(45, 5)).toBe(Infinity);
});
it("restores old pads but rejects malformed transition settings and grants", () => {
  const p = { action: "look", preset: "amber-terminal", transition: 1 };
  expect(readPad(p, true)).toEqual(p);
  for (const effect of [
    { type: "unknown" },
    { type: "wipe", angle: Infinity },
    { type: "wipe", softness: -1 },
    { type: "custom", shader: "x", allowed: true },
    { type: "custom" },
  ]) {
    expect(() => readPad({ ...p, effect }, true)).toThrow();
  }
  expect(() => validateEffect({ type: "wipe", angle: 90, softness: 0.1 })).not.toThrow();
});

it("contains each source as on the projector, in either deck order", () => {
  const wide = { width: 1920, height: 1080 };
  const square = { width: 720, height: 720 };
  expect(mixSize(wide, square, wide)).toEqual(wide);
  expect(mixSize(square, wide, wide)).toEqual(wide);
  expect(fit(square, wide)).toEqual({ x: 420, y: 0, width: 1080, height: 1080 });
  expect(fit(wide, square)).toEqual({ x: 0, y: 157, width: 720, height: 405 });
  const tall = { width: 1080, height: 1920 };
  expect(mixSize(tall, wide, square)).toEqual({ width: 1440, height: 1440 });
  expect(mixSize(wide, wide, tall)).toEqual(wide);
  expect(mixSize({ width: 7680, height: 4320 }, square)).toEqual(wide);
});
