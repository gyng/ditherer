// @vitest-environment node
import { expect, it } from "vitest";
import {
  frameTurn,
  frameDepth,
  cacheFrameSource,
} from "../../packages/ditherer-filters/src/filters/frameRing";

it("reuses the scan's current position on a retry and ignores a failed seek", () => {
  const next = (frame: number, depth = 3, slot = 9) =>
    frameTurn("Slit Scan", 1, 1, depth, frame, slot);
  const pixels = (red: number) => Uint8Array.of(red, 0, 0, 255).buffer;
  const recent = (turn: ReturnType<typeof next>) =>
    turn.read()?.map(({ pixels }) => new Uint8Array(pixels)[0]);
  next(0).commit(pixels(20));
  expect(recent(next(1))).toEqual([20]);
  next(1).commit(pixels(40));
  expect(recent(next(1))).toEqual([20]);
  next(1).commit(pixels(55));
  next(0); // a discarded seek
  expect(recent(next(2))).toEqual([55, 20]);
  expect(recent(next(2, 3, 10))).toEqual([]);
  next(2).commit(pixels(60));
  expect(recent(next(3))).toEqual([60, 55]);
  expect(recent(next(3, 4))).toEqual([]);
  expect(recent(next(1))).toEqual([]);
  expect(recent(next(0))).toEqual([]);
});

it("caps HD scan history and preserves recent frames after wrapping", () => {
  const cap = frameDepth("Slit Scan", 1920, 1080, 60);
  expect(cap * 1920 * 1080 * 4).toBeLessThanOrEqual(128 * 1024 * 1024);
  const next = (j: number) => frameTurn("Slit Scan", 1, 1, cap, j, 17);
  for (let j = 0; j < 70; j++) next(j).commit(Uint8Array.of(j, 10, 30, 255).buffer);
  const previous = next(70).read();
  expect(previous?.map((v) => new Uint8Array(v.pixels)[0])).toEqual(
    Array.from({ length: cap - 1 }, (_, j) => 69 - j),
  );
});

it("keeps time-warp history isolated from a scan in the same chain slot", () => {
  const next = (frame: number) => frameTurn("Time-warp Displacement", 1, 1, 3, frame, 44);
  next(0).commit(Uint8Array.of(230, 10, 40, 128).buffer);
  expect(next(1).read(true)).toBeNull();
  expect(next(1).read()?.length).toBe(1);
  const scan = frameTurn("Slit Scan", 1, 1, 3, 1, 44);
  expect(scan.read()).toEqual([]);
  // A discarded draw did not displace the committed time-warp frame.
  expect(next(1).count).toBe(2);
  scan.commit(Uint8Array.of(6, 42, 95, 255).buffer);
  expect(next(2).count).toBe(1);
});

it("only warms the exact reference draw, even on a repeated frame or a seek", () => {
  const kind = "Time Median";
  const next = (frame: number) => frameTurn(kind, 1, 1, 3, frame, 77);
  const data = Uint8Array.of(100, 50, 30, 255);
  const remember = (frame: number) => cacheFrameSource(kind, 1, 1, frame, 77, data.buffer);
  next(0).commit();
  remember(0)?.();
  data[0] = 30;
  expect(new Uint8Array(next(1).read()![0].pixels)[0]).toBe(100);
  next(1).commit();
  const stale = remember(1);
  next(1).commit();
  stale?.();
  expect(next(2).read()).toBeNull();
  const beforeSeek = remember(1);
  next(0).commit();
  next(1).commit();
  beforeSeek?.();
  expect(next(2).read()).toBeNull();
});

it("keeps the held exposure during a pause or replay and recaptures on interval changes", () => {
  const next = (frame: number, interval = 2) =>
    frameTurn("Chronophotography", 1, 1, 2, frame, 94, interval);
  const pixel = (v: number) => Uint8Array.of(v, v, v, 255).buffer;
  const history = (frame: number) =>
    next(frame)
      .read()
      ?.map(({ pixels }) => new Uint8Array(pixels)[0]);
  next(0).commit(pixel(10));
  expect(next(1).capture).toBe(false);
  next(1).commit(pixel(20));
  expect(next(1).capture).toBe(false);
  expect(history(1)).toEqual([10]);
  expect(next(2).capture).toBe(true);
  next(2).commit(pixel(30));
  expect(history(2)).toEqual([10]);
  expect(history(3)).toEqual([30, 10]);
  next(3).commit(pixel(40));
  expect(history(4)).toEqual([30]);
  expect(next(4, 3).count).toBe(1);
});

it("never reads a replaced entry's slices or discards them for a trial", () => {
  const next = (id: string, frame: number) => frameTurn("Slit Scan", 1, 1, 3, frame, 38, 1, id);
  next("one", 1).commit(Uint8Array.of(80, 40, 50, 255).buffer);
  expect(next("two", 2).read()).toEqual([]);
  expect(next("one", 2).read()).toHaveLength(1);
  next("two", 2).commit(Uint8Array.of(10, 20, 30, 255).buffer);
  expect(next("one", 3).read()).toEqual([]);
  expect(next("two", 3).read()).toHaveLength(1);
});

it("starts fresh tiles when one Time Mosaic replaces another", async () => {
  const { tileTurn } = await import("filters/timeMosaic");
  const held = Uint8Array.of(1, 2, 3, 255).buffer;
  tileTurn(1, 1, 5, 20, 29, "before").commit(held);
  expect(tileTurn(1, 1, 5, 21, 29, "after").previous).toBeUndefined();
  expect(tileTurn(1, 1, 5, 21, 29, "before").previous).toBe(held);
});
